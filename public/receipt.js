import {api,authenticate,html} from './api.js';
import {receiptRows} from './receipt-layout.js';
const app=document.querySelector('#app');
try{
  const context=await authenticate(),id=Number(new URLSearchParams(location.search).get('id'));
  const order=await api('/orders/'+id);
  const rows=receiptRows(context.restaurant.name,order);
  app.innerHTML=`<div class="receipt-wrap"><article class="receipt">
    <img class="receipt-logo" src="/alyana-receipt.png" alt="ALYANA AI">
    ${rows.map(row=>`<div class="slip-row slip-${row.kind}"><span>${html(row.left)}</span>${row.middle?`<span>${html(row.middle)}</span>`:''}${row.right?`<span>${html(row.right)}</span>`:''}</div>`).join('')}
    </article><div class="receipt-actions"><button id="print">${order.paymentStatus==='paid'?'Print receipt':'Print bill'}</button> <a href="/">Back to POS</a></div></div>`;
  document.querySelector('#print').onclick=async()=>{
    const logo=app.querySelector('.receipt-logo');
    try{if(logo.tagName==='IMG')await logo.decode();}catch{logo.replaceWith(Object.assign(document.createElement('strong'),{textContent:'ALYANA AI',className:'receipt-logo'}));}
    window.print();
  };
}catch(e){app.innerHTML=`<div class="ops"><p class="ops-error">${html(e.message)}</p><a href="/">Back to POS</a></div>`;}
