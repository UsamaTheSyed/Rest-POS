// Money is stored in paisa and inventory quantities in thousandths of a unit.
export function finance(db,{fail,required,transaction,audit}){
  db.exec(`
    CREATE TABLE IF NOT EXISTS suppliers(
      id INTEGER PRIMARY KEY, restaurant_id INTEGER NOT NULL REFERENCES restaurants(id),
      name TEXT NOT NULL COLLATE NOCASE, UNIQUE(restaurant_id,name));
    CREATE TABLE IF NOT EXISTS purchases(
      id INTEGER PRIMARY KEY, restaurant_id INTEGER NOT NULL REFERENCES restaurants(id),
      supplier_id INTEGER NOT NULL REFERENCES suppliers(id), invoice TEXT NOT NULL COLLATE NOCASE,
      date TEXT NOT NULL, total INTEGER NOT NULL CHECK(total>0), UNIQUE(supplier_id,invoice));
    CREATE TABLE IF NOT EXISTS purchase_lines(
      purchase_id INTEGER NOT NULL REFERENCES purchases(id), item_id INTEGER NOT NULL REFERENCES stock_items(id),
      name TEXT NOT NULL, unit TEXT NOT NULL, quantity INTEGER NOT NULL, rate INTEGER NOT NULL,
      amount INTEGER NOT NULL, PRIMARY KEY(purchase_id,item_id));
    CREATE TABLE IF NOT EXISTS supplier_payments(
      id INTEGER PRIMARY KEY, purchase_id INTEGER NOT NULL REFERENCES purchases(id),
      date TEXT NOT NULL, amount INTEGER NOT NULL CHECK(amount>0), method TEXT NOT NULL, note TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS payments_by_purchase ON supplier_payments(purchase_id);
    CREATE TABLE IF NOT EXISTS expenses(
      id INTEGER PRIMARY KEY, restaurant_id INTEGER NOT NULL REFERENCES restaurants(id), date TEXT NOT NULL,
      category TEXT NOT NULL, amount INTEGER NOT NULL CHECK(amount>0), method TEXT NOT NULL, note TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS finance_requests(
      restaurant_id INTEGER NOT NULL, request_key TEXT NOT NULL, body TEXT NOT NULL, entity_id INTEGER NOT NULL,
      PRIMARY KEY(restaurant_id,request_key));`);
  function owner(u){if(u.role!=='owner')fail('Owner access required',403);}
  function amount(value,scale=100){
    const n=Math.round(value*scale);
    if(!Number.isFinite(value)||n<1||n>1000000000||Math.abs(value*scale-n)>0.00001)
      fail(scale===100?'Enter a positive PKR amount up to 10,000,000 with at most two decimals':'Enter a positive quantity with at most three decimals');
    return n;
  }
  function dateOf(date){
    const dateValue=typeof date==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(date)&&new Date(date);
    if(!dateValue||!Number.isFinite(dateValue.getTime())||dateValue.toISOString().slice(0,10)!==date||
       date>new Date(Date.now()+18000000).toISOString().slice(0,10))fail('Choose a valid date up to today');
    return date;
  }
  function method(value){
    if(!['Cash','Bank transfer','Card','Easypaisa','JazzCash','Other'].includes(value))fail('Select a payment method');
    return value;
  }
  function write(u,action,input,save){
    owner(u);
    return transaction(()=>{
      const key=required(input.requestKey,'request key',100),body=JSON.stringify([action,input]);
      const prior=db.prepare('SELECT * FROM finance_requests WHERE restaurant_id=? AND request_key=?').get(u.restaurant_id,key);
      if(prior){
        if(prior.body!==body)fail('Request key already used',409);
        return {id:prior.entity_id};
      }
      const id=save(dateOf(input.date));
      db.prepare('INSERT INTO finance_requests VALUES(?,?,?,?)').run(u.restaurant_id,key,body,id);
      audit(u,action,id);
      return {id};
    });
  }
  function pay(id,date,value,input){
    const note=input.note?required(input.note,'payment reference',300):'';
    return Number(db.prepare('INSERT INTO supplier_payments(purchase_id,date,amount,method,note) VALUES(?,?,?,?,?)')
      .run(id,date,value,method(input.method),note).lastInsertRowid);
  }
  const bills=`SELECT p.*,s.name AS supplier,COALESCE((SELECT sum(amount) FROM supplier_payments WHERE purchase_id=p.id),0) AS paid
    FROM purchases p JOIN suppliers s ON s.id=p.supplier_id WHERE p.restaurant_id=?`;
  return {
    purchase(u,input){return write(u,'purchase.created',input,date=>{
      const restaurant=u.restaurant_id;
      const supplier=required(input.supplier,'supplier',150).replace(/\s+/g,' ');
      const invoice=required(input.invoice,'invoice reference',80);
      if(!Array.isArray(input.lines)||!input.lines.length||input.lines.length>100)fail('Add 1–100 purchase items');
      db.prepare('INSERT OR IGNORE INTO suppliers(restaurant_id,name) VALUES(?,?)').run(restaurant,supplier);
      const vendor=db.prepare('SELECT id FROM suppliers WHERE restaurant_id=? AND name=?').get(restaurant,supplier);
      if(db.prepare('SELECT id FROM purchases WHERE supplier_id=? AND invoice=?').get(vendor.id,invoice))fail('Invoice already recorded for this supplier',409);
      const seen=new Set();
      const lines=input.lines.map(line=>{
        if(!Number.isSafeInteger(line?.itemId)||seen.has(line.itemId))fail('Choose each stock item once');
        seen.add(line.itemId);
        const item=db.prepare('SELECT * FROM stock_items WHERE id=? AND restaurant_id=? AND active=1').get(line.itemId,restaurant);
        if(!item)fail('Choose an active inventory item');
        const quantity=amount(line.quantity,1000),rate=amount(line.rate);
        if(item.quantity+quantity>1000000000)fail('Stock quantity exceeds supported limit');
        if(!Number.isSafeInteger(quantity*rate))fail('Purchase value exceeds supported limit');
        const cost=Math.round(quantity*rate/1000);
        if(!cost)fail('Line amount is less than one paisa');
        return {item,quantity,rate,cost};
      });
      const total=lines.reduce((sum,line)=>sum+line.cost,0);
      if(total>1000000000)fail('Invoice exceeds PKR 10,000,000');
      const paid=input.paid===0?0:amount(input.paid);
      if(paid>total)fail('Payment exceeds invoice total');
      const id=Number(db.prepare('INSERT INTO purchases(restaurant_id,supplier_id,invoice,date,total) VALUES(?,?,?,?,?)')
        .run(restaurant,vendor.id,invoice,date,total).lastInsertRowid);
      for(const {item,quantity,rate,cost} of lines){
        db.prepare('INSERT INTO purchase_lines VALUES(?,?,?,?,?,?,?)').run(id,item.id,item.name,item.unit,quantity,rate,cost);
        const balance=item.quantity+quantity;
        db.prepare('UPDATE stock_items SET quantity=?,supplier=? WHERE id=?').run(balance,supplier,item.id);
        db.prepare('INSERT INTO stock_movements(restaurant_id,item_id,user_id,kind,delta,balance,reason,created_at,request_key,request_body) VALUES(?,?,?,?,?,?,?,?,?,?)')
          .run(restaurant,item.id,u.id,'receive',quantity,balance,`Purchase #${id} · ${supplier} · ${invoice} · Rs. ${(rate/100).toFixed(2)}/${item.unit}`,new Date().toISOString(),`purchase:${id}:${item.id}`,'');
      }
      if(paid)pay(id,date,paid,input);
      return id;
    });},
    supplierPayment(u,input){return write(u,'supplier.payment',input,date=>{
      if(!Number.isSafeInteger(input.purchaseId))fail('Choose an invoice');
      const bill=db.prepare(bills+' AND p.id=?').get(u.restaurant_id,input.purchaseId);
      if(!bill)fail('Invoice not found',404);
      const value=amount(input.amount);
      if(date<bill.date)fail('Payment date is before purchase');
      if(value>bill.total-bill.paid)fail('Payment exceeds remaining balance. Refresh invoices.',409);
      return pay(bill.id,date,value,input);
    });},
    expense(u,input){return write(u,'expense.created',input,date=>Number(db.prepare(
      'INSERT INTO expenses(restaurant_id,date,category,amount,method,note) VALUES(?,?,?,?,?,?)')
      .run(u.restaurant_id,date,required(input.category,'category',60),amount(input.amount),method(input.method),required(input.note,'description',300)).lastInsertRowid));},
    finances(u){
      owner(u);
      const purchases=db.prepare(bills+' ORDER BY p.date DESC,p.id DESC').all(u.restaurant_id);
      const lines=db.prepare('SELECT l.* FROM purchase_lines l JOIN purchases p ON p.id=l.purchase_id WHERE p.restaurant_id=?').all(u.restaurant_id);
      const payments=db.prepare('SELECT t.* FROM supplier_payments t JOIN purchases p ON p.id=t.purchase_id WHERE p.restaurant_id=? ORDER BY t.date DESC,t.id DESC').all(u.restaurant_id);
      const expenses=db.prepare('SELECT * FROM expenses WHERE restaurant_id=? ORDER BY date DESC,id DESC').all(u.restaurant_id);
      return {purchases,lines,payments,expenses};
    }
  };
}
