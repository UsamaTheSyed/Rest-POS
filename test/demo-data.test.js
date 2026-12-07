import test from 'node:test';
import assert from 'node:assert/strict';
import {openStore} from '../lib/store.js';
import {seedDemoData} from '../lib/demo-data.js';
const setup={restaurant:'Demo test',name:'Owner',email:'owner@example.test',password:'demo-test-password'};
test('demo data is scoped, additive, repeatable and does not create sales or logins',()=>{
 const store=openStore(':memory:');try{
 const owner=store.setup(setup);
 store.addStock(owner,{name:'Real stock',unit:'kg',quantity:7,minimum:1});
 const other=Number(store.db.prepare('INSERT INTO restaurants(name) VALUES(?)').run('Other restaurant').lastInsertRowid);
 const result=seedDemoData(store,owner,new Date('2026-12-07T08:00:00Z'));
 assert.equal(result.inventory,12);assert.equal(store.inventory(owner).length,13);
 assert.equal(store.inventory(owner).find(x=>x.name==='Real stock').quantity,7);
 assert.equal(store.inventory(owner).filter(x=>x.low).length,3);
 assert.equal(store.db.prepare('SELECT count(*) n FROM employees WHERE user_id IS NULL').get().n,6);
 assert.equal(store.db.prepare('SELECT count(*) n FROM attendance WHERE clock_out IS NULL').get().n,3);
 assert.equal(store.db.prepare('SELECT count(*) n FROM stock_items WHERE restaurant_id=?').get(other).n,0);
 assert.equal(store.db.prepare('SELECT count(*) n FROM orders').get().n,0);
 assert.equal(store.db.prepare('SELECT count(*) n FROM users').get().n,1);
 assert.equal(seedDemoData(store,owner).added,false);assert.equal(store.inventory(owner).length,13);
 assert.throws(()=>seedDemoData(store,{...owner,role:'cashier'}),/Owner access/);
 }finally{store.db.close();}
});
test('demo import rolls back all records if a write fails',()=>{
 const store=openStore(':memory:');try{
 const owner=store.setup(setup);
 store.db.exec("CREATE TRIGGER reject_demo_employee BEFORE INSERT ON employees BEGIN SELECT RAISE(ABORT,'test failure'); END");
 assert.throws(()=>seedDemoData(store,owner),/test failure/);
 assert.equal(store.inventory(owner).length,0);
 assert.equal(store.db.prepare('SELECT count(*) n FROM stock_movements').get().n,0);
 assert.equal(store.db.prepare('SELECT count(*) n FROM demo_datasets').get().n,0);
 }finally{store.db.close();}
});
