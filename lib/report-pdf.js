import PDFDocument from 'pdfkit';
import {createRequire} from 'node:module';
const resolve=createRequire(import.meta.url).resolve;
export function reportPdf(report){
  const doc=new PDFDocument({size:'A4',margin:0,autoFirstPage:false,info:{Title:report.title,Author:report.restaurant}});
  for(const [name,weight] of [['body',400],['bold',700]])doc.registerFont(name,resolve('@fontsource/noto-sans/files/noto-sans-latin-'+weight+'-normal.woff'));
  const chunks=[];
  const result=new Promise((done,reject)=>{
    doc.on('data',chunk=>chunks.push(chunk));
    doc.on('error',reject);
    doc.on('end',()=>done(Buffer.concat(chunks)));
  });
  let page=0,y=0;
  const ink='#251637',muted='#605a70',purple='#5834ba',width=531;
  const clean=v=>String(v).replace(/\s+/g,' ').trim();
  function label(v,x,top,w,size=9,font='body',color=ink,align='left'){
    doc.font(font).fontSize(size).fillColor(color).text(clean(v),x,top,{width:w,align});
  }
  function height(v,w,size=9,font='body'){
    return doc.font(font).fontSize(size).heightOfString(clean(v),{width:w});
  }
  const widths=report.widths.map(n=>width*n/100);
  const align=report.columns.map(c=>/^(Orders|Subtotal|Tax|Total|Opening|In|Out|Closing|Change|Balance|Quantity|Rate|Amount|Received|Billed|Paid|Paid out)$/.test(c)?'right':'left');
  function row(values,header=false,index=0){
    const font=header?'bold':'body',size=8;
    const h=Math.max(...values.map((v,i)=>height(v,widths[i]-12,size,font)))+14;
    if(!header&&y+h>787)start();
    doc.rect(32,y,width,h).fill(header?ink:index%2?'#f4f2fb':'#ffffff');
    let x=32;
    values.forEach((v,i)=>{label(v,x+6,y+7,widths[i]-12,size,font,header?'white':ink,align[i]);x+=widths[i];});
    y+=h;
  }
  function start(){
    doc.addPage();page++;
    doc.rect(0,0,596,6).fill(purple);
    label('ALYANA AI     /     RESTAURANT REPORTS',32,26,width,9,'bold',purple);
    label('PKR   /   Pakistan time',375,26,188,9,'body',muted,'right');
    label(report.title,32,49,width,21,'bold');
    label(report.restaurant,32,85,307,10,'bold',purple);
    label(report.from+'   to   '+report.to,345,85,218,10,'body',muted,'right');
    y=97+height(report.restaurant,307,10,'bold');
    if(page===1){
      const w=width/report.summary.length;
      doc.roundedRect(32,y,width,56,7).fill('#f0ebff');
      report.summary.forEach(([key,value],i)=>{
        label(key,43+w*i,y+8,w-17,8,'body',muted);
        label(value,43+w*i,y+23,w-17,clean(value).length>13?9:12,'bold',purple);
      });
      y+=67;
      label(report.note,32,y,width,9,'body',muted);y+=height(report.note,width)+14;
    }
    row(report.columns,true);
    doc.moveTo(32,797).lineTo(563,797).strokeColor('#ddd7eb').stroke();
    label('ALYANA AI   /   '+report.title,32,806,370,8,'body',muted);
    label('Page '+page,450,806,113,8,'bold',purple,'right');
  }
  start();
  report.rows.forEach((values,i)=>row(values,false,i));
  if(!report.rows.length)label('No entries for this period.',32,y+18,width,10,'body',muted,'center');
  doc.end();
  return result;
}
