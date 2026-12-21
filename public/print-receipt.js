import {html} from './api.js';
import {receiptRows} from './receipt-layout.js';

export function receiptMarkup(name,order){
  const rows=receiptRows(name,order);
  return `<article class="receipt">
    <img class="receipt-logo" src="/alyana-receipt.png" alt="ALYANA AI">
    ${rows.map(row=>`<div class="slip-row slip-${row.kind}"><span>${html(row.left)}</span>${row.middle?`<span>${html(row.middle)}</span>`:''}${row.right?`<span>${html(row.right)}</span>`:''}</div>`).join('')}
    </article>`;
}

export async function printReceipt(root){
    const logo=root.querySelector('.receipt-logo');
    try{if(logo.tagName==='IMG')await logo.decode();}catch{logo.replaceWith(Object.assign(document.createElement('strong'),{textContent:'ALYANA AI',className:'receipt-logo'}));}
    window.print();
}

export async function printCheckout(name,order){
  if(order.receiptPrinter!=='browser'||order.paymentStatus!=='paid'||order.backdated)return;
  const root=document.createElement('div');
  root.className='receipt-page checkout-receipt';
  root.innerHTML=receiptMarkup(name,order);
  document.body.append(root);
  try{
    await printReceipt(root);
  }finally{
    root.remove();
  }
}
