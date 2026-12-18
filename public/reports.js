import {api,html} from './api.js';

const options={daily:'Daily sales',weekly:'Weekly sales',monthly:'Monthly sales',sales:'Sales by date',account:'Account statement',inventory:'Inventory statement',movements:'Stock movements',suppliers:'Supplier statement',purchases:'Purchase register',expenses:'Operating expenses'};
const date=d=>d.toISOString().slice(0,10);
export function reportsView(){
  const today=date(new Date(Date.now()+18000000));
  return {markup:`<section class="ops-panel reports-panel">
    <h2>Report centre</h2><p class="subtitle">Choose a report and period. Dates follow Pakistan time. Amounts are in PKR.</p>
    <form class="report-filter" id="report-picker">
    <label>Report<select name="type">${Object.entries(options).map(([k,v])=>`<option value="${k}">${v}</option>`).join('')}</select></label>
    <label><span id="date-title">Date</span><input type="date" name="from" required value="${today}"></label>
    <label hidden>To<input type="date" name="to" required value="${today}"></label>
    <label hidden><span id="filter-title"></span><select name="filter"></select></label>
    <button>Preview</button></form><p id="report-error" role="alert"></p>
    <div id="statement"></div></section>`,async bind(){
      const form=document.querySelector('#report-picker'),{type,from,to,filter}=form.elements;
      const target=document.querySelector('#statement'),error=document.querySelector('#report-error');
      let version=0;
      async function configure(){
        const n=++version;
        target.innerHTML='';error.textContent='';
        const kind=type.value,single=['daily','weekly','monthly'].includes(kind);
        to.parentElement.hidden=single;to.disabled=single;
        form.querySelector('#date-title').textContent=({daily:'Date',weekly:'Date in week (Mon–Sun)',monthly:'Date in month'})[kind]||'From';
        const supplier=kind==='suppliers',inventory=['inventory','movements'].includes(kind);
        filter.parentElement.hidden=!(supplier||inventory);
        filter.innerHTML='<option value="">All</option>';
        form.querySelector('#filter-title').textContent=supplier?'Supplier':'Item';
        if(supplier||inventory){
          try{
            const data=await api(supplier?'/finance':'/inventory');
            if(version!==n)return;
            const values=supplier?new Map(data.purchases.map(p=>[p.supplier_id,p.supplier])):new Map(data.map(i=>[i.id,i.name]));
            for(const [id,name] of values)filter.add(new Option(name,id));
          }catch(e){error.textContent=e.message;}
        }
      }
      async function preview(){
        const n=++version;
        target.innerHTML='';error.textContent='';
        const query=new URLSearchParams({type:type.value,from:from.value,to:to.disabled?from.value:to.value,filter:filter.value});
        try{
          const r=await api('/statements?'+query);
          if(n!==version)return;
          target.innerHTML=`<div class="module-heading"><div><h2>${html(r.title)}</h2><p>${r.from} – ${r.to}</p></div>
          <a class="action-link" href="/api/statements.pdf?${html(query.toString())}" download>↓ Download PDF</a></div>
          <div class="ledger-metrics">${r.summary.map(([k,v])=>`<div><small>${html(k)}</small><strong>${html(v)}</strong></div>`).join('')}</div>
          <p class="subtitle">${html(r.note)}</p><div class="ledger-scroll"><table><thead><tr>${r.columns.map(c=>`<th>${html(c)}</th>`).join('')}</tr></thead>
          <tbody>${r.rows.map(row=>`<tr>${row.map(v=>`<td>${html(v)}</td>`).join('')}</tr>`).join('')||`<tr><td colspan="${r.columns.length}">No entries for this period.</td></tr>`}</tbody></table></div>`;
        }catch(e){if(version===n)error.textContent=e.message;}
      }
      form.onchange=async e=>{if(e.target===type)await configure();if(form.checkValidity())await preview();};
      form.onsubmit=e=>{e.preventDefault();preview();};
      await configure();await preview();
    }};
}
