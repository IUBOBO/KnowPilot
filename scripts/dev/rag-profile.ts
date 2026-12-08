import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {Client} from 'pg';
import {loadConfig} from '../../apps/server/src/config.ts';
const cfg=loadConfig(),owner=JSON.parse(await readFile(join(cfg.repoRoot,'data/services/postgres.json'),'utf8')),app=JSON.parse(await readFile(cfg.databaseConfigFile!,'utf8')),client=new Client({...owner,database:app.database});
const [action,workspace,expected]=process.argv.slice(2);await client.connect();
try{
 if(action==='status'){console.log(JSON.stringify((await client.query("SELECT w.id,w.name,coalesce(p.profile,'legacy') AS profile FROM workspaces w LEFT JOIN workspace_rag_profiles p ON p.workspace_id=w.id ORDER BY w.id")).rows));}
 else if((action==='enable'||action==='disable')&&workspace&&['legacy','rag-v2'].includes(expected??'')){
  if(action==='enable'){
   const result=JSON.parse(await readFile(join(cfg.repoRoot,'tmp/rag-refactor/evaluation/result.json'),'utf8'));
   if(result.status!=='OFFLINE_PASS'||result.cases?.length!==40||result.parsing?.length!==12||!result.retrieval?.sameCorpus||!result.citations?.pass||!result.context?.criticalPass)throw Error('完整离线金标尚未通过，未切换默认检索。先完成评测，再启用。');
   const pressure=JSON.parse(await readFile(join(cfg.repoRoot,'tmp/rag-refactor/pressure/result.json'),'utf8'));
   if(pressure.status!=='PASS'||pressure.parserPages!==100||pressure.peakRssBytes>8192*1024**2||pressure.durationMs>600000||!pressure.cursorRetained)throw Error('100页压力、内存或续跑检查尚未通过，未切换默认检索。');
   const ranking=JSON.parse(await readFile(join(cfg.repoRoot,'tmp/rag-refactor/ranking-result.json'),'utf8'));
   if(ranking.status!=='PASS'||!ranking.checks?.includes('real_cpu_rerank')||ranking.actualRanking?.actualRanking!=='cross_encoder')throw Error('真实本地重排尚未通过，未切换默认检索。');
  }
  await client.query('BEGIN');await client.query('SELECT id FROM workspaces WHERE id=$1 AND status=\'active\' FOR UPDATE',[workspace]);
  const current=(await client.query("SELECT coalesce((SELECT profile FROM workspace_rag_profiles WHERE workspace_id=$1),'legacy') AS profile",[workspace])).rows[0]!.profile;if(current!==expected)throw Error('Profile changed; refresh status before switching.');
  const actor=(await client.query("SELECT user_id FROM workspace_memberships WHERE workspace_id=$1 AND status='active' AND role='admin' ORDER BY user_id LIMIT 1",[workspace])).rows[0]?.user_id;if(!actor)throw Error('No active workspace administrator');
  const profile=action==='enable'?'rag-v2':'legacy';await client.query('INSERT INTO workspace_rag_profiles(workspace_id,profile) VALUES($1,$2) ON CONFLICT(workspace_id) DO UPDATE SET profile=$2,revision=workspace_rag_profiles.revision+1,updated_at=now()',[workspace,profile]);await client.query("INSERT INTO platform_audit(id,workspace_id,actor_id,action,object_id,detail) VALUES($1,$2,$3,'rag.profile.switch',$2,$4::jsonb)",[randomUUID(),workspace,actor,JSON.stringify({from:expected,to:profile,operator:'local_authorized_maintenance',newRunsOnly:true})]);await client.query('COMMIT');console.log('Profile changed for new opted-in runs only; saved runs and formal generations retained.');
 }else throw Error('Usage: rag-profile.ts status | enable <workspace> legacy | disable <workspace> rag-v2');
}catch(error){await client.query('ROLLBACK');throw error;}finally{await client.end();}
