import {api,html} from './api.js';

export function bindCounter(panel){
  panel.innerHTML=`<div class="module-heading"><h2>Counter printer</h2><strong id="counter-status">Checking…</strong></div>
    <p>Print one customer receipt when payment is recorded, including pay-later orders. Kitchen orders stay on screen.</p>
    <ol><li>Install the thermal printer on the Windows counter PC and select 80 mm receipt paper in Printing Preferences.</li>
    <li><a href="/api/counter-helper" download>Download Windows helper</a> and enable automatic printing below.</li>
    <li>Run AlyanaCounter.ps1 with PowerShell. Enter <b>${html(location.origin)}</b>, select your printer and paste the printer key. Keep the helper running.</li></ol>
    <div id="counter-key" hidden><label>Private printer key · shown once<input readonly type="password" autocomplete="off"></label>
    <button type="button" class="muted-button" id="copy-key">Copy key</button></div>
    <div id="counter-actions" class="menu-row-actions"></div><p role="status" id="counter-message"></p>
    <p>Pending receipts expire after 15 minutes. “Sent to Windows” confirms submission only. Check the printer before reprinting from Orders → Receipt.</p>
    <div id="counter-history"></div>`;
  const find=s=>panel.querySelector(s),message=find('#counter-message'),key=find('#counter-key'),actions=find('#counter-actions');
  let busy=false,version=0,lastState='';
  find('#copy-key').onclick=async()=>{
    const input=key.querySelector('input');
    try{await navigator.clipboard.writeText(input.value);message.textContent='Key copied. Paste it into the Windows helper.';}
    catch{input.type='text';input.select();message.textContent='Copy the selected key and paste it into the helper.';}
  };
  function show(data){
    find('#counter-status').textContent=!data.enabled?'Off':data.online?'Helper online · '+data.printer:'Waiting for Windows helper';
    if(!data.enabled||data.token){
      key.hidden=!data.token;
      key.querySelector('input').value=data.token||'';
      key.querySelector('input').type='password';
    }
    const state=String(data.enabled)+data.online;
    if(lastState!==state){
      lastState=state;
      actions.innerHTML=data.enabled?`<button data-action="test" ${data.online?'':'disabled'}>Print test receipt</button>
        <button class="muted-button" data-action="enable">Replace key</button><button class="danger-button" data-action="disable">Disable printing</button>`:
        '<button data-action="enable">Enable automatic printing</button>';
    }
    const labels={submitted:'Sent to Windows',printing:'Sending',failed:'Failed',queued:'Queued',expired:'Expired',cancelled:'Cancelled'};
    find('#counter-history').innerHTML=data.jobs.length?`<table><thead><tr><th>Time</th><th>Receipt</th><th>Status</th></tr></thead><tbody>${data.jobs.map(j=>{
      const status=j.state==='printing'&&Date.now()-j.updated>60000?'Unconfirmed · check printer':labels[j.state];
      return `<tr><td>${new Date(j.created).toLocaleString('en-PK',{timeZone:'Asia/Karachi'})}</td><td>${j.order_id?`<a href="/receipt.html?id=${j.order_id}" target="_blank" rel="noopener">Order #${j.order_id}</a>`:'Test'}</td><td>${status}</td></tr>`;
    }).join('')}</tbody></table>`:'';
  }
  async function refresh(){
    if(busy)return;
    const n=++version;
    try{const data=await api('/counter');if(n===version)show(data);}
    catch(e){if(n===version)find('#counter-status').textContent=e.message;}
  }
  actions.onclick=async event=>{
    const action=event.target.dataset.action;
    if(!action||busy)return;
    if(action!=='test'&&actions.querySelector('[data-action=disable]')&&!confirm('Disconnect the current printer and cancel queued receipts?'))return;
    busy=true;version++;
    try{
      const result=await api('/counter','POST',{action});show(result);
      message.textContent=action==='test'?'Test queued.':action==='enable'?'Copy the key before leaving Settings.':'Automatic printing is off.';
    }catch(e){message.textContent=e.message;}finally{busy=false;}
  };
  refresh();
  const timer=setInterval(refresh,5000);
  return ()=>{clearInterval(timer);version++;};
}
