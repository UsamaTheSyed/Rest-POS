import {statement} from './lib/statements.js';
import {reportPdf} from './lib/report-pdf.js';
import {storefront} from './lib/storefront.js';
import {languageConfig} from './lib/whatsapp-language.js';
import {customerMessaging} from './lib/customer-messaging.js';
import QRCode from 'qrcode';
import {customerOrdering} from './lib/customer-ordering.js';
import {whatsappBot,validSignature} from './lib/whatsapp.js';
import http from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openStore, fail } from './lib/store.js';
import { bootstrapDemo } from './lib/bootstrap.js';
import { seedDemoData,installDemoSchema } from './lib/demo-data.js';
import {durableDatabase} from './lib/persistence.js';
import {DatabaseSync} from 'node:sqlite';

const root=path.join(path.dirname(fileURLToPath(import.meta.url)),'public');
export function createApp(store,config=process.env,sendFetch=fetch) {
  const ordering=customerOrdering(store),bot=whatsappBot(store,ordering,config,sendFetch),messaging=customerMessaging(store,config,sendFetch);
  const website=storefront(store,ordering);
  // Select one print path using the job created in the payment transaction.
  function checkoutResult(order){
    if(!order || order.paymentStatus!=='paid' || order.backdated)return order;
    const job=store.db.prepare('SELECT id FROM counter_jobs WHERE order_id=?').get(order.id);
    return {...order,receiptPrinter:job?'counter':'browser'};
  }
  let webhookQueue=Promise.resolve();
  const publicAttempts=new Map();
  const attempts=new Map();
  const server=http.createServer(async(req,res)=>{
    const json=(status,value)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify(value));};
    res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('X-Frame-Options','DENY');res.setHeader('Referrer-Policy','same-origin');
    res.setHeader('Content-Security-Policy',"default-src 'self'; img-src 'self' blob: https://images.unsplash.com; style-src 'self' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
    try{
      const url=new URL(req.url,'http://localhost'), route=url.pathname;
      if(route==='/webhooks/whatsapp'){
        if(!bot.configured())fail('WhatsApp is not configured',503);
        if(req.method==='GET'){
          if(url.searchParams.get('hub.mode')!=='subscribe'||url.searchParams.get('hub.verify_token')!==config.WHATSAPP_VERIFY_TOKEN)fail('Verification failed',403);
          res.writeHead(200,{'Content-Type':'text/plain'});return res.end(url.searchParams.get('hub.challenge')||'');
        }
        if(req.method!=='POST')fail('Method not allowed',405);
        const chunks=[];let size=0;for await(const chunk of req){size+=chunk.length;if(size>262144)fail('Request too large',413);chunks.push(chunk);}const raw=Buffer.concat(chunks);
        if(!validSignature(raw,req.headers['x-hub-signature-256'],config.WHATSAPP_APP_SECRET))fail('Invalid signature',403);
        let payload;try{payload=JSON.parse(raw);}catch{fail('Invalid JSON');}
        if(!payload||payload.object!=='whatsapp_business_account')fail('Invalid webhook');
        const job=webhookQueue.then(()=>bot.receive(payload));webhookQueue=job.catch(()=>{});await job;return json(200,{ok:true});
      }
      if(route.startsWith('/api/')){
        const write=!['GET','HEAD'].includes(req.method);
        if(write){
          if(req.headers['sec-fetch-site']==='cross-site')fail('Cross-site requests are not permitted',403);
          if(req.headers.origin && new URL(req.headers.origin).host!==req.headers.host)fail('Origin mismatch',403);
          if(!(req.headers['content-type']||'').startsWith('application/json'))fail('JSON content type required',415);
        }
        const token=req.headers.cookie?.split(';').map(x=>x.trim()).find(x=>x.startsWith('ember_session='))?.slice(14)||'';
        const menuUpload=(route==='/api/menu'&&req.method==='POST')||(/^\/api\/menu\/\d+$/.test(route)&&req.method==='PATCH');
        if(menuUpload){const uploader=store.session(token);if(!uploader)fail('Please sign in',401);if(uploader.role!=='owner')fail('Owner access required',403);}
        let input={};
        if(write){const limit=menuUpload?3*1024*1024:65536;let size=0;const chunks=[];for await(const chunk of req){size+=chunk.length;if(size>limit)fail('Request too large',413);chunks.push(chunk);}try{input=JSON.parse(Buffer.concat(chunks).toString('utf8')||'{}');}catch{fail('Invalid JSON');}if(!input||Array.isArray(input)||typeof input!=='object')fail('Invalid request');}
        const cookie=t=>res.setHeader('Set-Cookie',`ember_session=${t}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${t?43200:0}${process.env.COOKIE_SECURE==='1'?'; Secure':''}`);
        if(route==='/api/setup'&&req.method==='GET')return json(200,{required:store.needsSetup()});
        if(route==='/api/setup'&&req.method==='POST'){
          if(!['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress))fail('Initial setup must be performed on the server computer',403);
          store.setup(input);const session=store.login(input);cookie(session.token);return json(201,{user:session.user});
        }
        if(route==='/api/login'&&req.method==='POST'){
          const key=req.socket.remoteAddress,now=Date.now();
          for(const [k,v] of attempts)if(v.until<now)attempts.delete(k);
          const attempt=attempts.get(key)||{count:0,until:now+15*60*1000};
          if(attempt.count>=10)fail('Too many attempts. Try again in 15 minutes.',429);
          attempt.count++;attempts.set(key,attempt);
          const session=store.login(input);attempts.delete(key);cookie(session.token);return json(200,{user:session.user});
        }
        const trackingRoute=route.match(/^\/api\/tracking\/(order|request)\/([a-f0-9]{48})$/);
        if(trackingRoute&&req.method==='GET')return json(200,trackingRoute[1]==='order'?messaging.tracking(trackingRoute[2]):ordering.tracking(trackingRoute[2]));
        const customerRoute=route.match(/^\/api\/customer\/([a-f0-9]{48})(?:\/(orders|images\/([a-f0-9-]{36})))?$/);
        if(customerRoute){
          const tableToken=customerRoute[1];
          if(req.method==='GET'&&!customerRoute[2])return json(200,ordering.menu(tableToken));
          if(req.method==='GET'&&customerRoute[3]){const image=ordering.image(tableToken,customerRoute[3]);res.writeHead(200,{'Content-Type':image.content_type,'Cache-Control':'no-store'});return res.end(Buffer.from(image.bytes));}
          if(req.method==='POST'&&customerRoute[2]==='orders'){
            const now=Date.now();for(const [k,v] of publicAttempts)if(v.until<now)publicAttempts.delete(k);
            const key=tableToken,attempt=publicAttempts.get(key)||{count:0,until:now+60000};if(attempt.count>=10)fail('Too many requests. Please wait a minute.',429);attempt.count++;publicAttempts.set(key,attempt);
            return json(201,ordering.place(tableToken,input));
          }
          fail('Not found',404);
        }
        const siteRoute=route.match(/^\/api\/storefront\/([a-z0-9-]{1,60})(?:\/(orders|images\/([a-f0-9-]{36})))?$/);
        if(siteRoute){
          const slug=siteRoute[1];
          if(req.method==='GET'&&!siteRoute[2])return json(200,website.catalog(slug));
          if(req.method==='GET'&&siteRoute[3]){const image=website.image(slug,siteRoute[3]);res.writeHead(200,{'Content-Type':image.content_type,'Cache-Control':'no-store'});return res.end(Buffer.from(image.bytes));}
          if(req.method==='POST'&&siteRoute[2]==='orders'){
            const now=Date.now();for(const [k,v] of publicAttempts)if(v.until<now)publicAttempts.delete(k);
            const key='website:'+slug,attempt=publicAttempts.get(key)||{count:0,until:now+60000};if(attempt.count>=30)fail('Too many requests. Please wait a minute.',429);attempt.count++;publicAttempts.set(key,attempt);
            return json(201,website.place(slug,input));
          }
          fail('Not found',404);
        }
        if(route==='/api/counter-agent'&&req.method==='POST'){
          const bearer=/^Bearer ([a-f0-9]{64})$/.exec(req.headers.authorization||'');
          return json(200,store.counter.agent(bearer?.[1]||'',input));
        }
        const user=store.session(token);if(!user)fail('Please sign in',401);
        if(route==='/api/counter'&&req.method==='GET')return json(200,store.counter.status(user));
        if(route==='/api/counter'&&req.method==='POST')return json(200,store.counter.configure(user,input.action));
        if(route==='/api/counter-helper'&&req.method==='GET'){
          if(user.role!=='owner')fail('Owner access required',403);
          const template=await readFile(new URL('./AlyanaCounter.ps1',import.meta.url),'utf8');
          const logo=await readFile(path.join(root,'alyana-receipt.png'));
          const script=template.replace('__RECEIPT_PNG__',logo.toString('base64'));
          res.writeHead(200,{'Content-Type':'application/octet-stream','Content-Disposition':'attachment; filename="AlyanaCounter.ps1"','Cache-Control':'no-store'});
          return res.end(script);
        }
        if(route==='/api/website-settings'&&req.method==='GET')return json(200,website.settings(user));
        if(route==='/api/website-settings'&&req.method==='PUT')return json(200,website.save(user,input));
        const imageRoute=route.match(/^\/api\/menu-images\/([a-f0-9-]{36})$/);
        if(imageRoute&&['GET','HEAD'].includes(req.method)){
          const image=store.menuImage(user,imageRoute[1]);
          res.writeHead(200,{'Content-Type':image.content_type,'Content-Length':image.bytes.length,'Cache-Control':'private, no-store'});
          res.end(req.method==='HEAD'?undefined:Buffer.from(image.bytes));return;
        }
        if(route==='/api/notifications'&&req.method==='GET')return json(200,ordering.notifications(user));
        if(route==='/api/conversations'&&req.method==='GET')return json(200,messaging.inbox(user));
        const retryMessage=route.match(/^\/api\/messages\/(\d+)\/retry$/);if(retryMessage&&req.method==='POST')return json(200,messaging.retry(user,Number(retryMessage[1])));
        const conversation=route.match(/^\/api\/conversations\/(\d+)(?:\/(reply|resume))?$/);
        if(conversation&&req.method==='GET'&&!conversation[2])return json(200,messaging.conversation(user,Number(conversation[1])));
        if(conversation&&req.method==='POST'&&conversation[2]==='reply')return json(200,messaging.reply(user,Number(conversation[1]),input));
        if(conversation&&req.method==='POST'&&conversation[2]==='resume')return json(200,messaging.resume(user,Number(conversation[1])));
        if(route==='/api/ordering-config'&&req.method==='GET'){ordering.tables(user);return json(200,{languageAssistant:languageConfig(config),restaurantId:user.restaurant_id,publicBaseUrl:config.PUBLIC_BASE_URL||'',whatsappConfigured:bot.configured()&&Number(config.WHATSAPP_RESTAURANT_ID)===user.restaurant_id});}
        if(route==='/api/customer-tables'&&req.method==='GET')return json(200,ordering.tables(user));
        if(route==='/api/customer-tables'&&req.method==='POST')return json(201,ordering.addTable(user,input));
        const tableRoute=route.match(/^\/api\/customer-tables\/([a-f0-9]{48})(?:\/(qr))?$/);
        if(tableRoute&&req.method==='DELETE')return json(200,ordering.disableTable(user,tableRoute[1]));
        if(tableRoute&&tableRoute[2]&&req.method==='GET'){
          const table=ordering.tables(user).find(t=>t.token===tableRoute[1]&&t.enabled);if(!table)fail('Table not found',404);
          if(!config.PUBLIC_BASE_URL)fail('Set PUBLIC_BASE_URL to your restaurant HTTPS address before printing QR codes.');
          const base=new URL(config.PUBLIC_BASE_URL);if(!['http:','https:'].includes(base.protocol))fail('Invalid public URL');
          const svg=await QRCode.toString(new URL('/customer.html?table='+table.token,base).href,{type:'svg',margin:4,width:360,errorCorrectionLevel:'M'});
          res.writeHead(200,{'Content-Type':'image/svg+xml','Cache-Control':'no-store'});return res.end(svg);
        }
        if(route==='/api/customer-requests'&&req.method==='GET')return json(200,ordering.requests(user));
        const requestRoute=route.match(/^\/api\/customer-requests\/(\d+)$/);
        if(requestRoute&&req.method==='PATCH')return json(200,ordering.decide(user,Number(requestRoute[1]),input.action));
        if(route==='/api/logout'&&req.method==='POST'){store.logout(token);cookie('');return json(200,{ok:true});}
        if(route==='/api/me'&&req.method==='GET')return json(200,{user,restaurant:store.restaurant(user)});
        if(route==='/api/menu'&&req.method==='GET')return json(200,store.menu(user));
        if(route==='/api/menu'&&req.method==='POST')return json(201,store.addProduct(user,input));
        if(route==='/api/orders'&&req.method==='GET')return json(200,store.orders(user));
        if(route==='/api/orders'&&req.method==='POST')return json(201,checkoutResult(store.createOrder(user,input)));
        if(route==='/api/order-request'&&req.method==='GET')return json(200,{order:checkoutResult(store.orderByKey(user,url.searchParams.get('key')||''))});
        const order=route.match(/^\/api\/orders\/(\d+)$/);
        if(order&&req.method==='GET')return json(200,store.getOrder(user,Number(order[1])));
        if(order&&req.method==='PATCH')return json(200,store.editOrder(user,Number(order[1]),input));
        const payment=route.match(/^\/api\/orders\/(\d+)\/payment$/);
        if(payment&&req.method==='POST')return json(200,store.collectPayment(user,Number(payment[1]),input));
        const status=route.match(/^\/api\/orders\/(\d+)\/status$/);
        if(status&&req.method==='PATCH')return json(200,store.status(user,Number(status[1]),input.status,input.expectedRevision));
        const product=route.match(/^\/api\/menu\/(\d+)$/);
        if(product&&req.method==='PATCH')return json(200,store.updateProduct(user,Number(product[1]),input));
        if(product&&req.method==='DELETE')return json(200,store.deleteProduct(user,Number(product[1])));
        if(route==='/api/finance'&&req.method==='GET')return json(200,store.finances(user));
        if(route==='/api/purchases'&&req.method==='POST')return json(201,store.purchase(user,input));
        if(route==='/api/supplier-payments'&&req.method==='POST')return json(201,store.supplierPayment(user,input));
        if(route==='/api/expenses'&&req.method==='POST')return json(201,store.expense(user,input));
        if(route==='/api/recipes'&&req.method==='GET')return json(200,store.recipes(user));
        if(route==='/api/inventory'&&req.method==='GET')return json(200,store.inventory(user));
        if(route==='/api/inventory'&&req.method==='POST')return json(201,store.addStock(user,input));
        const stock=route.match(/^\/api\/inventory\/(\d+)$/);
        if(stock&&req.method==='PATCH')return json(200,store.updateStock(user,Number(stock[1]),input));
        const movement=route.match(/^\/api\/inventory\/(\d+)\/movements$/);
        if(movement&&req.method==='GET')return json(200,store.stockHistory(user,Number(movement[1])));
        if(movement&&req.method==='POST')return json(201,store.adjustStock(user,Number(movement[1]),input));
        if(route==='/api/employees'&&req.method==='GET')return json(200,store.employees(user));
        if(route==='/api/employees'&&req.method==='POST')return json(201,store.addEmployee(user,input));
        const employee=route.match(/^\/api\/employees\/(\d+)$/);
        if(employee&&req.method==='PATCH')return json(200,store.updateEmployee(user,Number(employee[1]),input));
        const clock=route.match(/^\/api\/employees\/(\d+)\/(clock-in|clock-out)$/);
        if(clock&&req.method==='POST')return json(200,clock[2]==='clock-in'?store.clockIn(user,Number(clock[1])):store.clockOut(user,Number(clock[1]),input));
        if(route==='/api/attendance'&&req.method==='GET')return json(200,store.attendance(user,{from:url.searchParams.get('from')||undefined,to:url.searchParams.get('to')||undefined}));
        if(route==='/api/staff'&&req.method==='GET')return json(200,store.users(user));
        if(route==='/api/staff'&&req.method==='POST')return json(201,store.addUser(user,input));
        if(route==='/api/demo-data'&&req.method==='POST')return json(200,seedDemoData(store,user));
        if(route==='/api/settings'&&req.method==='PATCH')return json(200,store.settings(user,input));
        if((route==='/api/statements'||route==='/api/statements.pdf')&&req.method==='GET'){
          const report=statement(store,user,Object.fromEntries(url.searchParams));
          if(route==='/api/statements')return json(200,report);
          const pdf=await reportPdf(report);
          res.writeHead(200,{'Content-Type':'application/pdf','Cache-Control':'private, no-store',
            'Content-Disposition':`attachment; filename="Alyana-${report.type}-${report.from}-${report.to}.pdf"`});
          return res.end(pdf);
        }
        if(route==='/api/reports'&&req.method==='GET')return json(200,store.report(user));
        if(route==='/api/audit'&&req.method==='GET')return json(200,store.audit(user));
        fail('API endpoint not found',404);
      }
      if(!['GET','HEAD'].includes(req.method))fail('Method not allowed',405);
      const filename=path.resolve(root,'.'+decodeURIComponent(route==='/'?'/index.html':/^\/shop\/[a-z0-9-]{1,60}\/?$/.test(route)?'/restaurant.html':route));
      if(!filename.startsWith(root+path.sep))fail('Forbidden',403);
      const body=await readFile(filename);
      res.setHeader('Content-Type',({'html':'text/html; charset=utf-8','css':'text/css','js':'text/javascript','png':'image/png','svg':'image/svg+xml','otf':'font/otf'})[filename.split('.').pop()]||'application/octet-stream');
      res.setHeader('Cache-Control','no-cache');res.end(req.method==='HEAD'?undefined:body);
    }catch(error){const status=error.status||(error.code==='ENOENT'?404:500);if(status===500)console.error('Request failed:',error.message);json(status,{error:status===500?'Internal server error':error.message});}
  });
  let worker;server.on('listening',()=>{worker=setInterval(()=>messaging.flush().catch(()=>console.error('Customer message worker failed')),5000);worker.unref();});server.on('close',()=>clearInterval(worker));
  return server;
}
export function postgresApp(url,config=process.env,source){
  const persistence=durableDatabase(url);
  try{
    const store=openStore(':memory:',persistence.db);
    installDemoSchema(store.db);
    const server=createApp(store,config);
    const restored=persistence.start(source);
    return {store,server,persistence,restored};
  }catch(error){persistence.db.close();throw error;}
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const data=path.resolve(process.env.DATA_DIR||'data');await mkdir(data,{recursive:true});
  let store,server;
  try {
    const url=process.env.DATABASE_URL;
    if(process.argv[2]==='--import-sqlite'){
      if(!url||!process.argv[3])throw Error('Provide DATABASE_URL and a SQLite file path');
      const source=new DatabaseSync(process.argv[3],{readOnly:true});
      source.exec('BEGIN');
      const imported=postgresApp(url,{},source);
      console.log('Imported records:',imported.restored);
      source.close();imported.store.db.close();process.exit(0);
    }
    if(url){
      const app=postgresApp(url);
      ({store,server}=app);
      console.log('PostgreSQL connected. Records restored:',app.restored);
      setInterval(()=>{if(app.persistence.failed)process.exit(1);},1000).unref();
    }else{
      if(process.env.REQUIRE_POSTGRES==='1'||url!==undefined)throw Error('DATABASE_URL is required');
      store=openStore(path.join(data,'ember.sqlite'));
      server=createApp(store);
    }
    if (bootstrapDemo(store)) console.log('Demo restaurant initialized. Sign in using the configured account.');
  } catch (error) {
    store?.db.close();
    console.error('Startup failed:',error.code==='ERR_INVALID_URL'?'Invalid DATABASE_URL':error.message);
    process.exit(1);
  }
  server.listen(Number(process.env.PORT||3000),process.env.HOST||'127.0.0.1',()=>console.log(`Alyana POS: http://localhost:${process.env.PORT||3000}`));
  for(const signal of ['SIGINT','SIGTERM'])process.on(signal,()=>server.close(()=>{store.db.close();process.exit(0);}));
}
