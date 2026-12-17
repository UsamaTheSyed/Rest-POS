import {api,html} from './api.js';

const money=paisa=>'Rs. '+(paisa/100).toLocaleString('en-PK',{minimumFractionDigits:2,maximumFractionDigits:2});
const sum=(rows,key)=>rows.reduce((n,row)=>n+row[key],0);
const today=()=>new Date(Date.now()+18000000).toISOString().slice(0,10);
const dateInput=()=>`<label>Date<input name="date" type="date" value="${today()}" max="${today()}" required></label>`;
const method=`<label>Payment method<select name="method">${['Cash','Bank transfer','Card','Easypaisa','JazzCash','Other'].map(m=>`<option>${m}</option>`).join('')}</select></label>`;
const reference='<label>Payment reference (optional)<input name="note" maxlength="300" placeholder="Transfer ID or receipt"></label>';
const field='type="number" required step="0.01" max="10000000"';
const metric=(name,value)=>`<div><small>${name}</small><strong>${money(value)}</strong></div>`;
const table=(labels,rows)=>`<div class="ledger-scroll"><table><thead><tr>${labels.map(c=>`<th>${c}</th>`).join('')}</tr></thead><tbody>${rows.join('')||`<tr><td colspan="${labels.length}" class="module-empty">No entries yet.</td></tr>`}</tbody></table></div>`;
const entry=(body,action)=>`<form class="ops-panel ops-form ledger-form">${body}<p role="alert" class="ledger-error"></p><button type="submit">${action}</button></form>`;
let expenseMonth='',supplierFilter='',saved='';
export async function financeView(section,reload){
  const {purchases,lines,payments,expenses}=await api('/finance');
  const stock=section==='purchases'?await api('/inventory'):[];
  const invoices=new Map(purchases.map(p=>[p.id,p]));
  const suppliers=new Map();
  for(const p of purchases){
    const s=suppliers.get(p.supplier_id)||{name:p.supplier,total:0,paid:0};
    s.total+=p.total;s.paid+=p.paid;
    suppliers.set(p.supplier_id,s);
  }
  const names=[...new Set([...Array.from(suppliers.values(),s=>s.name),...stock.map(s=>s.supplier).filter(Boolean)])];
  const heading=`<div class="ledger-metrics">${metric('Total purchases',sum(purchases,'total'))}${metric('Paid to suppliers',sum(purchases,'paid'))}${metric('Outstanding',sum(purchases,'total')-sum(purchases,'paid'))}</div>`;
  let content='';
  if(section==='purchases'){
      const history=lines.sort((a,b)=>invoices.get(b.purchase_id).date.localeCompare(invoices.get(a.purchase_id).date)||b.purchase_id-a.purchase_id).map(l=>{
        const p=invoices.get(l.purchase_id);
        return `<tr><td>${p.date}</td><td>${html(p.supplier)} · ${html(p.invoice)}</td><td>${html(l.name)}</td><td>${l.quantity/1000} ${html(l.unit)}</td><td>${money(l.rate)}</td><td>${money(l.amount)}</td></tr>`;
      });
    content=heading+(stock.length?entry(`<h2>New purchase</h2>
      <p>Saving this invoice adds the items to inventory. Enter prices per stock unit in PKR.</p>
      <div class="ledger-fields"><label>Supplier<input name="supplier" list="supplier-names" placeholder="Choose or type supplier" maxlength="150" required></label>
      <datalist id="supplier-names">${names.map(n=>`<option value="${html(n)}"></option>`).join('')}</datalist>
      <label>Invoice / reference<input name="invoice" maxlength="80" required placeholder="INV-001"></label>${dateInput()}</div>
      <div id="purchase-lines"></div><button class="muted-button" type="button" id="add-line">+ Add item</button>
      <div class="ledger-fields"><label>Paid now (PKR)<input name="paid" ${field} min="0" value="0"></label>${method}${reference}</div>
      <div class="ledger-total" aria-live="polite"></div>`,'Save purchase'):
      '<p class="ops-panel">First <a href="/operations.html?section=inventory">add items in Inventory</a> with zero opening quantity for new purchases.</p>')+
      `<section class="ops-panel"><h2>Purchase history</h2><label class="ledger-search">Search by item, supplier or invoice<input type="search" id="purchase-search"></label>
      ${table(['Date','Supplier / invoice','Item','Quantity','Unit price','Line total'],history)}<p id="purchase-empty" hidden>No matching purchases.</p></section>`;
  }
  if(section==='suppliers'){
    content=heading+`<section class="ops-panel"><h2>Supplier balances</h2>
      ${table(['Supplier','Purchased','Paid','Remaining',''],[...suppliers].map(([id,s])=>`<tr><td>${html(s.name)}</td><td>${money(s.total)}</td><td>${money(s.paid)}</td><td><b>${money(s.total-s.paid)}</b></td><td><button data-vendor="${id}" class="muted-button">View invoices</button></td></tr>`))}
      </section><section class="ops-panel" id="supplier-detail"><h2>Invoices</h2>
      <label class="ledger-search">Supplier<select id="vendor"><option value="">All suppliers</option>${[...suppliers].map(([id,s])=>`<option value="${id}">${html(s.name)}</option>`).join('')}</select></label><div id="bills"></div></section>
      ${entry(`<h2>Record supplier payment</h2><p>Record a payment already made. This does not transfer money.</p><label>Outstanding invoice<select name="purchaseId" required></select></label>
      <div class="ledger-fields"><label>Amount (PKR)<input name="amount" ${field} min="0.01"></label>${dateInput()}${method}</div>${reference}`,'Record payment')}
      <section class="ops-panel"><h2>Payment history</h2><div id="payments"></div></section>`;
  }
  if(section==='expenses'){
    content=`<div class="ledger-heading"><label>Expense month <input type="month" id="expense-month" value="${expenseMonth||today().slice(0,7)}"></label><button id="all-months" class="muted-button">All dates</button></div>
      <div id="expense-summary" class="ledger-metrics"></div>
      ${entry(`<h2>Record expense</h2><p>Enter paid operating expenses here. Record inventory purchases and supplier payments separately.</p>
      <div class="ledger-fields"><label>Category<input name="category" list="expense-types" placeholder="Choose or type category" required maxlength="60"></label>
      <datalist id="expense-types">${[...new Set(['Salary','Rent','Electricity','Gas','Water','Internet','Maintenance','Delivery','Other',...expenses.map(e=>e.category)])].map(c=>`<option value="${html(c)}"></option>`).join('')}</datalist>
      <label>Amount (PKR)<input name="amount" ${field} min="0.01"></label>${dateInput()}${method}
      <label>Description / paid to<input name="note" maxlength="300" placeholder="e.g. Ahmed · November salary" required></label></div>`,'Save expense')}
      <section class="ops-panel"><h2>Expenses by category</h2><div id="breakdown"></div></section>
      <section class="ops-panel"><h2>Expense history</h2><div id="expenses"></div></section>`;
  }
  const message=saved;saved='';
  return {markup:`<div class="ledger"><p id="module-message" role="status">${html(message)}</p>${content}</div>`,bind(){
    const root=document.querySelector('.ledger'),find=selector=>root.querySelector(selector);
    const form=find('form');
    let extra=()=>({});
    if(section==='purchases'){
      find('#purchase-search').oninput=e=>{
        let count=0;
        for(const tr of root.querySelectorAll('tbody tr')){
          tr.hidden=!tr.textContent.toLowerCase().includes(e.target.value.toLowerCase().trim());
          if(!tr.hidden)count++;
        }
        find('#purchase-empty').hidden=count>0;
      };
      if(!form)return;
      const box=find('#purchase-lines');
      const read=()=>[...box.children].map(row=>({itemId:Number(row.querySelector('select').value),quantity:row.querySelector('.qty').valueAsNumber,rate:row.querySelector('.rate').valueAsNumber}));
      extra=()=>({lines:read()});
      function calculate(){
        let total=0;
        read().forEach((l,i)=>{
          const amount=Math.round(Math.round(l.quantity*1000)*Math.round(l.rate*100)/1000)||0;
          box.children[i].querySelector('output').textContent=money(amount);
          total+=amount;
        });
        const paid=Math.round(form.elements.paid.valueAsNumber*100)||0;
        form.elements.paid.max=String(total/100);
        find('.ledger-total').textContent=`Invoice total ${money(total)} · Remaining ${money(total-paid)}`;
      }
      function add(){
        const row=document.createElement('div');
        row.className='purchase-row';
        row.innerHTML=`<label>Stock item<select required><option value="">Choose item</option>${stock.map(i=>`<option value="${i.id}">${html(i.name)} (${html(i.unit)})</option>`).join('')}</select></label><label>Quantity<input class="qty" type="number" min="0.001" max="1000000" step="0.001" value="1" required></label><label>Unit price<input class="rate" ${field} min="0.01"></label><output></output><button type="button" class="danger-button">Remove</button>`;
        row.querySelector('button').onclick=()=>{row.remove();if(!box.children.length)add();calculate();};
        box.append(row);calculate();
      }
      find('#add-line').onclick=add;form.oninput=calculate;add();
    }
    if(section==='suppliers'){
      const vendor=find('#vendor'),select=form.elements.purchaseId;
      vendor.value=suppliers.has(Number(supplierFilter))?supplierFilter:'';
      function limit(){
        const bill=invoices.get(Number(select.value));
        if(!bill)return;
        form.elements.amount.max=String((bill.total-bill.paid)/100);
        form.elements.amount.placeholder=form.elements.amount.max;
        form.elements.date.min=bill.date;
      }
      function render(){
        supplierFilter=vendor.value;
        const matches=p=>!vendor.value||p.supplier_id===Number(vendor.value);
        const bills=purchases.filter(matches);
        find('#bills').innerHTML=table(['Date','Supplier','Invoice','Total','Paid','Remaining',''],bills.map(p=>`<tr><td>${p.date}</td><td>${html(p.supplier)}</td><td>${html(p.invoice)}</td><td>${money(p.total)}</td><td>${money(p.paid)}</td><td>${money(p.total-p.paid)}</td><td>${p.paid<p.total?`<button data-bill="${p.id}">Record payment</button>`:'Paid'}</td></tr>`));
        select.innerHTML=bills.filter(p=>p.total>p.paid).map(p=>`<option value="${p.id}">${html(p.supplier)} · ${html(p.invoice)} · ${money(p.total-p.paid)} due</option>`).join('');
        form.hidden=!select.options.length;
        form.elements.amount.value='';limit();
        find('#payments').innerHTML=table(['Date','Supplier','Invoice','Paid','Method','Reference'],payments.filter(t=>matches(invoices.get(t.purchase_id))).map(t=>{
          const p=invoices.get(t.purchase_id);
          return `<tr><td>${t.date}</td><td>${html(p.supplier)}</td><td>${html(p.invoice)}</td><td>${money(t.amount)}</td><td>${html(t.method)}</td><td>${html(t.note)}</td></tr>`;
        }));
        root.querySelectorAll('[data-bill]').forEach(b=>b.onclick=()=>{
          select.value=b.dataset.bill;limit();form.elements.amount.value='';form.elements.amount.focus();
        });
      }
      select.onchange=limit;vendor.onchange=render;render();
      root.querySelectorAll('[data-vendor]').forEach(b=>b.onclick=()=>{
        vendor.value=b.dataset.vendor;render();find('#supplier-detail').scrollIntoView();
      });
    }
    if(section==='expenses'){
      const month=find('#expense-month');
      function render(){
        expenseMonth=month.value;
        const rows=expenses.filter(e=>e.date.startsWith(month.value));
        const grouped=new Map();
        for(const e of rows)grouped.set(e.category,(grouped.get(e.category)||0)+e.amount);
        const paid=sum(payments.filter(t=>t.date.startsWith(month.value)),'amount'),cost=sum(rows,'amount');
        find('#expense-summary').innerHTML=metric('Operating expenses',cost)+metric('Supplier payments',paid)+metric('Total paid out',cost+paid);
        find('#breakdown').innerHTML=table(['Category','Amount'],[...grouped].sort((a,b)=>b[1]-a[1]).map(([category,n])=>`<tr><td>${html(category)}</td><td>${money(n)}</td></tr>`));
        find('#expenses').innerHTML=table(['Date','Category','Description / paid to','Method','Amount'],rows.map(e=>`<tr><td>${e.date}</td><td>${html(e.category)}</td><td>${html(e.note)}</td><td>${html(e.method)}</td><td>${money(e.amount)}</td></tr>`));
      }
      month.onchange=render;find('#all-months').onclick=()=>{month.value='';render();};render();
    }
    const key=crypto.randomUUID();
    let busy=false;
    form.onsubmit=async e=>{
      e.preventDefault();
      if(busy)return;
      const data={...Object.fromEntries(new FormData(form)),...extra(),requestKey:key};
      for(const k of ['amount','purchaseId','paid'])if(k in data)data[k]=Number(data[k]);
      const button=form.querySelector('[type=submit]');
      busy=true;button.disabled=true;
      const error=find('.ledger-error');error.textContent='';
      try{
        await api(section==='suppliers'?'/supplier-payments':'/'+section,'POST',data);
      }catch(err){
        error.textContent=err.message;
        busy=false;button.disabled=false;return;
      }
      if(section==='expenses')expenseMonth=data.date.slice(0,7);
      saved={purchases:'Purchase saved and stock received.',suppliers:'Payment recorded.',expenses:'Expense saved.'}[section];
      try{await reload();}catch{error.textContent='Saved. Refresh the page to see the latest entries.';}
    };
  }};
}
