import {parentPort,workerData} from 'node:worker_threads';
import pg from 'pg';

// PostgreSQL owns the durable state. Each commit advances a single revision so
// overlapping deploys cannot silently overwrite one another's transactions.
const pool=new pg.Pool({connectionString:workerData,max:1,connectionTimeoutMillis:10000,
  idleTimeoutMillis:15000,query_timeout:20000});
pool.on('error',()=>console.error('PostgreSQL connection interrupted'));
let revision;
async function load(){
  await pool.query(`
    CREATE TABLE IF NOT EXISTS alyana_state(
      singleton boolean PRIMARY KEY CHECK(singleton), revision bigint NOT NULL, format integer NOT NULL);
    CREATE TABLE IF NOT EXISTS alyana_records(
      collection text NOT NULL, row_id bigint NOT NULL, body text NOT NULL,
      PRIMARY KEY(collection,row_id));
    INSERT INTO alyana_state VALUES(true,0,1) ON CONFLICT DO NOTHING`);
  const result=await pool.query(`SELECT revision,format,collection,row_id,body
    FROM alyana_state LEFT JOIN alyana_records ON true WHERE singleton`);
  if(result.rows[0]?.format!==1)throw Error('format');
  revision=result.rows[0].revision;
  return {fresh:revision==='0',rows:result.rows.filter(r=>r.collection)};
}
async function commit(changes){
  const client=await pool.connect();
  try{
    await client.query('BEGIN');
    const lock=await client.query('UPDATE alyana_state SET revision=revision+1 WHERE singleton AND revision=$1 RETURNING revision',[revision]);
    if(!lock.rowCount)throw Error('stale');
    const values=[JSON.stringify(changes)];
    await client.query(`WITH delta AS (SELECT * FROM json_to_recordset($1::json) AS r(collection text,row_id bigint,body text)),
      removed AS (DELETE FROM alyana_records a USING delta d WHERE d.body IS NULL
        AND a.collection=d.collection AND a.row_id=d.row_id)
      INSERT INTO alyana_records SELECT * FROM delta WHERE body IS NOT NULL
      ON CONFLICT(collection,row_id) DO UPDATE SET body=excluded.body`,values);
    await client.query('COMMIT');
    revision=lock.rows[0].revision;
    client.release();
  }catch(e){client.release(true);throw e;}
}
parentPort.on('message',async ({initial,changes,port,signal})=>{
  try{
    const result=initial?await load():await commit(changes);
    port.postMessage({ok:true,result});
  }catch(e){
    port.postMessage({ok:false,code:e.message==='stale'?'concurrent writer':'connection or transaction failed'});
  }finally{port.close();Atomics.store(signal,0,1);Atomics.notify(signal,0);}
});
