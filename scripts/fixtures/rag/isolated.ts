import {readFile,mkdir} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {randomUUID} from 'node:crypto';
import {Client} from 'pg';
import {type AuthUser} from '@knowpilot/shared';
import {loadConfig,embeddingModelKey} from '../../../apps/server/src/config.ts';
import {PgDatabase} from '../../../apps/server/src/db/pg-database.ts';
import {asWorkspaceUser} from '../../../apps/server/src/db/application.ts';
import {KnowledgeVectorIndex} from '../../../apps/server/src/indexing/qdrant.ts';

/** Explicit restored database + separate Qdrant only; never accepts the active .env database. */
export async function isolatedRagEnvironment(label:string){
 if(!/^[a-z0-9_-]{1,40}$/.test(label))throw Error('Invalid fixture label');
 const root=resolve('tmp/rag-refactor'),restore=resolve(process.env['KNOWPILOT_RAG_TEST_RESTORE']??'tmp/restores/rag-20261206-1852');
 const app=JSON.parse(await readFile(join(restore,'data/services/postgres-app.json'),'utf8'));
 if(!String(app.database).startsWith('knowpilot_restore_rag_'))throw Error('Refusing a non-isolated database');
 const credentials=JSON.parse(await readFile('data/services/postgres.json','utf8'));
 const owner=new Client({...credentials,database:app.database});await owner.connect();
 const suffix=randomUUID().slice(0,8),workspace=`rag-${label}-${suffix}`,userId=`rag-user-${suffix}`,peerWorkspace=`rag-peer-${suffix}`,peerId=`rag-peer-user-${suffix}`;
 try{
  for(const [id,wid]of [[userId,workspace],[peerId,peerWorkspace]]){
   await owner.query(`INSERT INTO users(id,username,display_name,password_hash,role,status,created_at,updated_at) VALUES($1,$1,'合成验收用户','disabled-synthetic-account','admin','active',$2,$2)`,[id,new Date().toISOString()]);
   await owner.query('INSERT INTO workspaces(id,name) VALUES($1,$1)',[wid]);
   await owner.query("INSERT INTO workspace_memberships(workspace_id,user_id,role) VALUES($1,$2,'admin')",[wid,id]);
  }
 }catch(e){await owner.end();throw e;}
 const user:AuthUser={id:userId,username:userId,displayName:'合成验收用户',role:'admin',groupId:null};
 const peer:AuthUser={...user,id:peerId,username:peerId};
 const folder=join(root,label+'-'+suffix);await mkdir(folder,{recursive:true});
 const cfg={...loadConfig(),dbPath:join(folder,'anchor.sqlite'),uploadDir:join(folder,'uploads'),dataRoot:join(folder,'data'),documentArtifactRoot:join(folder,'document-artifacts'),databaseConfigFile:join(restore,'data/services/postgres-app.json'),rerankEnabled:false};
 const db=new PgDatabase(app),vectors=new KnowledgeVectorIndex('http://127.0.0.1:16433',{key:embeddingModelKey(cfg),dimensions:1024},'ragcheck');
 return {db,cfg,owner,vectors,user,peer,workspace,peerWorkspace,folder,
  under:<T>(fn:()=>Promise<T>)=>asWorkspaceUser(db,user,workspace,fn),
  peerUnder:<T>(fn:()=>Promise<T>)=>asWorkspaceUser(db,peer,peerWorkspace,fn),
  close:async()=>{await db.close();await owner.end();}};
}
