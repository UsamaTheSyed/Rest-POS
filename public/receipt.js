import {api,authenticate,html} from './api.js';
import {receiptMarkup,printReceipt} from './print-receipt.js';
const app=document.querySelector('#app');
try{
  const context=await authenticate(),id=Number(new URLSearchParams(location.search).get('id'));
  const order=await api('/orders/'+id);
  app.innerHTML=`<div class="receipt-wrap">${receiptMarkup(context.restaurant.name,order)}<div class="receipt-actions"><button id="print">${order.paymentStatus==='paid'?'Print receipt':'Print bill'}</button> <a href="/">Back to POS</a></div></div>`;
  document.querySelector('#print').onclick=()=>printReceipt(app);
}catch(e){app.innerHTML=`<div class="ops"><p class="ops-error">${html(e.message)}</p><a href="/">Back to POS</a></div>`;}
