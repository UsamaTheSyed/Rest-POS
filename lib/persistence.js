import {Worker,MessageChannel,receiveMessageOnPort} from 'node:worker_threads';
import {DatabaseSync} from 'node:sqlite';

// The POS uses synchronous SQLite transactions. Keep a single in-memory working
// copy and send only changed rows to Postgres before returning success.
function connect(url){
  const address=new URL(url);
  if(!['postgresql:','postgres:'].includes(address.protocol))throw Error('Invalid database URL');
  if(!['127.0.0.1','localhost','[::1]'].includes(address.hostname)){
    address.searchParams.set('sslmode','verify-full');
  }
  const worker=new Worker(new URL('./postgres-worker.js',import.meta.url),{workerData:address.href});
  worker.unref();
  function call(message){
    const signal=new Int32Array(new SharedArrayBuffer(4));
    const {port1,port2}=new MessageChannel();
    try{
      worker.postMessage({...message,signal,port:port2},[port2]);
      if(Atomics.wait(signal,0,0,45000)==='timed-out')throw Error('PostgreSQL timeout');
      const reply=receiveMessageOnPort(port1)?.message;
      if(!reply?.ok)throw Error('PostgreSQL: '+(reply?.code||'worker failed'));
      return reply.result;
    }finally{port1.close();}
  }
  return {call,close:()=>worker.terminate()};
}

function identifier(name){
  if(!/^[a-zA-Z_]\w*$/.test(name))throw Error('Invalid database identifier');
  return '"'+name+'"';
}
const tables=db=>db.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%'").all().map(r=>r.name);
const encode=row=>JSON.stringify(row,(_,v)=>v instanceof Uint8Array?{binary:Buffer.from(v).toString('base64')}:v);
const decode=value=>JSON.parse(value,(_,v)=>v?.binary!==undefined?Buffer.from(v.binary,'base64'):v);

function restore(db,rows){
  const allowed=new Set(tables(db));
  const triggers=db.prepare("SELECT name,sql FROM sqlite_schema WHERE type='trigger'").all();
  db.exec('BEGIN; PRAGMA defer_foreign_keys=ON');
  try{
    // Trigger-generated tracking tokens and events are already in the saved rows.
    for(const t of triggers)db.exec('DROP TRIGGER '+identifier(t.name));
    const inserts=new Map();
    for(const {collection,row_id,body} of rows){
      if(!allowed.has(collection))throw Error('Unsupported saved table');
      const row=decode(body),keys=Object.keys(row);
      const sql='INSERT INTO '+identifier(collection)+'(rowid,'+keys.map(identifier).join(',')+') VALUES(?'+',?'.repeat(keys.length)+')';
      if(!inserts.has(sql))inserts.set(sql,db.prepare(sql));
      inserts.get(sql).run(Number(row_id),...Object.values(row));
    }
    for(const t of triggers)db.exec(t.sql);
    db.exec('COMMIT');
  }catch(error){db.exec('ROLLBACK');throw error;}
}

export function durableDatabase(url){
  const remote=connect(url);
  const local=new DatabaseSync(':memory:');
  let active=false,failed=false;
  function verify(){if(failed)throw Error('Persistent store needs restart');}
  function flush(){
    const dirty=local.prepare('SELECT collection,row_id FROM pending_rows').all();
    if(!dirty.length)return;
    const changes=dirty.map(({collection,row_id})=>{
      const row=local.prepare('SELECT * FROM '+identifier(collection)+' WHERE rowid=?').get(row_id);
      return {collection,row_id,body:row?encode(row):null};
    });
    local.exec('DELETE FROM pending_rows');
    remote.call({changes});
  }
  function commit(){
    try{flush();local.exec('COMMIT');}
    catch(e){
      failed=true;
      // A lost COMMIT response is ambiguous. Reload PostgreSQL before serving
      // any further requests, including retries with the same request key.
      console.error('Persistent commit failed. Restart required.');
      throw e;
    }
  }
  function write(run){
    verify();
    if(!active||local.isTransaction)return run();
    local.exec('BEGIN');
    try{const result=run();commit();return result;}
    catch(e){if(local.isTransaction)local.exec('ROLLBACK');throw e;}
  }
  const db={
    close(){remote.close();local.close();},
    prepare(sql){
      const stmt=local.prepare(sql);
      return {
        all(...args){verify();return stmt.all(...args);},
        get(...args){verify();return stmt.get(...args);},
        run(...args){return write(()=>stmt.run(...args));}
      };
    },
    exec(sql){
      if(!active||/^ROLLBACK\b/i.test(sql))return local.exec(sql);
      verify();
      if(/^BEGIN\b/i.test(sql))return local.exec(sql);
      if(/^COMMIT\b/i.test(sql))return commit();
      return write(()=>local.exec(sql));
    }
  };
  return {db,get failed(){return failed;},start(source){
    const {fresh,rows}=remote.call({initial:true});
    if(source&&(!fresh||rows.length))throw Error('Import requires a new, empty PostgreSQL database');
    if(!fresh&&!rows.length)throw Error('PostgreSQL records are missing');
    if(source){
      const known=new Set(tables(local));
      for(const name of tables(source)){
        if(!known.has(name))throw Error('Unrecognized source table: '+name);
        for(const row of source.prepare('SELECT rowid AS _key,* FROM '+identifier(name)).all()){
          const {_key,...data}=row;
          rows.push({collection:name,row_id:_key,body:encode(data)});
        }
      }
      if(!rows.some(r=>r.collection==='users'))throw Error('Source has no users');
    }
    if(rows.length&&!rows.some(r=>r.collection==='users'))throw Error('Saved restaurant has no owner data');
    restore(local,rows);
    local.exec('PRAGMA recursive_triggers=ON; CREATE TEMP TABLE pending_rows(collection TEXT,row_id INTEGER,PRIMARY KEY(collection,row_id))');
    for(const name of tables(local)){
      for(const operation of ['INSERT','UPDATE','DELETE']){
        const ref=operation==='DELETE'?'OLD':'NEW';
        local.exec(`CREATE TEMP TRIGGER log_${name}_${operation} AFTER ${operation} ON ${identifier(name)}
          BEGIN INSERT INTO pending_rows VALUES('${name}',${ref}.rowid) ON CONFLICT DO NOTHING; END;`);
      }
    }
    active=true;
    if(source)remote.call({changes:rows});
    return rows.length;
  }};
}
