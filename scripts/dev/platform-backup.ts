import {DatabaseSync,backup as sqliteBackup} from 'node:sqlite';
import {createHash,randomUUID} from 'node:crypto';
import {createReadStream,existsSync} from 'node:fs';
import {readFile,writeFile,mkdir,copyFile,readdir,stat,unlink} from 'node:fs/promises';
import {join,resolve,relative,dirname,isAbsolute} from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {Client,type ClientConfig} from 'pg';
import {loadConfig,embeddingModelKey} from '../../apps/server/src/config.ts';
import {checkpointRequest,checkpointReady} from '../../apps/server/src/operations/maintenance.ts';
import {acquireWriter} from '../../apps/server/src/research/writer-lock.ts';
import {documentArtifactRoot} from '../../apps/server/src/documents/structure/store.ts';

const run=promisify(execFile),cfg=loadConfig(),sleep=(ms:number)=>new Promise(r=>setTimeout(r,ms));
const bin=process.env['KNOWPILOT_PG_BIN']??(process.platform==='win32'?'E:/tool/apps/postgresql-18.7/bin':'');
const owner=JSON.parse(await readFile(join(cfg.repoRoot,'data/services/postgres.json'),'utf8')) as ClientConfig;
const application=JSON.parse(await readFile(cfg.databaseConfigFile!,'utf8')) as ClientConfig;
const qd=process.env['QDRANT_URL']??'http://127.0.0.1:16333';
const qHeaders:Record<string,string>=process.env['QDRANT_API_KEY']?{'api-key':process.env['QDRANT_API_KEY']}:{};
function safeRelative(root:string,path:string){const name=relative(root,path);if(!name||name.startsWith('..')||isAbsolute(name))throw new Error('Path escapes the explicitly selected directory');return name.replaceAll('\\','/');}
async function sha(path:string){const hash=createHash('sha256');for await(const bytes of createReadStream(path))hash.update(bytes);return hash.digest('hex');}
async function walk(root:string):Promise<string[]>{if(!existsSync(root))return [];const files:string[]=[];for(const item of await readdir(root,{withFileTypes:true})){const path=join(root,item.name);if(item.isSymbolicLink())throw new Error('Symlink requires an explicit backup mapping');if(item.isDirectory())files.push(...await walk(path));else if(item.isFile())files.push(path);}return files;}
async function qrequest(url:string,init?:RequestInit){const r=await fetch(url,{...init,headers:{...qHeaders,...Object.fromEntries(new Headers(init?.headers))},signal:AbortSignal.timeout(120000)});if(!r.ok)throw new Error('Qdrant checkpoint request failed: '+r.status);return r;}
async function tableInventory(client:Client){
 await client.query("SET timezone='UTC'");const tables=(await client.query<{name:string}>("SELECT tablename AS name FROM pg_tables WHERE schemaname='public' ORDER BY tablename")).rows;
 const result=[];for(const table of tables){if(!/^[a-z_0-9]+$/.test(table.name))throw new Error('Unexpected table identifier');const digest=(await client.query<{rows:string;hash:string}>(`SELECT count(*)::text AS rows,md5(coalesce(string_agg(md5(row_to_json(t)::text),'' ORDER BY md5(row_to_json(t)::text)),'')) AS hash FROM public."${table.name}" t`)).rows[0]!;result.push({table:table.name,...digest});}return result;
}
type StorageLayout={anchor:string;uploads:string;datasets:string;artifacts:string};
function storageLayout():StorageLayout{
 return {anchor:safeRelative(cfg.repoRoot,cfg.dbPath),uploads:safeRelative(cfg.repoRoot,cfg.uploadDir),
  datasets:safeRelative(cfg.repoRoot,cfg.dataRoot),artifacts:safeRelative(cfg.repoRoot,documentArtifactRoot(cfg))};
}
type Manifest={version:1;layout?:StorageLayout;kind:'joint';checkpoint:{id:string;pid:number;readyAt:string};createdAt:string;completedAt:string;durationMs:number;database:string;tables:Awaited<ReturnType<typeof tableInventory>>;
 files:{path:string;sha256:string;bytes:number}[];runtime:{partitionId:string;originalPath:string;file:string}[];collections:{name:string;file:string;points:number}[];aliases:unknown;model:{key:string;root:string};limits:string[]};
async function recordFile(manifest:Manifest,root:string,path:string){manifest.files.push({path:safeRelative(root,path),sha256:await sha(path),bytes:(await stat(path)).size});}
function pgArgs(database:string){return ['--host',String(owner.host),'--port',String(owner.port),'--username',String(owner.user),'--dbname',database];}
const pgEnv={...process.env,PGPASSWORD:String(owner.password)};

async function backup(destination:string,stopped=false){
 const dest=resolve(destination);if(existsSync(dest))throw new Error('Backup destination already exists; nothing overwritten.');
 const operations=join(cfg.repoRoot,'tmp/operations');await mkdir(operations,{recursive:true});const release=await acquireWriter(join(operations,'backup'));
 const id=randomUUID(),started=Date.now(),source=new Client({...owner,database:application.database});let fence=false;
 try{
  await writeFile(checkpointRequest(cfg.repoRoot),JSON.stringify({version:1,id,requestedAt:new Date().toISOString()}),{flag:'wx'});fence=true;
  if(stopped){
   const statePath=join(cfg.repoRoot,'tmp/services/app.json');if(existsSync(statePath)){const state=JSON.parse(await readFile(statePath,'utf8'));let alive=false;try{process.kill(state.pid,0);alive=true;}catch{}if(alive)throw new Error('Recorded application is still running; use coordinated backup.');}
   let responds=false;try{await fetch('http://127.0.0.1:'+cfg.port+'/health/ready',{signal:AbortSignal.timeout(1500)});responds=true;}catch{}if(responds)throw new Error('Application port is still active; stopped backup refused.');
   const probe=new Client({...owner,database:application.database});await probe.connect();try{if((await probe.query("SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND usename=$1 AND pid<>pg_backend_pid()",[application.user])).rowCount)throw new Error('Runtime DB sessions remain; stopped backup refused.');}finally{await probe.end();}
   await writeFile(checkpointReady(cfg.repoRoot),JSON.stringify({version:1,id,pid:process.pid,readyAt:new Date().toISOString(),applicationStopped:true}));
  }
  console.log('Waiting for API, worker and Durable checkpoint…');let checkpoint:Manifest['checkpoint']|undefined;
  const deadline=Date.now()+180000;while(Date.now()<deadline){try{const ready=JSON.parse(await readFile(checkpointReady(cfg.repoRoot),'utf8'));if(ready.id===id){checkpoint=ready;break;}}catch{/* Wait for atomic ready receipt. */}await sleep(250);}
  if(!checkpoint)throw new Error('Checkpoint was not confirmed; no joint backup produced.');process.kill(checkpoint.pid,0);
  await mkdir(dest,{recursive:true,mode:0o700});await source.connect();
  const manifest:Manifest={version:1,layout:storageLayout(),kind:'joint',checkpoint,createdAt:new Date().toISOString(),completedAt:'',durationMs:0,database:String(application.database),tables:await tableInventory(source),files:[],runtime:[],collections:[],aliases:[],model:{key:embeddingModelKey(cfg),root:cfg.embedModelDir},limits:['Snapshot checkpoint, no continuous WAL/PITR configured.','Model weights are shared external assets; retain the separately verified model manifest.','Single-machine checkpoint; no high-availability claim.']};
  const dump=join(dest,'postgres.dump');await run(join(bin,process.platform==='win32'?'pg_dump.exe':'pg_dump'),['--format=custom','--no-owner','--file',dump,...pgArgs(String(application.database))],{env:pgEnv,windowsHide:true});await recordFile(manifest,dest,dump);
  const copied=new Set<string>();for(const root of [cfg.uploadDir,cfg.dataRoot,join(cfg.repoRoot,'data/ledger-imports'),documentArtifactRoot(cfg)])for(const original of await walk(root)){
   if(copied.has(resolve(original)))continue;copied.add(resolve(original));
   const path=join(dest,safeRelative(cfg.repoRoot,original));await mkdir(dirname(path),{recursive:true});await copyFile(original,path);if(await sha(original)!==await sha(path))throw new Error('Original changed during checkpoint');await recordFile(manifest,dest,path);
  }
  const registry=(await source.query<{partition_id:string;legacy_path:string}>('SELECT partition_id,legacy_path FROM runtime_partition_registry ORDER BY partition_id')).rows;
  const mapped=new Set<string>();for(const row of registry){
   safeRelative(cfg.repoRoot,row.legacy_path);if(!existsSync(row.legacy_path))throw new Error('Registered Durable partition is missing');
   const file='runtime/'+row.partition_id+'.sqlite',target=join(dest,file);await mkdir(dirname(target),{recursive:true});const sqlite=new DatabaseSync(row.legacy_path,{readOnly:true});try{if(sqlite.prepare('PRAGMA integrity_check').get()?.integrity_check!=='ok')throw new Error('Durable integrity check failed');await sqliteBackup(sqlite,target);}finally{sqlite.close();}
   manifest.runtime.push({partitionId:row.partition_id,originalPath:row.legacy_path,file});mapped.add(resolve(row.legacy_path));await recordFile(manifest,dest,target);
  }
  const orphans=(await walk(cfg.dbPath+'.research-runtime')).filter(path=>path.endsWith('.sqlite')&&!mapped.has(resolve(path)));if(orphans.length)throw new Error('Unregistered Durable partitions require reconciliation before a joint backup.');
  const collections=(await source.query<{name:string}>(`SELECT DISTINCT collection_name AS name FROM index_points UNION SELECT DISTINCT collection_name AS name FROM index_outbox WHERE collection_name IS NOT NULL`)).rows;
  await mkdir(join(dest,'qdrant'),{recursive:true});for(const {name} of collections){if(!name)continue;const base=qd+'/collections/'+encodeURIComponent(name);const snapshot=await(await qrequest(base+'/snapshots?wait=true',{method:'POST'})).json() as {result:{name:string}};
   const file='qdrant/'+name+'.snapshot',target=join(dest,file);await writeFile(target,new Uint8Array(await(await qrequest(base+'/snapshots/'+encodeURIComponent(snapshot.result.name))).arrayBuffer()));const count=await(await qrequest(base+'/points/count',{method:'POST',headers:{'content-type':'application/json'},body:'{"exact":true}'})).json() as {result:{count:number}};
   manifest.collections.push({name,file,points:count.result.count});await recordFile(manifest,dest,target);
  }
  manifest.aliases=(await(await qrequest(qd+'/aliases')).json() as {result:unknown}).result;
  const modelManifest=[join(cfg.embedModelDir,'model-manifest.json'),join(dirname(cfg.embedModelDir),'model-manifest.json'),join(dirname(dirname(cfg.embedModelDir)),'model-manifest.json')].find(existsSync);
  if(modelManifest){const target=join(dest,'models/model-manifest.json');await mkdir(dirname(target),{recursive:true});await copyFile(modelManifest,target);await recordFile(manifest,dest,target);}
  for(const name of ['models.lock.json','requirements.lock','dependency-manifest.json','worker.py']){const original=join(cfg.repoRoot,'services/document-parser',name);if(existsSync(original)){const target=join(dest,'models/parser',name);await mkdir(dirname(target),{recursive:true});await copyFile(original,target);await recordFile(manifest,dest,target);}}

  await mkdir(join(dest,'secrets'),{recursive:true,mode:0o700});for(const name of ['.env','data/services/postgres-app.json','data/services/qq-secrets.json']){const original=join(cfg.repoRoot,name);if(!existsSync(original))continue;const target=join(dest,'secrets',name.replaceAll('/','_'));await copyFile(original,target);await recordFile(manifest,dest,target);}
  const again=JSON.parse(await readFile(checkpointReady(cfg.repoRoot),'utf8'));if(again.id!==id||JSON.parse(await readFile(checkpointRequest(cfg.repoRoot),'utf8')).id!==id)throw new Error('Checkpoint ownership changed');process.kill(checkpoint.pid,0);
  if(JSON.stringify(await tableInventory(source))!==JSON.stringify(manifest.tables))throw new Error('A database writer was active during checkpoint');
  manifest.completedAt=new Date().toISOString();manifest.durationMs=Date.now()-started;await writeFile(join(dest,'manifest.json'),JSON.stringify(manifest,null,2));console.log(JSON.stringify({status:'PASS',kind:'joint',tables:manifest.tables.length,files:manifest.files.length,partitions:manifest.runtime.length,collections:manifest.collections.length,durationMs:manifest.durationMs}));
 }finally{await source.end().catch(()=>{});if(fence){const request=JSON.parse(await readFile(checkpointRequest(cfg.repoRoot),'utf8'));if(request.id===id)await unlink(checkpointRequest(cfg.repoRoot));}await release();}
}

async function restore(sourcePath:string,destination:string,database:string,qdrantUrl:string){
 if(!/^knowpilot_restore_[a-z0-9_]{1,64}$/.test(database))throw new Error('Use a fresh knowpilot_restore_* database name.');
 const src=resolve(sourcePath),dest=resolve(destination);if(existsSync(dest))throw new Error('Restore destination exists; nothing overwritten.');const manifest=JSON.parse(await readFile(join(src,'manifest.json'),'utf8')) as Manifest;
 if(manifest.version!==1||manifest.kind!=='joint')throw new Error('A confirmed joint checkpoint is required.');
 for(const file of manifest.files){const original=resolve(src,file.path);safeRelative(src,original);if(await sha(original)!==file.sha256)throw new Error('Backup checksum mismatch');}
 const layout=manifest.layout??storageLayout();
 for(const path of Object.values(layout))safeRelative(dest,resolve(dest,path));
 const targetUrl=new URL(qdrantUrl);if(!['127.0.0.1','localhost'].includes(targetUrl.hostname)||qdrantUrl.replace(/\/$/u,'')===qd.replace(/\/$/u,''))throw new Error('Restore must target a separate empty local Qdrant.');
 const existing=await(await qrequest(qdrantUrl+'/collections')).json() as {result:{collections:unknown[]}};if(existing.result.collections.length)throw new Error('Restore Qdrant is not empty; nothing overwritten.');
 const control=new Client(owner);await control.connect();if((await control.query('SELECT 1 FROM pg_database WHERE datname=$1',[database])).rowCount)throw new Error('Restore database exists; nothing overwritten.');await control.query('CREATE DATABASE '+database);await control.end();
 const started=Date.now();await mkdir(dest,{recursive:true,mode:0o700});await run(join(bin,process.platform==='win32'?'pg_restore.exe':'pg_restore'),['--no-owner','--exit-on-error',...pgArgs(database),join(src,'postgres.dump')],{env:pgEnv,windowsHide:true});
 const db=new Client({...owner,database});await db.connect();try{
  if(JSON.stringify(await tableInventory(db))!==JSON.stringify(manifest.tables))throw new Error('Restored table inventory/hash mismatch');
  for(const file of manifest.files.filter(f=>f.path!=='postgres.dump'&&!f.path.startsWith('qdrant/')&&!f.path.startsWith('secrets/'))){const path=resolve(dest,file.path);safeRelative(dest,path);await mkdir(dirname(path),{recursive:true});await copyFile(join(src,file.path),path);if(await sha(path)!==file.sha256)throw new Error('Restored file hash mismatch');}
  for(const partition of manifest.runtime){const path=join(dest,partition.file),sqlite=new DatabaseSync(path,{readOnly:true});try{if(sqlite.prepare('PRAGMA integrity_check').get()?.integrity_check!=='ok')throw new Error('Restored Durable integrity failed');}finally{sqlite.close();}await db.query('UPDATE runtime_partition_registry SET legacy_path=$1,execution_node=NULL,lease_until=NULL WHERE partition_id=$2',[path,partition.partitionId]);}
  await mkdir(join(dest,'data/services'),{recursive:true});await writeFile(join(dest,'data/services/postgres-app.json'),JSON.stringify({...application,database},null,2),{mode:0o600});
 }finally{await db.end();}
 for(const collection of manifest.collections){const form=new FormData();form.set('snapshot',new File([await readFile(join(src,collection.file))],collection.name+'.snapshot'));await qrequest(qdrantUrl+'/collections/'+encodeURIComponent(collection.name)+'/snapshots/upload?wait=true&priority=snapshot',{method:'POST',body:form});const count=await(await qrequest(qdrantUrl+'/collections/'+encodeURIComponent(collection.name)+'/points/count',{method:'POST',headers:{'content-type':'application/json'},body:'{"exact":true}'})).json() as {result:{count:number}};if(count.result.count!==collection.points)throw new Error('Restored Qdrant point count mismatch');}
 const aliases=(manifest.aliases as {aliases?:{alias_name:string;collection_name:string}[]})?.aliases??[];
 if(aliases.length){for(const alias of aliases)if(!manifest.collections.some(c=>c.name===alias.collection_name)||!/^[A-Za-z0-9_-]+$/.test(alias.alias_name))throw new Error('Invalid restored alias mapping');
  await qrequest(qdrantUrl+'/collections/aliases',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({actions:aliases.map(a=>({create_alias:a}))})});
  const restored=(await(await qrequest(qdrantUrl+'/aliases')).json() as {result:{aliases:typeof aliases}}).result.aliases;
  for(const alias of aliases)if(!restored.some(a=>a.alias_name===alias.alias_name&&a.collection_name===alias.collection_name))throw new Error('Restored alias mismatch');
 }
 await writeFile(join(dest,'restore-result.json'),JSON.stringify({status:'PASS',database,files:manifest.files.length,partitions:manifest.runtime.length,collections:manifest.collections.length,durationMs:Date.now()-started,originalUnchanged:true,config:{DB_PATH:resolve(dest,layout.anchor),DATABASE_CONFIG_FILE:join(dest,'data/services/postgres-app.json'),DOCUMENT_SOURCE_ROOT:dest,DOCUMENT_ARTIFACT_SOURCE_ROOT:dest,DOCUMENT_ARTIFACT_ROOT:resolve(dest,layout.artifacts),UPLOAD_DIR:resolve(dest,layout.uploads),DATA_ROOT:resolve(dest,layout.datasets),QDRANT_URL:qdrantUrl}},null,2));console.log('PASS: restored all tenant tables, files, Durable mappings and Qdrant points into isolated targets; original environment unchanged.');
}
async function rollbackExport(baselinePath:string,destination:string){
 const baseline=JSON.parse(await readFile(join(resolve(baselinePath),'manifest.json'),'utf8')) as Manifest;
 if(baseline.kind!=='joint'||baseline.version!==1||baseline.database!==application.database)throw new Error('A checkpoint from this database is required as the baseline.');
 await backup(destination);
 const current=JSON.parse(await readFile(join(resolve(destination),'manifest.json'),'utf8')) as Manifest;
 const old=new Map(baseline.tables.map(t=>[t.table,t]));
 const changed=current.tables.filter(t=>old.get(t.table)?.hash!==t.hash||old.get(t.table)?.rows!==t.rows).map(t=>({table:t.table,beforeRows:old.get(t.table)?.rows??'0',afterRows:t.rows,fullCurrentTableIn:'postgres.dump'}));
 const removed=baseline.tables.filter(t=>!current.tables.some(n=>n.table===t.table)).map(t=>t.table);
 await writeFile(join(resolve(destination),'rollback-export.json'),JSON.stringify({version:1,status:'PASS',baselineCheckpoint:baseline.checkpoint.id,currentCheckpoint:current.checkpoint.id,changedTables:changed,removedTables:removed,files:current.files.length,durablePartitions:current.runtime.length,
   recovery:'Restore the complete current checkpoint into an isolated PG/Qdrant environment. It includes post-cutover writes; original SQLite is never overwritten. Changed-table inventory is not a row-level reverse migration.',baselineSha256:await sha(join(resolve(baselinePath),'manifest.json'))},null,2));
 console.log('PASS: post-cutover table changes and all current data preserved in a coordinated rollback export.');
}
const [action,...args]=process.argv.slice(2);
if(action==='backup'&&args[0])await backup(args[0]);
else if(action==='backup-stopped'&&args[0])await backup(args[0],true);
else if(action==='rollback-export'&&args.length===2)await rollbackExport(args[0]!,args[1]!);
else if(action==='restore'&&args.length===4)await restore(args[0]!,args[1]!,args[2]!,args[3]!);
else throw new Error('Usage: platform-backup.ts backup <new-directory> | rollback-export <baseline> <new-directory> | restore <backup> <new-directory> <knowpilot_restore_name> <empty-local-qdrant-url>');
