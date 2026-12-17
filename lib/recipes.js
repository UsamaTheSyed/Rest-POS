// Quantities use the same integer thousandths as stock movements.
export function installRecipes(db,fail){
  db.exec(`CREATE TABLE IF NOT EXISTS product_recipes(
    product_id INTEGER PRIMARY KEY REFERENCES products(id), ingredients TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS order_stock(
    order_id INTEGER PRIMARY KEY REFERENCES orders(id), batches TEXT NOT NULL);`);
  const save=db.prepare('INSERT OR REPLACE INTO product_recipes VALUES(?,?)');
  const read=db.prepare('SELECT ingredients FROM product_recipes WHERE product_id=?');
  const stock=db.prepare('SELECT * FROM stock_items WHERE restaurant_id=? AND id=? AND active=1');
  function set(productId,restaurantId,recipe){
    if(recipe===undefined)return;
    if(!Array.isArray(recipe)||recipe.length>100)fail('Use up to 100 ingredients per recipe');
    const ids=new Set();
    const ingredients=recipe.map(row=>{
      if(!Number.isSafeInteger(row?.itemId)||!stock.get(restaurantId,row.itemId))fail('Choose an existing inventory item');
      if(ids.has(row.itemId))fail('Combine duplicate ingredients into one row');
      ids.add(row.itemId);
      const n=row.quantity;
      if(!Number.isFinite(n)||n<0.001||n>1000000||Math.abs(n*1000-Math.round(n*1000))>0.00001)fail('Enter a positive ingredient quantity with up to 3 decimals');
      return [row.itemId,Math.round(n*1000)];
    });
    save.run(productId,JSON.stringify(ingredients));
  }
  function list(user){
    if(user.role!=='owner')fail('Owner access required',403);
    const rows=db.prepare('SELECT product_id,ingredients FROM product_recipes JOIN products ON products.id=product_id WHERE restaurant_id=? AND deleted_at IS NULL').all(user.restaurant_id);
    return Object.fromEntries(rows.map(r=>[r.product_id,JSON.parse(r.ingredients).map(([itemId,n])=>({itemId,quantity:n/1000}))]));
  }
  // Called inside the same transaction as the order. Undo newest portions first,
  // using their original recipes even if the menu has since changed.
  function apply(user,id,items,oldItems=[],revision=0){
    const snapshot=db.prepare('SELECT batches FROM order_stock WHERE order_id=?').get(id);
    const batches=snapshot?JSON.parse(snapshot.batches):oldItems.map(p=>({product:p.id,qty:p.qty,ingredients:[]}));
    const changes=new Map(),deltas=new Map();
    for(const p of oldItems)changes.set(p.id,(changes.get(p.id)||0)-p.qty);
    for(const p of items)changes.set(p.id,(changes.get(p.id)||0)+p.qty);
    function accumulate(ingredients,count){
      for(const [item,n] of ingredients)deltas.set(item,(deltas.get(item)||0)+n*count);
    }
    for(const [product,change] of changes){
      if(change>0){
        const ingredients=JSON.parse(read.get(product)?.ingredients||'[]');
        batches.push({product,qty:change,ingredients});
        accumulate(ingredients,-change);
      }else if(change<0){
        let remaining=-change;
        for(let i=batches.length-1;i>=0&&remaining;i--){
          const batch=batches[i];
          if(batch.product!==product)continue;
          const count=Math.min(batch.qty,remaining);
          batch.qty-=count;
          remaining-=count;
          accumulate(batch.ingredients,count);
        }
      }
    }
    const time=new Date().toISOString();
    for(const [item,delta] of deltas){
      if(!delta)continue;
      const row=stock.get(user.restaurant_id,item);
      if(!row)fail('An ingredient is unavailable. Check the recipe.',409);
      const balance=row.quantity+delta;
      if(balance<0)fail(`Insufficient stock for ${row.name}. Need ${-delta/1000} ${row.unit}, available ${row.quantity/1000} ${row.unit}.`,409);
      if(balance>1000000000)fail('Stock balance exceeds supported limit',409);
      db.prepare('UPDATE stock_items SET quantity=? WHERE id=?').run(balance,item);
      db.prepare('INSERT INTO stock_movements(restaurant_id,item_id,user_id,kind,delta,balance,reason,created_at,request_key,request_body) VALUES(?,?,?,?,?,?,?,?,?,?)')
        .run(user.restaurant_id,item,user.id,delta<0?'use':'return',delta,balance,`Order #${id} · ${revision?'edit '+revision:'recipe'}`,time,`recipe:${id}:${revision}:${item}`,'');
    }
    db.prepare('INSERT OR REPLACE INTO order_stock VALUES(?,?)').run(id,JSON.stringify(batches.filter(b=>b.qty)));
  }
  return {set,list,apply};
}
