import {openStore} from './lib/store.js';
import {randomUUID} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import assert from 'node:assert/strict';

const store=openStore(':memory:');
try{
  const owner=store.setup({name:'Preview',email:'demo@example.test',restaurant:'Foodies - DEMO ONLY',password:randomUUID()});
  const {token}=store.counter.configure(owner,'enable');
  const next=()=>store.counter.agent(token,{action:'next',printer:'Offline preview'}).job;
  const items=process.argv.includes('--long')
    ?store.menu(owner).map(p=>({id:p.id,qty:2}))
    :[{id:3,qty:2},{id:8,qty:1}];
  const expectedTotal=items.reduce((sum,line)=>sum+store.menu(owner).find(p=>p.id===line.id).price*line.qty,0);
  const order=store.createOrder(owner,{requestKey:'sample',type:'Dine-in',customer:'Table 01',items,expectedTotal});
  assert.equal(next(),null);
  const payment={payment:'Cash',expectedTotal:order.total};
  store.collectPayment(owner,order.id,payment);
  store.collectPayment(owner,order.id,payment);
  const job=next();
  assert.equal(job.rows.filter(row=>row.kind==='item').length,items.length);
  if(!process.argv.includes('--long'))assert.ok(job.lines.includes('TOTAL  Rs. 1,320.00'));
  assert.equal(next(),null);
  const output=join(tmpdir(),'Alyana-receipt-'+randomUUID()+'.png');
  const result=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-File',fileURLToPath(new URL('./AlyanaCounter.ps1',import.meta.url)),'-Preview','-PreviewPath',output],
    {input:JSON.stringify({lines:job.lines,rows:job.rows}),encoding:'utf8',windowsHide:true,timeout:20000});
  if(result.error)throw result.error;
  if(result.status!==0)throw new Error(result.stderr||result.stdout);
  console.log('Demo payment produced exactly one receipt. No printer or live data used.');
  console.log(output);
}finally{store.db.close();}
