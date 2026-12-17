// Only link seeded menu items to seeded stock. An explicitly emptied recipe stays empty.
export function linkDemoRecipes(db,restaurantId){
  const stock=db.prepare(`SELECT s.id,s.name,s.unit FROM stock_items s JOIN stock_movements m
    ON m.item_id=s.id AND m.request_key='demo-opening:'||s.id AND m.kind='opening'
    WHERE s.restaurant_id=? AND s.active=1 AND s.name LIKE 'Demo · %'`).all(restaurantId);
  if(!stock.length)return;
  const portion=(name,unit)=>stock.find(s=>s.name==='Demo · '+name&&s.unit===unit)?.id;
  const chicken=portion('Chicken breast','kg'),beef=portion('Beef mince','kg'),bun=portion('Burger buns','piece'),
    cheese=portion('Cheddar cheese','kg'),potato=portion('Potatoes','kg'),oil=portion('Cooking oil','litre'),
    sauce=portion('House sauce','litre'),cola=portion('Cola cans','piece'),milk=portion('Milk','litre');
  const smash=[[beef,150],[bun,1000],[cheese,20],[sauce,20]];
  const crispy=[[chicken,150],[bun,1000],[sauce,20],[oil,10]];
  const fries=[[potato,150],[oil,15]];
  const recipes={
    'The Classic Smash':smash,'Double Trouble':[[beef,300],[bun,1000],[cheese,40],[sauce,25]],
    'Crispy Chicken':crispy,'Firehouse Burger':[[beef,150],[bun,1000],[sauce,25]],
    'Golden Chicken Bucket':[[chicken,900],[oil,60]],'Crispy Tenders':[[chicken,250],[oil,25],[sauce,30]],
    'Loaded Fries':[...fries,[cheese,40],[sauce,30]],'Classic Fries':fries,
    'Ice-cold Cola':[[cola,1000]],'Chocolate Shake':[[milk,300]],
    'Classic Combo':[...smash,...fries,[cola,1000]],
    'Two’s a Party':[[chicken,300],[bun,2000],[sauce,40],[oil,50],[potato,300],[cola,2000]],
    'Family Feast':[[beef,600],[bun,4000],[cheese,80],[sauce,80],[potato,300],[oil,30],[cola,4000]]
  };
  const insert=db.prepare('INSERT OR IGNORE INTO product_recipes VALUES(?,?)');
  for(const p of db.prepare('SELECT id,name,image FROM products WHERE restaurant_id=? AND deleted_at IS NULL').all(restaurantId)){
    const recipe=Object.hasOwn(recipes,p.name)&&recipes[p.name];
    if(p.image.startsWith('photo-')&&recipe&&recipe.every(([id])=>id))insert.run(p.id,JSON.stringify(recipe));
  }
}
