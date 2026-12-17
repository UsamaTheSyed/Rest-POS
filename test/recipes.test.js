import test from 'node:test';
import assert from 'node:assert/strict';
import {openStore} from '../lib/store.js';
import {seedDemoData} from '../lib/demo-data.js';
import {customerOrdering} from '../lib/customer-ordering.js';

function fixture(t){
 const s=openStore(':memory:');t.after(()=>s.db.close());
 const u=s.setup({restaurant:'Test',name:'Owner',email:'test@example.com',password:'test-password-123'});
 seedDemoData(s,u);
 const item=name=>s.inventory(u).find(p=>p.name==='Demo · '+name);
 const order={type:'Dine-in',requestKey:'demo',items:[{id:3,qty:10}],expectedTotal:5500};
 return {s,u,item,order};
}
test('ten burgers deduct once including retries, edits and deferred payment',t=>{
 const {s,u,item,order}=fixture(t);
 const {id}=s.createOrder(u,order);s.createOrder(u,order);
 assert.equal(item('Chicken breast').quantity,23.5);
 assert.equal(item('Burger buns').quantity,110);
 assert.equal(item('House sauce').quantity,0.8);
 assert.equal(item('Cooking oil').quantity,14.9);
 s.updateProduct(u,3,{available:true,price:550,recipe:[{itemId:item('Chicken breast').id,quantity:0.2}]});
 s.editOrder(u,id,{items:[{id:3,qty:8}],expectedTotal:4400,expectedRevision:0});
 assert.equal(item('Chicken breast').quantity,23.8);
 assert.equal(item('Burger buns').quantity,112);
 s.editOrder(u,id,{items:[{id:3,qty:9}],expectedTotal:4950,expectedRevision:1});
 s.collectPayment(u,id,{expectedRevision:2,payment:'Cash',expectedTotal:4950});
 assert.equal(item('Chicken breast').quantity,23.6);
 assert.match(s.stockHistory(u,item('Chicken breast').id)[0].reason,/Order #1/);
});
test('shortage rolls back all stock and order writes, including edits',t=>{
 const {s,u,item,order}=fixture(t);
 const large={...order,items:[{id:3,qty:51}],expectedTotal:28050};
 assert.throws(()=>s.createOrder(u,large),/House sauce/);
 assert.equal(s.orders(u).length,0);
 assert.equal(item('Chicken breast').quantity,25);
 const {id}=s.createOrder(u,order);
 assert.throws(()=>s.editOrder(u,id,{...large,expectedRevision:0}),/House sauce/);
 assert.equal(s.getOrder(u,id).revision,0);
 assert.equal(item('Chicken breast').quantity,23.5);
});
test('customer requests only consume ingredients when accepted',t=>{
 const {s,u,item,order}=fixture(t),q=customerOrdering(s);
 const table=q.addTable(u,{label:'Table 01'});
 const request=q.place(table.token,order);
 assert.equal(item('Burger buns').quantity,120);
 q.decide(u,request.id,'accept');q.decide(u,request.id,'accept');
 assert.equal(item('Burger buns').quantity,110);
});
test('owner can link and remove recipes, cash sales combine shared ingredients',t=>{
 const {s,u,item}=fixture(t);
 const recipe=[{itemId:item('Milk').id,quantity:0.125}];
 const product=s.addProduct(u,{name:'Tea',category:'Drinks',price:100,available:true,recipe});
 assert.deepEqual(s.recipes(u)[product.id],recipe);
 assert.throws(()=>s.recipes({...u,role:'cashier'}),/Owner/);
 assert.throws(()=>s.updateProduct(u,product.id,{price:100,available:true,recipe:[...recipe,...recipe]}),/duplicate/);
 s.createOrder(u,{requestKey:'cash',type:'Takeaway',payment:'Cash',items:[{id:product.id,qty:2},{id:10,qty:1}],expectedTotal:550});
 assert.equal(item('Milk').quantity,2.45);
 s.updateProduct(u,product.id,{price:100,available:true,recipe:[]});
 assert.deepEqual(s.recipes(u)[product.id],[]);
});
