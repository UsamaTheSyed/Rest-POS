const clean=value=>String(value??'').replace(/[\x00-\x1f\x7f]+/g,' ').trim();
const price=n=>n.toLocaleString('en-PK',{minimumFractionDigits:2,maximumFractionDigits:2});
const stamp=value=>new Date(value).toLocaleString('en-GB',{timeZone:'Asia/Karachi',day:'2-digit',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit',hour12:true});
export function receiptRows(name,order){
  const rows=[];
  const add=(kind,left='',right='')=>rows.push({kind,left:clean(left),right:clean(right)});
  add('name',name);
  if(!order){
    add('rule');add('heading','TEST RECEIPT');add('center','Counter printer connected');add('small','No payment recorded');
    return rows;
  }
  const paid=order.paymentStatus==='paid';
  add('rule');
  add('heading','ORDER #'+order.id,paid?'PAID':'UNPAID');
  add('pair',order.type,stamp(order.date));
  if(order.customer)add('reference',order.customer);
  add('dash');
  add('columns','ITEM','AMOUNT (PKR)');
  rows.at(-1).middle='QTY x RATE';
  add('dash');
  for(const p of order.items){
    add('item',p.name,price(p.price*p.qty));
    rows.at(-1).middle=p.qty+' x '+price(p.price);
  }
  add('dash');
  add('pair','Subtotal',price(order.subtotal));
  add('pair','Tax',price(order.tax));
  add('rule');
  add('total',paid?'TOTAL':'DUE','Rs. '+price(order.total));
  add('rule');
  if(paid){
    add('pair','Payment',order.payment);
    add('pair','Paid at',stamp(order.paidAt));
  }else add('center','Payment not received');
  add('dash');
  add('thanks','Thank you for dining with us!');
  add('small',paid?'Internal sales receipt':'Internal bill');
  add('small','Not a fiscal authority-verified invoice.');
  return rows;
}
