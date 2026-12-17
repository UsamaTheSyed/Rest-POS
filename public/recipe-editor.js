import {html} from './api.js';

export function recipeEditor(form,stock){
  const root=form.querySelector('#recipe-editor');
  root.innerHTML=`<h3>Recipe per serving</h3>
    <p>Orders deduct these quantities automatically. Use 0.15 kg for 150 g. Leave empty to skip stock tracking.</p>
    <div class="ingredients"></div>
    ${stock.length?'<button type="button" class="muted-button">+ Add ingredient</button>':'<a href="/operations.html?section=inventory">Add stock items in Inventory first ↗</a>'}`;
  const list=root.querySelector('.ingredients');
  function add(entry={}){
    const row=document.createElement('div');
    row.className='recipe-line';
    row.innerHTML=`<label>Ingredient<select required><option value="">Choose item</option>${stock.map(s=>`<option value="${s.id}">${html(s.name)} (${html(s.unit)})</option>`).join('')}</select></label>
      <label>Quantity <input type="number" required min="0.001" max="1000000" step="0.001" placeholder="0.15"></label>
      <button type="button" class="danger-button">Remove</button>`;
    const select=row.querySelector('select');
    select.value=entry.itemId??'';
    row.querySelector('input').value=entry.quantity??'';
    row.querySelector('button').onclick=()=>row.remove();
    list.append(row);
  }
  const button=root.querySelector('button');
  if(button)button.onclick=()=>add();
  return {
    load(entries){list.replaceChildren();entries.forEach(add);},
    value(){return [...list.children].map(row=>({itemId:Number(row.querySelector('select').value),quantity:row.querySelector('input').valueAsNumber}));}
  };
}
