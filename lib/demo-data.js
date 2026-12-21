import {linkDemoRecipes} from './demo-recipes.js';
import {fail} from './store.js';

export function installDemoSchema(db){
 db.exec('CREATE TABLE IF NOT EXISTS demo_datasets(restaurant_id INTEGER NOT NULL REFERENCES restaurants(id),version TEXT NOT NULL,created_at TEXT NOT NULL,PRIMARY KEY(restaurant_id,version))');
}
// A one-time, atomic dataset per restaurant. Never changes existing records or creates logins.
export function seedDemoData(store,user,now=new Date()) {
 if(user.role!=='owner')fail('Owner access required',403);
 const db=store.db;
 installDemoSchema(db);
 db.exec('BEGIN IMMEDIATE');
 try {
  if(db.prepare('SELECT 1 FROM demo_datasets WHERE restaurant_id=? AND version=?').get(user.restaurant_id,'operations-v1')){db.exec('COMMIT');return {added:false};}
  const stock=[['Chicken breast','kg',25,5],['Beef mince','kg',18,4],['Burger buns','piece',120,30],['Cheddar cheese','kg',2,3],['Potatoes','kg',40,10],['Cooking oil','litre',15,5],['Rice','kg',30,8],['Milk','litre',3,5],['Cola cans','piece',96,24],['Takeaway boxes','piece',150,40],['Tomatoes','kg',8,3],['House sauce','litre',1,2]];
  const stamp=now.toISOString();
  for(const [name,unit,quantity,minimum] of stock){
   const opening=(quantity+2)*1000,balance=quantity*1000;
   const id=Number(db.prepare('INSERT INTO stock_items(restaurant_id,name,unit,quantity,minimum,supplier) VALUES(?,?,?,?,?,?)').run(user.restaurant_id,'Demo · '+name,unit,balance,minimum*1000,'Demo supplier').lastInsertRowid);
   const movement=db.prepare('INSERT INTO stock_movements(restaurant_id,item_id,user_id,kind,delta,balance,reason,created_at,request_key,request_body) VALUES(?,?,?,?,?,?,?,?,?,?)');
   movement.run(user.restaurant_id,id,user.id,'opening',opening,opening,'Demo opening stock',new Date(now.getTime()-86400000).toISOString(),'demo-opening:'+id,'');
   movement.run(user.restaurant_id,id,user.id,'use',-2000,balance,'Demo kitchen preparation',stamp,'demo-use:'+id,'');
  }
  linkDemoRecipes(db,user.restaurant_id);
  const staff=[['Ahmed','Head chef'],['Ayesha','Restaurant manager'],['Bilal','Cashier'],['Sana','Server'],['Hamza','Kitchen assistant'],['Ali','Delivery rider']];
  for(const [index,[name,job]] of staff.entries()){
   const id=Number(db.prepare('INSERT INTO employees(restaurant_id,name,job) VALUES(?,?,?)').run(user.restaurant_id,'Demo · '+name,job).lastInsertRowid);
   for(let day=1;day<=7;day++){
    if((day+index)%6===0)continue;
    const date=new Date(now.getTime()+5*3600000-day*86400000).toISOString().slice(0,10);
    const start=new Date(date+'T10:00:00+05:00'),end=new Date(start.getTime()+(8*60+index*5)*60000);
    db.prepare('INSERT INTO attendance(restaurant_id,employee_id,clock_in,clock_out,recorded_by,closed_by) VALUES(?,?,?,?,?,?)').run(user.restaurant_id,id,start.toISOString(),end.toISOString(),user.id,user.id);
   }
   if(index<3)db.prepare('INSERT INTO attendance(restaurant_id,employee_id,clock_in,recorded_by) VALUES(?,?,?,?)').run(user.restaurant_id,id,stamp,user.id);
  }
  db.prepare('INSERT INTO demo_datasets VALUES(?,?,?)').run(user.restaurant_id,'operations-v1',stamp);
  db.prepare('INSERT INTO audit(restaurant_id,user_id,action,entity_id,created_at) VALUES(?,?,?,?,?)').run(user.restaurant_id,user.id,'demo.operations_loaded',user.restaurant_id,stamp);
  db.exec('COMMIT');return {added:true,inventory:stock.length,employees:staff.length};
 }catch(error){db.exec('ROLLBACK');throw error;}
}
