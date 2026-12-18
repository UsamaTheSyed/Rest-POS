import {receiptRows} from '../public/receipt-layout.js';
import {createHash,randomBytes} from 'node:crypto';

const key=()=>randomBytes(32).toString('hex');
const digest=value=>createHash('sha256').update(value).digest('hex');
const amount=value=>'Rs. '+value.toLocaleString('en-PK',{minimumFractionDigits:2,maximumFractionDigits:2});
const clean=value=>String(value).replace(/[\x00-\x1f\x7f]+/g,' ').trim();
function receipt(name,order){
  if(!order)return [clean(name),'TEST RECEIPT','Counter printer connected','No payment recorded'];
  return [clean(name),'PAID  /  Order #'+order.id,
    new Date(order.paidAt).toLocaleString('en-GB',{timeZone:'Asia/Karachi'}),
    clean(order.type+' '+order.customer),'--------------------------------',
    ...order.items.flatMap(p=>[clean(p.name),p.qty+' x '+amount(p.price)+' = '+amount(p.price*p.qty)]),
    '--------------------------------','Subtotal  '+amount(order.subtotal),'Tax  '+amount(order.tax),
    'TOTAL  '+amount(order.total),clean(order.payment),'Thank you for dining with us!',
    'Internal sales receipt.','Not a fiscal authority-verified invoice.'];
}

export function counterPrinting(db,{fail,transaction,audit,getOrder}){
  db.exec(`CREATE TABLE IF NOT EXISTS counter_printers(
      restaurant_id INTEGER PRIMARY KEY REFERENCES restaurants(id), token_hash TEXT UNIQUE NOT NULL,
      seen INTEGER, printer TEXT NOT NULL DEFAULT '');
    CREATE TABLE IF NOT EXISTS counter_jobs(
      id INTEGER PRIMARY KEY, restaurant_id INTEGER NOT NULL REFERENCES restaurants(id),
      order_id INTEGER UNIQUE REFERENCES orders(id), created INTEGER NOT NULL, state TEXT NOT NULL,
      claim TEXT, updated INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS counter_pending ON counter_jobs(restaurant_id,state,id);`);
  const config=db.prepare('SELECT * FROM counter_printers WHERE restaurant_id=?');
  const owner=u=>{if(u.role!=='owner')fail('Owner access required',403);};
  function enqueue(u,orderId){
    if(!config.get(u.restaurant_id))return;
    const now=Date.now();
    db.prepare("INSERT INTO counter_jobs(restaurant_id,order_id,created,state,updated) VALUES(?,?,?,'queued',?) ON CONFLICT(order_id) DO NOTHING")
      .run(u.restaurant_id,orderId,now,now);
  }
  function status(u){
    owner(u);
    const c=config.get(u.restaurant_id);
    const jobs=db.prepare('SELECT id,order_id,created,state,updated FROM counter_jobs WHERE restaurant_id=? ORDER BY id DESC LIMIT 20').all(u.restaurant_id);
    return {enabled:!!c,printer:c?.printer,online:!!c?.seen&&Date.now()-c.seen<20000,jobs};
  }
  function configure(u,action){
    owner(u);
    return transaction(()=>{
      const id=u.restaurant_id;
      if(action==='test'){
        if(!config.get(id))fail('Enable printing first');
        enqueue(u,null);
        return status(u);
      }
      if(!['enable','disable'].includes(action))fail('Invalid printer action');
      const token=key();
      db.prepare('DELETE FROM counter_printers WHERE restaurant_id=?').run(id);
      db.prepare("UPDATE counter_jobs SET state='cancelled',updated=? WHERE restaurant_id=? AND state='queued'").run(Date.now(),id);
      if(action==='enable')db.prepare('INSERT INTO counter_printers(restaurant_id,token_hash) VALUES(?,?)').run(id,digest(token));
      audit(u,'counter.'+action,id);
      return {...status(u),token:action==='enable'?token:undefined};
    });
  }
  function agent(token,input){
    if(!/^[a-f0-9]{64}$/.test(token))fail('Invalid printer key',401);
    return transaction(()=>{
      const c=db.prepare('SELECT * FROM counter_printers WHERE token_hash=?').get(digest(token));
      if(!c)fail('Printer disconnected',401);
      const rid=c.restaurant_id,now=Date.now();
      if(input.action==='finish'){
        if(!['submitted','failed'].includes(input.state)||!Number.isSafeInteger(input.id)||typeof input.claim!=='string')fail('Invalid print result');
        const job=db.prepare('SELECT state FROM counter_jobs WHERE restaurant_id=? AND id=? AND claim=?').get(rid,input.id,input.claim);
        if(!job||!['printing',input.state].includes(job.state))fail('Unknown print job',409);
        db.prepare('UPDATE counter_jobs SET state=?,updated=? WHERE id=?').run(input.state,now,input.id);
        return {ok:true};
      }
      if(input.action!=='next'||typeof input.printer!=='string'||!input.printer.trim()||input.printer.length>256)fail('Invalid printer');
      if(now-c.seen>8000||c.printer!==input.printer)db.prepare('UPDATE counter_printers SET seen=?,printer=? WHERE restaurant_id=?').run(now,input.printer,rid);
      // Don't unexpectedly print old receipts when a disconnected counter reconnects.
      db.prepare("UPDATE counter_jobs SET state='expired',updated=? WHERE restaurant_id=? AND state='queued' AND created<?").run(now,rid,now-15*60000);
      const job=db.prepare("SELECT * FROM counter_jobs WHERE restaurant_id=? AND state='queued' ORDER BY id LIMIT 1").get(rid);
      if(!job)return {job:null};
      const claim=key();
      db.prepare("UPDATE counter_jobs SET state='printing',claim=?,updated=? WHERE id=?").run(claim,now,job.id);
      const name=db.prepare('SELECT name FROM restaurants WHERE id=?').get(rid).name;
      const order=job.order_id?getOrder({restaurant_id:rid},job.order_id):null;
      return {job:{id:job.id,claim,lines:receipt(name,order),rows:receiptRows(name,order)}};
    });
  }
  return {enqueue,status,configure,agent};
}
