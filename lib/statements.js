import {fail} from './store.js';

const money=n=>(n/100).toLocaleString('en-PK',{minimumFractionDigits:2,maximumFractionDigits:2});
const sum=(rows,key)=>rows.reduce((n,r)=>n+r[key],0);
const valid=d=>/^\d{4}-\d{2}-\d{2}$/.test(d)&&Number.isFinite(Date.parse(d))&&new Date(d).toISOString().slice(0,10)===d;
export function statement(store,user,{type,from,to,filter}){
  if(user.role!=='owner')fail('Owner access required',403);
  if(!valid(from)||!valid(to)||from>to||Date.parse(to)-Date.parse(from)>365*86400000)fail('Choose a date range of 1 to 366 days');
  const anchor=new Date(from);
  if(type==='daily')to=from;
  if(type==='weekly'){
    anchor.setUTCDate(anchor.getUTCDate()-(anchor.getUTCDay()+6)%7);
    from=anchor.toISOString().slice(0,10);
    anchor.setUTCDate(anchor.getUTCDate()+6);
    to=anchor.toISOString().slice(0,10);
  }
  if(type==='monthly'){
    from=from.slice(0,7)+'-01';
    anchor.setUTCMonth(anchor.getUTCMonth()+1,0);
    to=anchor.toISOString().slice(0,10);
  }
  const rid=user.restaurant_id,db=store.db;
  const report=(title,note,columns,widths,rows,summary)=>({type,from,to,restaurant:store.restaurant(user).name,title,note,columns,widths,rows,summary});
  const query=sql=>db.prepare(sql).all(rid,from,to);
  if(['daily','weekly','monthly','sales'].includes(type)){
    const dates={daily:'Daily sales',weekly:'Weekly sales',monthly:'Monthly sales',sales:'Sales by date'};
    const rows=query(`SELECT date(paid_at,'+5 hours') AS day,id,type,payment,subtotal,tax,total
      FROM orders WHERE restaurant_id=? AND date(paid_at,'+5 hours') BETWEEN ? AND ? ORDER BY paid_at,id`);
    const groups=new Map();
    for(const r of rows){
      const g=groups.get(r.day)||{orders:0,subtotal:0,tax:0,total:0};
      g.orders++;g.subtotal+=r.subtotal;g.tax+=r.tax;g.total+=r.total;groups.set(r.day,g);
    }
    const summary=[['Orders',rows.length],['Subtotal',money(sum(rows,'subtotal'))],['Tax',money(sum(rows,'tax'))],['Total',money(sum(rows,'total'))]];
    const note='Paid orders by payment date. Unpaid orders are excluded.';
    if(type==='daily')return report(dates[type],note,['Order','Service','Payment','Subtotal','Tax','Total'],[12,17,23,17,14,17],
      rows.map(r=>['#'+r.id,r.type,r.payment,money(r.subtotal),money(r.tax),money(r.total)]),summary);
    return report(dates[type],note,['Date','Orders','Subtotal','Tax','Total'],[22,14,23,18,23],
      [...groups].map(([d,g])=>[d,g.orders,money(g.subtotal),money(g.tax),money(g.total)]),summary);
  }
  if(type==='inventory'||type==='movements'){
    const items=db.prepare('SELECT id,name,unit FROM stock_items WHERE restaurant_id=? ORDER BY name').all(rid).filter(i=>!filter||i.id===Number(filter));
    if(filter&&!items.length)fail('Stock item not found',404);
    const byId=new Map(items.map(i=>[i.id,{...i,opening:0,in:0,out:0}]));
    const entries=db.prepare(`SELECT m.*,date(m.created_at,'+5 hours') AS day,u.name AS staff FROM stock_movements m
      JOIN users u ON u.id=m.user_id WHERE m.restaurant_id=? AND date(m.created_at,'+5 hours')<=? ORDER BY m.created_at,m.id`).all(rid,to);
    const rows=[];
    for(const e of entries){
      const item=byId.get(e.item_id);
      if(!item)continue;
      if(e.day<from){item.opening+=e.delta;continue;}
      if(e.delta>0)item.in+=e.delta;else item.out-=e.delta;
      if(type==='movements')rows.push([e.day,item.name,e.kind,e.reason,e.staff,(e.delta/1000)+' '+item.unit,(e.balance/1000)+' '+item.unit]);
    }
    if(type==='movements')return report('Stock movements','Changes by recording date. Balance is shown after each entry.',
      ['Date','Item','Type','Reference','Staff','Change','Balance'],[13,17,11,22,13,12,12],rows,[['Entries',rows.length]]);
    return report('Inventory statement','Quantities in stock units. Adjustments and recipe returns are included.',
      ['Item','Unit','Opening','In','Out','Closing'],[30,10,15,15,15,15],
      [...byId.values()].map(i=>[i.name,i.unit,i.opening/1000,i.in/1000,i.out/1000,(i.opening+i.in-i.out)/1000]),[['Items',items.length]]);
  }
  if(type==='expenses'){
    const rows=query('SELECT * FROM expenses WHERE restaurant_id=? AND date BETWEEN ? AND ? ORDER BY date,id');
    return report('Operating expenses','Paid expenses only. Supplier payments appear in the account statement.',
      ['Date','Category','Description','Method','Amount'],[16,19,31,17,17],rows.map(r=>[r.date,r.category,r.note,r.method,money(r.amount)]),
      [['Entries',rows.length],['Total expenses',money(sum(rows,'amount'))]]);
  }
  if(type==='purchases'){
    const rows=query(`SELECT p.date,p.invoice,s.name AS supplier,l.* FROM purchases p JOIN suppliers s ON s.id=p.supplier_id
      JOIN purchase_lines l ON p.id=l.purchase_id WHERE p.restaurant_id=? AND p.date BETWEEN ? AND ? ORDER BY p.date,p.id`);
    return report('Purchase register','Invoice values include purchases made on credit.',
      ['Date','Supplier','Invoice','Item','Quantity','Rate','Amount'],[13,16,14,17,12,13,15],
      rows.map(r=>[r.date,r.supplier,r.invoice,r.name,r.quantity/1000+' '+r.unit,money(r.rate),money(r.amount)]),
      [['Invoices',new Set(rows.map(r=>r.purchase_id)).size],['Total purchases',money(sum(rows,'amount'))]]);
  }
  if(type!=='suppliers'&&type!=='account')fail('Unknown report');
  const supplier=type==='suppliers';
  const vendor=supplier&&filter?db.prepare('SELECT name FROM suppliers WHERE restaurant_id=? AND id=?').get(rid,Number(filter)):null;
  if(supplier&&filter&&!vendor)fail('Supplier not found',404);
  const ledger=supplier?`SELECT p.date,s.name||' / '||p.invoice AS ref,p.total AS incoming,0 AS outgoing,p.supplier_id AS vendor
      FROM purchases p JOIN suppliers s ON s.id=p.supplier_id WHERE p.restaurant_id=@rid`:
    `SELECT date(paid_at,'+5 hours') AS date,'Order #'||id||' / '||payment AS ref,total AS incoming,0 AS outgoing,NULL AS vendor
      FROM orders WHERE restaurant_id=@rid AND paid_at IS NOT NULL
      UNION ALL SELECT date,category||' / '||note,0,amount,NULL FROM expenses WHERE restaurant_id=@rid`;
  const sql=ledger+` UNION ALL SELECT t.date,s.name||' / '||p.invoice||' / '||t.method,0,t.amount,p.supplier_id
    FROM supplier_payments t JOIN purchases p ON p.id=t.purchase_id JOIN suppliers s ON s.id=p.supplier_id WHERE p.restaurant_id=@rid`;
  const records=db.prepare(`SELECT * FROM (${sql}) WHERE date<=@end AND (@vendor IS NULL OR vendor=@vendor) ORDER BY date,incoming DESC,ref`)
    .all({rid,end:to,vendor:vendor?Number(filter):null});
  let opening=0;
  const rows=records.filter(r=>{if(r.date>=from)return true;opening+=r.incoming-r.outgoing;return false;});
  let balance=opening;
  const data=rows.map(r=>[r.date,r.ref,money(r.incoming),money(r.outgoing),money(balance+=r.incoming-r.outgoing)]);
  const plus=supplier?'Billed':'Received',minus=supplier?'Paid':'Paid out';
  return report(supplier?'Supplier statement':'Account statement',supplier?(vendor?.name||'All suppliers')+' / Balance is the amount owed.':
    'Recorded sales payments less supplier payments and paid expenses. This is not a bank balance or profit.',
    ['Date','Reference',plus,minus,'Balance'],[15,31,17,17,20],data,
    [['Opening',money(opening)],[plus,money(sum(rows,'incoming'))],[minus,money(sum(rows,'outgoing'))],['Closing',money(balance)]]);
}
