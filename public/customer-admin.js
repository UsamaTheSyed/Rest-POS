import {api,html} from './api.js';
import {money} from './model.js';
export async function orderingView(context,reload,alertError){
 const [tables,requests,settings]=await Promise.all([api('/customer-tables'),api('/customer-requests'),api('/ordering-config')]);
 const pending=requests.filter(r=>r.status==='pending');
 return {markup:`<div class="ops-panel"><h2>Customer requests (${pending.length})</h2><p>Restaurant ID: ${settings.restaurantId} · WhatsApp: ${settings.whatsappConfigured?'Configured (test with your business number)':'Not configured'}</p><p>English / Roman Urdu assistant: ${settings.languageAssistant?.enabled?'Gemini configured (live test required)':'Off — standard commands available'}</p><p>Verify table and customer details before accepting. Accepted orders enter the kitchen unpaid. WhatsApp requests include the customer's phone number.</p><button id="refresh-requests">Refresh requests</button><div class="kitchen-grid">${pending.map(r=>`<article class="ticket"><div class="ticket-head"><strong>Request #${r.id} · ${html(r.source)}</strong></div><div class="ticket-body"><p>${html(r.body.type)} · ${html(r.body.customer)}</p><ul>${r.body.items.map(p=>`<li>${p.qty} × ${html(p.name)}</li>`).join('')}</ul><p>${html(r.body.note)}</p><strong>${money(r.body.total)}</strong><p><button data-request="${r.id}" data-action="accept">Accept and send to kitchen</button> <button data-request="${r.id}" data-action="reject">Reject</button></p></div></article>`).join('')||'<p>No requests waiting.</p>'}</div><h3>Recent decisions</h3>${requests.filter(r=>r.status!=='pending').slice(0,10).map(r=>`<p>#${r.id} · ${html(r.status)}${r.order_id?' · POS order #'+r.order_id:''}</p>`).join('')}</div><div class="ops-panel"><h2>Table QR menus</h2><p>${settings.publicBaseUrl?'QR address: '+html(settings.publicBaseUrl):'Set PUBLIC_BASE_URL in Render to generate working QR codes.'}</p><button id="print-tables" class="print-hide">Print table cards</button><p>Create one code per table. Print the QR image and table name together. The code opens this restaurant's customer menu without a staff login.</p>${context.user.role==='owner'?'<form id="add-table" class="ops-form"><label>Table name<input name="label" maxlength="60" required placeholder="Table 01"></label><button>Create table QR</button></form>':''}<div class="qr-grid">${tables.filter(t=>t.enabled).map(t=>`<article class="qr-card"><h3>${html(t.label)}</h3><img src="/api/customer-tables/${t.token}/qr" alt="QR code for ${html(t.label)}"><p>Scan to order · Pay after your meal</p><a href="/customer.html?table=${t.token}" target="_blank" rel="noopener">Open menu</a> · <a href="/api/customer-tables/${t.token}/qr" target="_blank" rel="noopener">Open QR for printing</a>${context.user.role==='owner'?`<p><button data-disable-table="${t.token}">Disable code</button></p>`:''}</article>`).join('')}</div><p>QR images require PUBLIC_BASE_URL to be set to your deployed restaurant address. Disabled codes stop accepting new requests.</p></div>`,bind(){
 document.querySelector('#print-tables').onclick=async event=>{
  const button=event.currentTarget;
  const images=[...document.querySelectorAll('.qr-card img')];
  if(!images.length){alertError(new Error('Create a table QR code before printing.'));return;}
  button.disabled=true;
  button.textContent='Preparing QR cards…';
  try{
   await Promise.all(images.map(image=>image.decode()));
   if(images.some(image=>!image.naturalWidth))throw new Error('QR image is unavailable.');
   window.print();
  }catch(error){alertError(new Error('QR images could not load. Check PUBLIC_BASE_URL and refresh the page before printing.'));}
  finally{button.disabled=false;button.textContent='Print table cards';}
 };
 document.querySelector('#refresh-requests').onclick=()=>reload().catch(alertError);
 document.querySelectorAll('[data-request]').forEach(b=>b.onclick=async()=>{b.disabled=true;try{await api('/customer-requests/'+b.dataset.request,'PATCH',{action:b.dataset.action});await reload();}catch(e){alertError(e);b.disabled=false;}});
 const form=document.querySelector('#add-table');if(form)form.onsubmit=async e=>{e.preventDefault();form.querySelector('button').disabled=true;try{await api('/customer-tables','POST',Object.fromEntries(new FormData(form)));await reload();}catch(e){alertError(e);form.querySelector('button').disabled=false;}};
 document.querySelectorAll('[data-disable-table]').forEach(b=>b.onclick=async()=>{if(!confirm('Disable this table code? Printed copies will stop working.'))return;try{await api('/customer-tables/'+b.dataset.disableTable,'DELETE');await reload();}catch(e){alertError(e);}});
 }};
}
