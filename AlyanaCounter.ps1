# ALYANA AI - Windows counter receipt helper. Run under the cashier's Windows account.
param([switch]$Setup)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$configFile = Join-Path $env:LOCALAPPDATA 'AlyanaCounter.xml'

function Send-CounterRequest($connection, $message) {
    $secret = [System.Net.NetworkCredential]::new('', $connection.Key).Password
    $body = [Text.Encoding]::UTF8.GetBytes(($message | ConvertTo-Json -Compress))
    Invoke-RestMethod -Uri ($connection.Server + '/api/counter-agent') -Method Post -Headers @{Authorization="Bearer $secret"} -ContentType 'application/json; charset=utf-8' -Body $body -TimeoutSec 15 -MaximumRedirection 0
}

function Write-CounterReceipt($printer, $job) {
    $document = [Drawing.Printing.PrintDocument]::new()
    $font = [Drawing.Font]::new('Consolas', 8.5)
    $bold = [Drawing.Font]::new('Consolas', 10, [Drawing.FontStyle]::Bold)
    try {
        $document.PrinterSettings.PrinterName = $printer
        if (!$document.PrinterSettings.IsValid) { throw 'Selected printer is not installed.' }
        $document.PrintController = [Drawing.Printing.StandardPrintController]::new()
        $document.DocumentName = 'Alyana receipt ' + $job.id
        $document.DefaultPageSettings.Margins = [Drawing.Printing.Margins]::new(0,0,0,0)
        $position = @{index=0;offset=0}
        $document.add_PrintPage({
            param($sender,$eventArgs)
            $g = $eventArgs.Graphics
            $width = [Math]::Min(272.0, [double]$eventArgs.PageSettings.PrintableArea.Width - 10)
            $bottom = $eventArgs.PageSettings.PrintableArea.Height - 6
            if ($width -lt 150 -or $bottom -lt 50) { throw 'Select 80 mm receipt paper in printer preferences.' }
            $y = 4.0
            while ($position.index -lt $job.lines.Count) {
                $line = [string]$job.lines[$position.index]
                $face = if ($position.index -eq 0 -or $line.StartsWith('TOTAL ')) { $bold } else { $font }
                $height = [Math]::Ceiling($g.MeasureString('Ag',$face).Height) + 3
                if (($y + $height) -gt $bottom) { $eventArgs.HasMorePages = $true; return }
                $part = $line.Substring($position.offset)
                $length = [Math]::Min(48,$part.Length)
                while ($length -gt 1 -and $g.MeasureString($part.Substring(0,$length),$face).Width -gt $width) { $length-- }
                $g.DrawString($part.Substring(0,$length),$face,[Drawing.Brushes]::Black,[single]4,[single]$y)
                $y += $height
                $position.offset += $length
                if ($position.offset -ge $line.Length) { $position.index++; $position.offset=0 }
            }
            $eventArgs.HasMorePages=$false
        })
        $document.Print()
    } finally {
        $font.Dispose()
        $bold.Dispose()
        $document.Dispose()
    }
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
