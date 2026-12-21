import test from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import {randomUUID} from 'node:crypto';
import {postgresApp,createApp} from '../server.js';
import {openStore} from '../lib/store.js';
import {seedDemoData} from '../lib/demo-data.js';

const url=process.env.POS_TEST_DATABASE_URL;
const creds={email:'test@example.com',password:'restart-test-1234'};
const setup={...creds,restaurant:'Restart test',name:'Owner'};
test('Postgres restores data after a fresh process cache and rejects duplicate imports',{skip:!url},async t=>{
  const schema='check_'+randomUUID().replaceAll('-','');
  const admin=new pg.Client({connectionString:url});
  await admin.connect();
  await admin.query('CREATE SCHEMA '+schema);
  t.after(async()=>{await admin.query('DROP SCHEMA '+schema+' CASCADE');await admin.end()});
  const scoped=new URL(url);
  scoped.searchParams.set('options','-c search_path='+schema);
  const connect=source=>postgresApp(scoped.href,{},source).store;
  const source=openStore(':memory:');
  createApp(source,{});
  const owner=source.setup(setup);
  seedDemoData(source,owner);
  const input={requestKey:'historical',orderDate:'2024-02-29',type:'Dine-in',items:[{id:3,qty:1}],expectedTotal:550,payment:'Cash'};
  const first=source.createOrder(owner,input);
  const a=connect(source.db);
  try{
    assert.equal(a.getOrder(owner,first.id).trackingToken,first.trackingToken);
    assert.equal(a.createOrder(owner,input).id,first.id);
    assert.equal(seedDemoData(a,owner).added,false);
    a.createOrder(owner,{...input,requestKey:'next'});
    a.db.prepare('INSERT INTO menu_images VALUES(?,?,?,?)').run('demo',1,'image/png',Buffer.from([0,127,255]));
    const item=a.inventory(owner)[0];
    a.purchase(owner,{requestKey:'buy',supplier:'Supplier',invoice:'ABC',date:'2024-02-01',paid:0,method:'Cash',lines:[{itemId:item.id,quantity:1,rate:200}]});
    assert.throws(()=>a.createOrder(owner,{...input,requestKey:'bad',expectedTotal:1}));
    a.db.prepare('DELETE FROM sessions').run();
  }finally{a.db.close();}
  assert.throws(()=>connect(source.db),/empty/);
  source.db.close();
  const b=connect();
  try{
    assert.equal(b.login(creds).user.id,owner.id);
    assert.equal(b.orders(owner).length,2);
    assert.equal(b.report(owner)[0].total,1100);
    assert.equal(b.finances(owner).purchases.length,1);
    assert.equal(b.inventory(owner).length,12);
    assert.deepEqual([...b.db.prepare('SELECT bytes FROM menu_images').get().bytes],[0,127,255]);
    assert.deepEqual(b.db.prepare('PRAGMA foreign_key_check').all(),[]);
  }finally{b.db.close();}
});

test('fresh Postgres setup survives restart and refuses stale writes',{skip:!url},async t=>{
  const schema='check_'+randomUUID().replaceAll('-','');
  const admin=new pg.Client({connectionString:url});
  await admin.connect();
  await admin.query('CREATE SCHEMA '+schema);
  t.after(async()=>{await admin.query('DROP SCHEMA '+schema+' CASCADE');await admin.end()});
  const scoped=new URL(url);
  scoped.searchParams.set('options','-c search_path='+schema);
  const connect=()=>postgresApp(scoped.href,{});
  const a=connect();
  const owner=a.store.setup(setup);
  const b=connect();
  try{
    assert.equal(b.store.needsSetup(),false);
    const {token}=b.store.login(creds);
    b.store.logout(token);
    const sale={requestKey:'fresh',items:[{id:1,qty:1}],expectedTotal:590,type:'Takeaway'};
    b.store.createOrder(owner,sale);
    assert.throws(()=>a.store.createOrder(owner,sale),/concurrent writer/);
    assert.equal(a.persistence.failed,true);
    const c=connect();
    try{
      assert.ok(!c.store.session(token));
      assert.equal(c.store.orders(owner).length,1);
      assert.equal(c.store.orders(owner)[0].status,'queued');
    }finally{c.store.db.close();}
  }finally{a.store.db.close();b.store.db.close();}
});

test('connection failure cannot silently switch to an empty SQLite database',()=>{
  assert.throws(()=>postgresApp('postgresql://test@127.0.0.1:1/unreachable',{}),/PostgreSQL/);
});
