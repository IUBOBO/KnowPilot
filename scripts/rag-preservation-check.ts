import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve,join,relative} from 'node:path';
import {createHash,randomBytes} from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {Client} from 'pg';
import {loadConfig} from '../apps/server/src/config.ts';
const cfg=loadConfig(),baseline=resolve(process.argv[2]??'tmp/backups/rag-pre-migration-20261206'),out=resolve('tmp/rag-refactor/preservation');await mkdir(out,{recursive:true});
const restoredQdrant=process.argv[3]??'http://127.0.0.1:16533';if(!/^http:\/\/127\.0\.0\.1:16[4-9]\d{2}$/u.test(restoredQdrant))throw Error('Use a separate local restored Qdrant');
if(relative(resolve(cfg.repoRoot,'tmp/backups'),baseline).startsWith('..'))throw Error('Select a workspace tmp backup');
const manifest=JSON.parse(await readFile(join(baseline,'manifest.json'),'utf8'));if(manifest.kind!=='joint')throw Error('A joint checkpoint is required');
const owner=JSON.parse(await readFile(join(cfg.repoRoot,'data/services/postgres.json'),'utf8')),app=JSON.parse(await readFile(cfg.databaseConfigFile!,'utf8')),temporary='knowpilot_restore_rag_preserve_'+randomBytes(4).toString('hex');if(app.database===temporary)throw Error('Refusing active DB');
const control=new Client(owner),current=new Client({...owner,database:app.database}),old=new Client({...owner,database:temporary});let created=false;
const canonical=(v:unknown):string=>JSON.stringify(v,(_key,value)=>value&&typeof value==='object'&&!Array.isArray(value)?Object.fromEntries(Object.entries(value).sort(([a],[b])=>a.localeCompare(b))):value),digest=(v:unknown)=>createHash('sha256').update(canonical(v)).digest('hex');
const identifier=(value:string)=>{if(!/^[a-z_0-9]+$/u.test(value))throw Error('Unexpected table/column name');return '"'+value+'"';};
try{
 await control.connect();assert.match(temporary,/^knowpilot_restore_rag_preserve_[a-f0-9]{8}$/u);await control.query('CREATE DATABASE '+temporary);created=true;
 const bin=process.env['KNOWPILOT_PG_BIN']??'E:/tool/apps/postgresql-18.7/bin';await promisify(execFile)(join(bin,'pg_restore.exe'),['--host',String(owner.host),'--port',String(owner.port),'--username',String(owner.user),'--dbname',temporary,'--no-owner','--exit-on-error',join(baseline,'postgres.dump')],{env:{...process.env,PGPASSWORD:String(owner.password)},windowsHide:true});
 await old.connect();await current.connect();await old.query("SET timezone='UTC'");await current.query("SET timezone='UTC'");const changes:{table:string;before:number;after:number;missingOriginalRows:number}[]=[],verified:string[]=[];
 for(const entry of manifest.tables){const table=String(entry.table),columns=(await old.query<{column_name:string}>('SELECT column_name FROM information_schema.columns WHERE table_schema=\'public\' AND table_name=$1 ORDER BY ordinal_position',[table])).rows.map(r=>r.column_name);if(!columns.length)throw Error('Missing baseline table '+table);
  const projection=columns.map(identifier).join(','),sql=`SELECT row_to_json(q) AS value FROM (SELECT ${projection} FROM public.${identifier(table)}) q`,before=(await old.query(sql)).rows,after=(await current.query(sql)).rows,counts=new Map<string,number>();for(const r of after){const key=digest(r.value);counts.set(key,(counts.get(key)??0)+1);}let missing=0;for(const r of before){const key=digest(r.value),n=counts.get(key)??0;if(!n)missing++;else counts.set(key,n-1);}
  if(missing)changes.push({table,before:before.length,after:after.length,missingOriginalRows:missing});else verified.push(table);
 }
 const unexpected=changes.filter(c=>!['auth_sessions','runtime_partition_registry'].includes(c.table));
 const files=[];for(const file of manifest.files.filter((f:{path:string})=>f.path.startsWith('data/')&&!f.path.startsWith('data/services/'))){const path=resolve(cfg.repoRoot,file.path);if(relative(cfg.repoRoot,path).startsWith('..'))throw Error('Invalid original path');const hash=createHash('sha256').update(await readFile(path)).digest('hex');assert.equal(hash,file.sha256,'Original data file changed: '+file.path);files.push(file.path);}
 const points=[];for(const collection of manifest.collections){
  const hashes:Record<string,string[]>={};for(const [key,url]of [['live',process.env['QDRANT_URL']??'http://127.0.0.1:16333'],['restored',restoredQdrant]]){let cursor:unknown;const rows=[];for(let page=0;page<10000;page++){const res=await fetch(url+'/collections/'+encodeURIComponent(collection.name)+'/points/scroll',{method:'POST',headers:{'content-type':'application/json',...(process.env['QDRANT_API_KEY']?{'api-key':process.env['QDRANT_API_KEY']}:{})},body:JSON.stringify({limit:100,with_payload:true,with_vector:true,...(cursor?{offset:cursor}:{})})});if(!res.ok)throw Error('Vector preservation read failed');const value=await res.json() as {result:{points:unknown[];next_page_offset?:unknown}};rows.push(...value.result.points.map(digest));cursor=value.result.next_page_offset;if(!cursor)break;if(page===9999)throw Error('Vector verification bound exceeded');}hashes[key!]=rows.sort();}
  assert.deepEqual(hashes['live'],hashes['restored'],'Qdrant vectors/payload changed: '+collection.name);assert.equal(hashes['live']!.length,collection.points);points.push({collection:collection.name,count:collection.points,hash:digest(hashes['live'])});
 }
 const result={status:unexpected.length?'FAIL':'PASS',baseline,verifiedOldTables:verified.length,expectedRuntimeChanges:changes.filter(c=>!unexpected.includes(c)),unexpectedChanges:unexpected,originalFilesVerified:files.length,vectorCollections:points,method:'restore pre-migration DB; project original columns; original-row multiset containment; original file SHA256; Qdrant ID/payload/vector equality with restored checkpoint',cloudCalls:0};await writeFile(join(out,'result.json'),JSON.stringify(result,null,2));assert.equal(unexpected.length,0,'Original business rows changed; inspect preservation result');console.log('PASS: original business rows, originals, histories and actual vectors retained across additive migrations');
}finally{await old.end().catch(()=>{});await current.end().catch(()=>{});if(created&&/^knowpilot_restore_rag_preserve_[a-f0-9]{8}$/u.test(temporary))await control.query('DROP DATABASE '+temporary).catch(()=>{});await control.end();}
