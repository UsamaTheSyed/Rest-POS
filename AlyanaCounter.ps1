# ALYANA AI - Windows counter receipt helper. Run under the cashier's Windows account.
param([switch]$Setup, [switch]$Preview, [string]$PreviewPath)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$configFile = Join-Path $env:LOCALAPPDATA 'AlyanaCounter.xml'

function Send-CounterRequest($connection, $message) {
    $secret = [System.Net.NetworkCredential]::new('', $connection.Key).Password
    $body = [Text.Encoding]::UTF8.GetBytes(($message | ConvertTo-Json -Compress))
    Invoke-RestMethod -Uri ($connection.Server + '/api/counter-agent') -Method Post -Headers @{Authorization="Bearer $secret"} -ContentType 'application/json; charset=utf-8' -Body $body -TimeoutSec 15 -MaximumRedirection 0
}

# The download endpoint embeds the logo for standalone Windows installs.
function Draw-ReceiptLogo($g, $width, $top) {
    $embedded = '__RECEIPT_PNG__'
    if ($embedded.StartsWith('__')) {
        $bytes = [IO.File]::ReadAllBytes((Join-Path $PSScriptRoot 'public/alyana-receipt.png'))
    } else { $bytes = [Convert]::FromBase64String($embedded) }
    $stream = [IO.MemoryStream]::new($bytes)
    $logo = [Drawing.Image]::FromStream($stream)
    $attrs = [Drawing.Imaging.ImageAttributes]::new()
    try {
        $w = [int]($width * 0.40)
        $h = [int]($w * $logo.Height / $logo.Width)
        $box = [Drawing.Rectangle]::new([int](4+($width-$w)/2),[int]$top,$w,$h)
        $g.InterpolationMode = [Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
        $attrs.SetThreshold(0.95)
        $g.DrawImage($logo,$box,0,0,$logo.Width,$logo.Height,[Drawing.GraphicsUnit]::Pixel,$attrs)
        return $h
    } finally { $attrs.Dispose(); $logo.Dispose(); $stream.Dispose() }
}

function Write-CounterReceipt($printer, $job) {
    $document = [Drawing.Printing.PrintDocument]::new()
    $font = [Drawing.Font]::new('Segoe UI', 8)
    $small = [Drawing.Font]::new('Segoe UI', 7)
    $total = [Drawing.Font]::new('Segoe UI', 11, [Drawing.FontStyle]::Bold)
    $pen = [Drawing.Pen]::new([Drawing.Color]::Black,1)
    $dash = [Drawing.Pen]::new([Drawing.Color]::Black,0.6)
    $dash.DashStyle = [Drawing.Drawing2D.DashStyle]::Dash
    $rows = @($job.rows)
    if (!$job.rows) {
        $rows = @(foreach ($text in $job.lines) { @{kind='center';left=$text;right=''} })
    }
    $bold = [Drawing.Font]::new('Segoe UI', 8.5, [Drawing.FontStyle]::Bold)
    try {
        $position = @{index=0;offset=0}
        $drawPage = {
            param($sender,$eventArgs)
            $g = $eventArgs.Graphics
            $width = [Math]::Min(272.0, [double]$eventArgs.PageSettings.PrintableArea.Width - 10)
            $bottom = $eventArgs.PageSettings.PrintableArea.Height - 6
            if ($width -lt 150 -or $bottom -lt 50) { throw 'Select 80 mm receipt paper in printer preferences.' }
            $g.SmoothingMode = [Drawing.Drawing2D.SmoothingMode]::AntiAlias
            $y = 6.0
            if ($position.index -eq 0) {
                $logoHeight = Draw-ReceiptLogo $g $width $y
                $y += $logoHeight + 5
            }
            while ($position.index -lt $rows.Count) {
                $row = $rows[$position.index]
                $kind = $row.kind
                if ($kind -in 'dash','rule') {
                    if ($y + 8 -gt $bottom) { $eventArgs.HasMorePages=$true; return }
                    $stroke = if ($kind -eq 'dash') { $dash } else { $pen }
                    $g.DrawLine($stroke,[single]4,[single]($y+3),[single]($width+4),[single]($y+3))
                    $y += 8
                    $position.index++
                    continue
                }
                $face = switch ($kind) {
                    'total' { $total }
                    {$_ -in 'name','heading','item','thanks'} { $bold }
                    {$_ -in 'columns','small','detail'} { $small }
                    default { $font }
                }
                $right = if ($position.offset -eq 0) { [string]$row.right } else { '' }
                $rightWidth = if ($right) { $g.MeasureString($right,$face).Width } else { 0 }
                $middle = if ($position.offset -eq 0) { [string]$row.middle } else { '' }
                $limit = $width - $rightWidth - 6
                if ($row.middle) {
                    $middleWidth = $g.MeasureString([string]$row.middle,$small).Width
                    $middleEnd = $width - [Math]::Max(($width * 0.30),($g.MeasureString([string]$row.right,$face).Width + 4))
                    $limit = $middleEnd - [Math]::Max(($width * 0.28),$middleWidth) - 4
                }
                $part = ([string]$row.left).Substring($position.offset)
                $length = [Math]::Min(72,$part.Length)
                while ($length -gt 1 -and $g.MeasureString($part.Substring(0,$length),$face).Width -gt $limit) { $length-- }
                if ($length -lt $part.Length) {
                    $space = $part.Substring(0,$length).LastIndexOf(' ')
                    if ($space -gt 0) { $length = $space + 1 }
                }
                $text = $part.Substring(0,$length).Trim()
                $height = [Math]::Ceiling($g.MeasureString('Ag',$face).Height) + 1
                if ($y + $height -gt $bottom) { $eventArgs.HasMorePages=$true; return }
                $x = 4
                if ($kind -in 'name','thanks','small','center') { $x += ($width - $g.MeasureString($text,$face).Width)/2 }
                $g.DrawString($text,$face,[Drawing.Brushes]::Black,[single]$x,[single]$y)
                if ($middle) { $g.DrawString($middle,$small,[Drawing.Brushes]::Black,[single](4+$middleEnd-$middleWidth),[single]$y) }
                if ($right) { $g.DrawString($right,$face,[Drawing.Brushes]::Black,[single](4+$width-$rightWidth),[single]$y) }
                $y += $height
                $position.offset += $length
                if ($position.offset -ge $row.left.Length) {
                    if ($kind -in 'detail','thanks') { $y += 2 }
                    $position.index++
                    $position.offset=0
                }
            }
            $position.height = $y
            $eventArgs.HasMorePages=$false
        }
        if ($Preview) {
            $paperHeight = [Math]::Max(900, 200 + $rows.Count * 22 + 20 * [int](($rows | ForEach-Object { [Math]::Floor($_.left.Length / 12) } | Measure-Object -Sum).Sum))
            $paper = [Drawing.Bitmap]::new(600,[int](2*$paperHeight))
            $canvas = [Drawing.Graphics]::FromImage($paper)
            try {
                $canvas.Clear([Drawing.Color]::White)
                $canvas.TextRenderingHint = [Drawing.Text.TextRenderingHint]::AntiAliasGridFit
                $canvas.ScaleTransform(2,2)
                $canvas.TranslateTransform(10,8)
                $page = @{Graphics=$canvas;PageSettings=@{PrintableArea=@{Width=280;Height=($paperHeight-30)}};HasMorePages=$false}
                & $drawPage $null $page
                if ($page.HasMorePages) { throw 'Preview exceeds the sample paper size.' }
                $crop = $paper.Clone([Drawing.Rectangle]::new(0,0,600,[int](2*($position.height+22))),$paper.PixelFormat)
                try { $crop.Save($PreviewPath,[Drawing.Imaging.ImageFormat]::Png) } finally { $crop.Dispose() }
            } finally { $canvas.Dispose(); $paper.Dispose() }
            return
        }
        $document.PrinterSettings.PrinterName = $printer
        if (!$document.PrinterSettings.IsValid) { throw 'Selected printer is not installed.' }
        $document.PrintController = [Drawing.Printing.StandardPrintController]::new()
        $document.DocumentName = 'Alyana receipt ' + $job.id
        $document.DefaultPageSettings.Margins = [Drawing.Printing.Margins]::new(0,0,0,0)
        $document.add_PrintPage($drawPage)
        $document.Print()
    } finally {
        $small.Dispose()
        $total.Dispose()
        $pen.Dispose()
        $dash.Dispose()
        $font.Dispose()
        $bold.Dispose()
        $document.Dispose()
    }
}

if ($Preview) {
    if (!$PreviewPath) { $PreviewPath = Join-Path $env:TEMP ('Alyana-' + [guid]::NewGuid() + '.png') }
    $sample = @{lines=@('ALYANA AI','DEMO - NOT A SALE','Classic Smash','1 x Rs. 590.00 = Rs. 590.00','TOTAL  Rs. 590.00','Thank you for dining with us!')}
    if ([Console]::IsInputRedirected) {
        $reader = [IO.StreamReader]::new([Console]::OpenStandardInput(),[Text.Encoding]::UTF8)
        try { $data = $reader.ReadToEnd() } finally { $reader.Dispose() }
        if ($data) { $sample = $data | ConvertFrom-Json }
    }
    Write-CounterReceipt '' $sample
    Write-Output $PreviewPath
    return
}

try {
    if (!$Setup -and (Test-Path -LiteralPath $configFile)) {
        $connection = Import-Clixml -LiteralPath $configFile
    } else {
        $server = (Read-Host 'POS URL, e.g. https://your-pos.onrender.com').Trim().TrimEnd('/')
        $uri = [Uri]$server
        if (!$uri.IsAbsoluteUri -or $uri.AbsolutePath -ne '/' -or $uri.Query -or $uri.Fragment -or $uri.UserInfo -or
            !($uri.Scheme -eq 'https' -or ($uri.Scheme -eq 'http' -and $uri.IsLoopback))) { throw 'Enter the HTTPS POS address without a path.' }
        $printers = @([Drawing.Printing.PrinterSettings]::InstalledPrinters | Where-Object { $_ -notmatch 'Microsoft Print to PDF|XPS Document Writer|OneNote|^Fax$' })
        if (!$printers.Count) { throw 'Install your counter printer driver in Windows first.' }
        for ($i=0; $i -lt $printers.Count; $i++) { Write-Host "$($i+1) - $($printers[$i])" }
        $number = [int](Read-Host 'Choose the counter printer number')
        if ($number -lt 1 -or $number -gt $printers.Count) { throw 'Invalid printer selection.' }
        $connection = [PSCustomObject]@{Server=$server;Printer=$printers[$number-1];Key=(Read-Host 'Printer key from POS Settings' -AsSecureString)}
        $connection | Export-Clixml -LiteralPath $configFile
    }
    Write-Host "Counter printer: $($connection.Printer). Keep this window open. Ctrl+C stops printing."
    $pending = $null
    while ($true) {
        try {
            if ($pending) {
                $null = Send-CounterRequest $connection $pending
                $pending = $null
            }
            $reply = Send-CounterRequest $connection @{action='next';printer=$connection.Printer}
            if (!$reply.job) { Start-Sleep -Seconds 3; continue }
            $job = $reply.job
            $result = 'failed'
            try {
                Write-CounterReceipt $connection.Printer $job
                $result = 'submitted'
                Write-Host "Receipt $($job.id) sent to Windows."
            } catch { Write-Warning "Receipt $($job.id) failed. Check printer and reprint from Orders." }
            $pending = @{action='finish';id=$job.id;claim=$job.claim;state=$result}
        } catch {
            if ($_.Exception.Response -and [int]$_.Exception.Response.StatusCode -eq 401) {
                Remove-Item -LiteralPath $configFile
                throw 'Printer key revoked or invalid. Run again to pair.'
            }
            Write-Warning 'Cannot reach POS. Retrying in 5 seconds.'
            Start-Sleep -Seconds 5
        }
    }
} catch {
    Write-Warning $_.Exception.Message
    $null = Read-Host 'Press Enter to exit'
}
