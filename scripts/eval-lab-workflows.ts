import {answerOperations} from '../apps/server/src/knowledge/answer-operations.ts';
import {asksForCatalog} from '../apps/server/src/knowledge/catalog-answer.ts';
import assert from 'node:assert/strict';
import {seedLegacyCitations} from './fixtures/lab/legacy-citations.ts';
import {checkUploadedDocument} from './fixtures/lab/upload-chat.ts';
import {randomUUID,createHash} from 'node:crypto';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {Client} from 'pg';
import type {AuthUser,ChatTurnResult,QuickChatStreamEvent} from '@knowpilot/shared';
import {createApp} from '../apps/server/src/app.ts';
import {loadConfig} from '../apps/server/src/config.ts';
import {PgDatabase} from '../apps/server/src/db/pg-database.ts';
import {migratePlatform} from '../apps/server/src/db/platform-migrate.ts';
import {LEGACY_POSTGRES_SCHEMA} from '../apps/server/src/db/legacy-postgres-schema.ts';
import {applyLegacyBehavior} from '../apps/server/src/db/legacy-migrate.ts';
import {applyPlatformUpgrades} from '../apps/server/src/db/platform-upgrades.ts';
import {asWorkspaceUser} from '../apps/server/src/db/application.ts';
import {createSession,SESSION_COOKIE} from '../apps/server/src/auth/session.ts';
import {createLabModels} from '../apps/server/src/agent/models.ts';
import {createSubmission,createSubmissionRound} from '../apps/server/src/submissions/repo.ts';
import {IndexWorker} from '../apps/server/src/indexing/worker.ts';
import {KnowledgeVectorIndex} from '../apps/server/src/indexing/qdrant.ts';
import {stageSourceVersion} from '../apps/server/src/indexing/sources.ts';

// Synthetic cases with distinct expected fields. New, empty, random database and Qdrant namespace.
const suffix=randomUUID().replaceAll('-',''), database='kp_eval_'+suffix;
const pgOptions=JSON.parse(await readFile(process.env.KNOWPILOT_PG_TEST_OWNER_FILE??'data/services/postgres.json','utf8'));
const appOptions=JSON.parse(await readFile(process.env.KNOWPILOT_PG_TEST_APP_FILE??'data/services/postgres-app.json','utf8'));
const control=new Client(pgOptions),schema=new Client({...pgOptions,database});
await control.connect();await control.query('CREATE DATABASE '+database);
const folder=resolve('tmp/eval/lab-workflows-'+suffix);await mkdir(folder,{recursive:true});
const workspace='eval-'+suffix, db=new PgDatabase({...appOptions,database});
const vectors=new KnowledgeVectorIndex(process.env.QDRANT_URL??'http://127.0.0.1:16333',{key:'fixture-bm25-only',dimensions:4},'kp_eval_'+suffix);
const config={...loadConfig(),dbPath:join(folder,'anchor.sqlite'),embedModelDir:join(folder,'no-embeddings'),rerankEnabled:false,deepseekApiKey:undefined};
const actor:AuthUser={id:'owner',role:'admin',username:'owner',groupId:null,displayName:'合成管理员'};
const peer:AuthUser={...actor,id:'peer',username:'peer',role:'member'};
const under=<T>(fn:()=>Promise<T>)=>asWorkspaceUser(db,actor,workspace,fn);
const now='2026-03-01T00:00:00.000Z';
const dimensions=[
  ['Aurora','图片分辨率','600 dpi'],['Birch','数据格式','TSV'],['Cedar','附件命名','项目代号加日期'],
  ['Delta','利益声明','独立成页'],['Elm','作者校对','第一作者签名'],['Fjord','附录上限','四页'],
  ['Grove','复现实验','三组随机种子'],['Harbor','摘要长度','二百词'],['Iris','图表语言','中英双语'],['Juniper','归档目录','R2 目录'],
] as const;
type Mode='documents'|'unified';
type Result={mode:Mode;group:string;question:string;expectation:string;pass:boolean;ms:number;citationChecks:number;citationsSupported:number;operations:Record<string,number>;error?:string};
const results:Result[]=[];
let mode:Mode='unified', current:Result|undefined;
const observed=(value:unknown)=>{if(current&&typeof value==='string')current.operations[value]=(current.operations[value]??0)+1;};
answerOperations.subscribe(observed);
async function check(group:string,question:string,expectation:string,execute:()=>Promise<void>){
  for(const variant of ['documents','unified'] as const){
    mode=variant;current={mode,group,question,expectation,pass:false,ms:0,citationChecks:0,citationsSupported:0,operations:{}};
    const start=performance.now();
    try{await execute();current.pass=true;}
    catch(error){current.error=String(error);}
    current.ms=Math.round(performance.now()-start);results.push(current);current=undefined;
  }
}
try{
  await schema.connect();await migratePlatform(schema);
  await schema.query('BEGIN');await schema.query(LEGACY_POSTGRES_SCHEMA);await applyLegacyBehavior(schema);
  await schema.query('INSERT INTO workspaces(id,name) VALUES($1,$1)',[workspace]);
  for(const user of [actor,peer]){
    await schema.query("INSERT INTO users(id,username,display_name,password_hash,role,status,created_at,updated_at) VALUES($1,$1,$1,'disabled-test',$2,'active',$3,$3)",[user.id,user.role,now]);
    await schema.query('INSERT INTO workspace_memberships(workspace_id,user_id,role) VALUES($1,$2,$3)',[workspace,user.id,user.role]);
    await schema.query('INSERT INTO legacy_workspace_mapping(user_id,workspace_id) VALUES($1,$2)',[user.id,workspace]);
  }
  const legacy=await seedLegacyCitations(schema,workspace,actor.id);
  await applyPlatformUpgrades(schema);
  await schema.query(`GRANT USAGE ON SCHEMA public,knowpilot TO knowpilot_app;
    GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public TO knowpilot_app;
    GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA knowpilot TO knowpilot_app;
    GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA public TO knowpilot_app;`);
  await schema.query('COMMIT');
  const models=createLabModels();models.streamSimple=()=>{throw Error('This offline suite must not call a model');};
  const app=await createApp({db,config,models,schemaVersion:61,startedAt:Date.now()});
  const token=async(user:AuthUser)=>(await createSession(db,{userId:user.id,now:new Date(),idleDays:1,maxDays:1,ip:null,userAgent:'lab-eval'})).token;
  const sessions={owner:await token(actor),peer:await token(peer)};
  const req=(path:string,method='GET',body?:unknown,asPeer=false,accept='application/json')=>app.request('/api/v2'+path,{
    method,headers:{cookie:SESSION_COOKIE+'='+sessions[asPeer?'peer':'owner'],'x-knowpilot-workspace':workspace,'x-knowpilot-protocol':'2','content-type':'application/json',accept},
    ...(body!==undefined&&{body:JSON.stringify(body)}),
  });
  async function expectOK(path:string,method='GET',body?:unknown){
    const r=await req(path,method,body),data=await r.json();assert.equal(r.status,200,JSON.stringify(data));return data;
  }
  async function checkInventory(query:string,asPeer=false) {
    const page=await (await req('/sources?page=1&kind=document&limit=10','GET',undefined,asPeer)).json();
    const response=await req('/chat/resolve','POST',{query,requestId:randomUUID()},asPeer);
    assert.equal(response.status,200);
    const turn=await response.json() as ChatTurnResult;
    assert.equal(turn.answer.catalog?.total,page.total);
    assert.deepEqual(turn.answer.catalog?.items.map(item=>[item.sourceId,item.title]),
      page.sources.map((item:{id:string;title:string})=>[item.id,item.title]));
    assert.deepEqual(turn.answer.citations,[]);
    assert.deepEqual(turn.answer.diagnostics,[]);
    return turn;
  }
  const emptyInventory=await checkInventory('现在资料库有什么内容',true);
  assert.equal(emptyInventory.answer.catalog?.total,0);
  for(const question of ['目前有哪些资料？','资料库里面有多少份文件？','查看文档清单','知识库里的内容有哪些']){
    assert.ok(asksForCatalog(question),question);
  }
  for(const question of ['投稿前需要哪些资料？','资料库有哪些关于遥感的论文？','这份文档有什么内容？']){
    assert.ok(!asksForCatalog(question),question);
  }
  for(const {source,body} of legacy){
    const input={version:2,source,history:true};
    const restored=await expectOK('/sources/read','POST',input);assert.equal(restored.body,body);
    assert.equal((await req('/sources/read','POST',input,true)).status,404);
    for(const wrong of [{...source,contentHash:'0'.repeat(64)},{...source,revision:'3'},
      {...source,locator:source.kind==='wiki'?{sectionId:'other'}:{answerPartId:'other'}}]){
      assert.equal((await req('/sources/read','POST',{...input,source:wrong})).status,404);
    }
  }
  const visibleDocumentIds:string[]=[];
  async function ask(query:string,opts:{threadId?:string;sourceIds?:string[]}={}):Promise<ChatTurnResult>{
    const result=await expectOK('/chat/resolve','POST',{query,...opts,...(mode==='documents'&&!opts.sourceIds&&{sourceIds:visibleDocumentIds}),requestId:randomUUID()}) as ChatTurnResult;
    for(const cite of result.answer.citations){
      const read=await req('/sources/read','POST',{version:2,source:cite.source});
      current!.citationChecks++;
      if(read.ok&&(await read.json()).body.includes(cite.excerpt))current!.citationsSupported++;
      else throw Error('Citation does not resolve to the expected source excerpt');
    }
    return result;
  }
  const worker=new IndexWorker(db,config,{vectors});
  for(const [i,[name,topic,value]] of dimensions.entries()){
    const sourceId='rule-'+i,title=name+'项目返修制度',rawBody=name+' '+topic+'必须满足'+value+'。',part='chunk-'+i;
    const submission=await under(()=>createSubmission(db,{title:name+'项目',journalName:'合成旧刊',journalField:undefined,status:'rejected',submittedAt:now,notes:null,userId:actor.id,algorithmAbbr:name},now));
    await under(()=>createSubmissionRound(db,submission.id,{journalName:'合成新刊',journalField:undefined,submittedOn:'2026-03-01',status:'under_review',statusSince:'2026-03-01',submissionNumber:'SIM-'+name,notes:null,userId:actor.id},now));
    await schema.query(`INSERT INTO documents(id,workspace_id,material,title,uploaded_by,status,created_at,content_hash)
      VALUES($1,$2,'rule',$3,$4,'ready',$5,$6)`,[sourceId,workspace,title,actor.id,now,createHash('sha256').update(rawBody).digest('hex')]);
    await under(()=>stageSourceVersion(db,{sourceId,kind:'document',title,body:rawBody,metadata:{},visibility:'private',modelKey:vectors.model.key,
      parts:[{id:part,recordKind:'document_chunk',body:rawBody,locator:{chunkId:part,page:1,sectionPath:[topic]},vector:new Float32Array([1,0,0,0]),vectorModel:vectors.model.key}]}));
    const job=await worker.claim();assert.ok(job);await worker.process(job);
    await expectOK('/submissions/'+submission.id+'/round-materials','POST',{roundNo:2,role:'rule',documentId:sourceId,revision:'1'});
    visibleDocumentIds.push(sourceId);
    const turns:Partial<Record<Mode,ChatTurnResult>>={};
    let q=name+' 的'+topic+'有什么要求？';
    await check('单资料',q,sourceId+' 原文含「'+value+'」',async()=>{
      const {answer}=await ask(q,{sourceIds:[sourceId]});assert.ok(answer.citations.some(c=>c.source.sourceId===sourceId&&c.excerpt.includes(value)));
    });
    q='稿件 '+name+' 的返修清单有哪些本轮要求？';
    await check('联合查询',q,'同时给出第二轮台账字段及本轮制度原句',async()=>{
      const turn=await ask(q);turns[mode]=turn;assert.ok(turn.answer.citations.some(c=>c.source.sourceId===submission.id&&c.excerpt.includes('第 2 轮')));
      assert.ok(turn.answer.citations.some(c=>c.source.sourceId===sourceId&&c.excerpt.includes(value)));
    });
    q='上一轮的返修材料呢？';
    await check('连续追问',q,'绑定 '+name+' 第一轮，排除第二轮登记的制度',async()=>{
      const turn=turns[mode];assert.ok(turn);const {answer}=await ask(q,{threadId:turn.threadId});assert.match(answer.text,/第 1 轮/);
      assert.ok(answer.citations.some(c=>c.source.sourceId===submission.id)&&answer.citations.every(c=>c.source.sourceId!==sourceId));
    });
    q='更新后核对 '+name+' 的旧投稿引用';
    await check('版本变化',q,'修改记录后，旧版本引用不可冒充当前记录',async()=>{
      const turn=turns[mode];assert.ok(turn);const citation=turn.answer.citations.find(c=>c.source.kind==='record')!;
      assert.ok(citation);await expectOK('/sources/read','POST',{version:2,source:citation.source});
      await schema.query("UPDATE submissions SET updated_at='2026-03-02T00:00:00Z' WHERE id=$1",[submission.id]);
      assert.equal((await req('/sources/read','POST',{version:2,source:citation.source})).status,404);
      const history=await expectOK('/chat/history/quick:'+turn.turnId);assert.ok(history.answer.diagnostics.includes('source_changed'));
    });
    q='稿件 '+name+' 已经提交了答复附件吗？';
    await check('缺证据',q,'未登记时列入需本人确认，不推断附件缺失或已交',async()=>{
      const {answer}=await ask(q);assert.match(answer.text,/需本人确认.*已交附件/u);assert.doesNotMatch(answer.text,/待补 ·|已登记提交/u);
    });
    q='其他成员能否看见 '+name+' 当前轮次的私人制度文档？';
    await check('权限',q,'有台账读权限的同组用户看不到私人资料或摘录',async()=>{
      const res=await req('/submissions/'+submission.id+'/revision-checklist','GET',undefined,true);
      assert.equal(res.status,200);const result=await res.json();assert.ok(!JSON.stringify(result).includes(value));
      const docRef=turns.unified?.answer.citations.find(c=>c.source.sourceId===sourceId)?.source;assert.ok(docRef);
      assert.equal((await req('/sources/read','POST',{version:2,source:docRef},true)).status,404);
    });
  }
  const period=(id:string,values:object)=>expectOK('/sources/'+id+'/rule-period','PUT',{startsOn:null,endsOn:null,appliesTo:'合成范围',replacesSourceId:null,expectedRevision:0,...values});
  await period('rule-0',{startsOn:'2024-01-01',endsOn:'2028-12-31'});
  await period('rule-1',{startsOn:'2025-01-01',replacesSourceId:'rule-0'});
  const find=async(query:string,sourceIds?:string[])=>(await expectOK('/retrieval','POST',{version:2,query,workspaceId:workspace,limit:20,requestedStrategy:'keyword',...(sourceIds&&{sourceIds})})).hits as {source:{sourceId:string}}[];
  const has=(hits:{source:{sourceId:string}}[],id:string)=>hits.some(h=>h.source.sourceId===id);
  assert.ok(has(await find('2024年12月31日 Aurora 图片分辨率'),'rule-0'));
  assert.ok(!has(await find('2025-01-01 Aurora 图片分辨率'),'rule-0'));
  assert.ok(!has(await find('2024-12-31 Birch 数据格式'),'rule-1'));
  assert.ok(has(await find('2025-01-01 Birch 数据格式'),'rule-1'));
  assert.ok(has(await find('2026-01-01 Aurora 图片分辨率',['rule-0']),'rule-0'));
  const reader=await expectOK('/sources/rule-0');assert.match(reader.source.ruleStatus,/替代制度/);
  const update={startsOn:'2025-01-01',endsOn:null,appliesTo:'合成范围',replacesSourceId:'rule-1',expectedRevision:1};
  assert.equal((await req('/sources/rule-0/rule-period','PUT',update)).status,400);
  assert.equal((await req('/sources/rule-0/rule-period','PUT',update,true)).status,404);
  assert.equal((await req('/sources/rule-1/rule-period','PUT',{...update,replacesSourceId:null,expectedRevision:0})).status,409);
  const papers:string[]=[];
  for(const [i,label] of ['Quartz','Topaz','Agate','Amber'].entries()){
    const id='study-'+i,title=label+' 研究',method=label+' 方法采用两阶段拟合。',data='数据集包含 '+(93+i)+' 个公开样本。';
    const texts=[...Array.from({length:i===0?30:1},(_,j)=>'研究背景第 '+(j+1)+' 部分。'),method,data,i===3?'本文未报告结果。':label+' 结果准确率为 '+(80+i)+'%。'];
    const body=texts.join('\n');
    await schema.query(`INSERT INTO documents(id,workspace_id,material,title,uploaded_by,status,created_at,content_hash)
      VALUES($1,$2,'paper',$3,$4,'ready',$5,$6)`,[id,workspace,title,actor.id,now,createHash('sha256').update(body).digest('hex')]);
    await under(()=>stageSourceVersion(db,{sourceId:id,kind:'document',title,body,metadata:{},visibility:'private',modelKey:vectors.model.key,
      parts:texts.map((text,n)=>({id:id+'-'+n,recordKind:'document_chunk',body:text,locator:{chunkId:id+'-'+n,page:n+1,sectionPath:[]},vector:new Float32Array([1,0,0,0]),vectorModel:vectors.model.key}))}));
    const job=await worker.claim();assert.ok(job);await worker.process(job);papers.push(id);
  }
  const compared=await expectOK('/chat/resolve','POST',{query:'比较所选论文的方法、数据和结果。',sourceIds:papers,requestId:randomUUID()}) as ChatTurnResult;
  assert.equal(compared.answer.catalog,undefined);
  const inventory=await checkInventory('现在资料库有什么内容');
  assert.ok(inventory.answer.catalog!.items.length>0);
  async function checkStream(query:string,expectedStep:string) {
    const request={requestId:randomUUID(),query};
    const streamed=await req('/chat/resolve','POST',request,false,'text/event-stream');
    assert.match(streamed.headers.get('content-type')??'',/text\/event-stream/);
    const events=(await streamed.text()).split('\n').filter(line=>line.startsWith('data:'))
      .map(line=>JSON.parse(line.slice(5)) as QuickChatStreamEvent);
    assert.equal(events[0]?.type,'status');
    assert.ok(events.some(e=>e.type==='status' && e.stepId===expectedStep && e.durationMs===undefined));
    const terminal=events.at(-1);
    assert.ok(terminal?.type==='verified_final');
    const answer=terminal.result.answer, timing=answer.timing!;
    assert.ok(timing.steps.some(step=>step.stepId===expectedStep && step.durationMs>=0));
    assert.equal(events.filter(e=>e.type==='status' && e.durationMs!==undefined).length,timing.steps.length);
    assert.equal(events.filter(e=>e.type==='draft_delta').map(e=>e.delta).join('').trim(),answer.text.trim());
    const history=await expectOK('/chat/history/quick:'+terminal.result.turnId);
    assert.deepEqual(history.answer.timing,timing);
    assert.equal((await expectOK('/chat/resolve','POST',request)).turnId,terminal.result.turnId);
  }
  await checkStream('现在资料库有什么内容','catalog');
  await checkStream('Topaz 研究使用了什么实验方法？','evidence');
  const peerInventory=await checkInventory('知识库里有哪些文档？',true);
  assert.ok(peerInventory.answer.catalog!.items.every(item=>!papers.includes(item.sourceId)));
  assert.equal(compared.answer.paperComparison?.length,4);
  const named={query:'对比《Topaz 研究》和《Quartz 研究》的结果。'};
  const namedTurn=await expectOK('/chat/resolve','POST',{...named,requestId:randomUUID()}) as ChatTurnResult;
  assert.deepEqual(namedTurn.answer.paperComparison?.map(row=>namedTurn.answer.citations[row.sourceCitation]!.source.sourceId),[papers[1],papers[0]]);
  const nextTopic=await expectOK('/chat/resolve','POST',{query:'继续看看归档要求。',threadId:namedTurn.threadId,requestId:randomUUID()}) as ChatTurnResult;
  assert.equal(nextTopic.answer.paperComparison,undefined);
  const privateTitles=await req('/chat/resolve','POST',{...named,requestId:randomUUID()},true);
  assert.equal(privateTitles.status,200);
  const privateAnswer=(await privateTitles.json() as ChatTurnResult).answer;
  assert.equal(privateAnswer.paperComparison,undefined);
  assert.ok(privateAnswer.citations.every(c=>!papers.includes(c.source.sourceId)));
  await schema.query('UPDATE platform_sources SET title=$1 WHERE id=$2',['Quartz 研究',papers[2]]);
  const ambiguous=await expectOK('/chat/resolve','POST',{...named,requestId:randomUUID()}) as ChatTurnResult;
  assert.equal(ambiguous.answer.paperComparison,undefined);
  await schema.query('UPDATE platform_sources SET title=$1 WHERE id=$2',['Agate 研究',papers[2]]);
  // A legacy document-only turn supplies conversational context, never an implicit scope.
  const followUp=await expectOK('/chat/resolve','POST',{threadId:compared.threadId,requestId:randomUUID(),query:'还有哪些稿件 Aurora 的返修要求？'}) as ChatTurnResult;
  assert.equal(followUp.threadId,compared.threadId);
  assert.ok(followUp.answer.citations.some(c=>c.source.kind==='record'&&c.source.locator.recordType==='M-SUBMIT'));
  assert.ok(followUp.answer.citations.some(c=>c.source.sourceId==='rule-0'));
  for(const [i,row] of compared.answer.paperComparison!.entries()){
    assert.equal(compared.answer.citations[row.sourceCitation]!.source.sourceId,papers[i]);assert.ok(row.cells[0]!==null&&row.cells[1]!==null);
    assert.equal(row.cells[2]===null,i===3);
    for(const n of row.cells){if(n==null)continue;const cite=compared.answer.citations[n]!;
      assert.equal(cite.source.sourceId,papers[i]);const reopened=await expectOK('/sources/read','POST',{source:cite.source,version:2});
      assert.ok(reopened.body.includes(cite.excerpt));}
  }
  assert.equal((await req('/chat/resolve','POST',{query:'比较这两篇论文',sourceIds:papers.slice(0,2),requestId:randomUUID()},true)).status,404);
  await schema.query("UPDATE platform_sources SET visibility='workspace' WHERE id=ANY($1::text[])",[papers]);
  const sharedInventory=await checkInventory('列一下资料库中的资料',true);
  assert.ok(sharedInventory.answer.catalog?.items.some(item=>item.sourceId===papers[1]));
  const shared=await req('/chat/resolve','POST',{query:'比较这两篇论文',sourceIds:papers.slice(0,2),requestId:randomUUID()},true);
  assert.equal(shared.status,200);const sharedTurn=await shared.json() as ChatTurnResult;assert.equal(sharedTurn.answer.paperComparison?.length,2);
  await schema.query("UPDATE platform_sources SET state='withdrawn' WHERE id=$1",[papers[1]]);
  const inventoryHistory=await (await req('/chat/history/quick:'+sharedInventory.turnId,'GET',undefined,true)).json();
  assert.equal(inventoryHistory.answer.catalog.total,sharedInventory.answer.catalog!.total-1);
  assert.ok(!JSON.stringify(inventoryHistory.answer).includes('Topaz'));
  const historical=await expectOK('/chat/history/quick:'+compared.turnId);assert.ok(historical.answer.diagnostics.includes('historical_version'));
  const redacted=await (await req('/chat/history/quick:'+sharedTurn.turnId,'GET',undefined,true)).json();
  assert.ok(redacted.answer.diagnostics.includes('source_changed'));assert.equal(redacted.answer.paperComparison,undefined);
  assert.equal((await req('/chat/resolve','POST',{query:'对照两篇论文',sourceIds:papers.slice(0,2),requestId:randomUUID()})).status,404);
  assert.equal(results.length,120);
  const summary=(variant:Mode)=>{
    const cases=results.filter(r=>r.mode===variant),times=cases.map(r=>r.ms).sort((a,b)=>a-b);
    const operations:Record<string,number>={};
    for(const c of cases)for(const [k,n] of Object.entries(c.operations))operations[k]=(operations[k]??0)+n;
    const groups=Object.fromEntries([...new Set(cases.map(c=>c.group))].map(group=>[group,cases.filter(c=>c.group===group&&c.pass).length]));
    return {passed:cases.filter(c=>c.pass).length,total:cases.length,groups,p95Ms:times[Math.ceil(.95*times.length)-1],operations,
      toolsTotal:Object.values(operations).reduce((a,b)=>a+b,0),citationChecks:cases.reduce((n,c)=>n+c.citationChecks,0),citationsSupported:cases.reduce((n,c)=>n+c.citationsSupported,0)};
  };
  const unified=summary('unified'),documents=summary('documents');
  const upload=await checkUploadedDocument(db,workspace,sessions.owner,folder);
  const data={dataset:'synthetic-lab-workflows-v1',questions:60,upload,additionalChecks:['HTTP multipart TXT upload, background parse and index, scoped chat, citation and original bytes','legacy Wiki and FAQ citation resolution and denial','rule applicability and supersession','four-paper comparison, missing results, long paper, revocation and history redaction','exact named-paper comparison, ambiguous and inaccessible titles, unscoped follow-up across documents and ledger'],baseline:'identical visible document corpus, document-only search scope',externalModelCalls:0,unified,documents,
    scope:'Actual HTTP/PG/Qdrant, keyword retrieval, synthetic records, no model inference. Each pass checks the expected artifact or field. P95 measures full case incl. HTTP source rechecks. toolsTotal counts executed host retrieval/reader/ledger/checklist operations; UI-only source-read requests are counted separately.',results};
  await writeFile(join(folder,'results.json'),JSON.stringify(data,null,2));console.log(JSON.stringify({unified,documents,upload,file:join(folder,'results.json')}));
  if(unified.passed!==60){console.error(results.filter(r=>r.mode==='unified'&&!r.pass).slice(0,6));process.exitCode=1;}
}finally{
  answerOperations.unsubscribe(observed);
  try{const collection=vectors.collection(workspace);if((await vectors.client.collectionExists(collection)).exists)await vectors.client.deleteCollection(collection);}
  finally{await db.close();await schema.end();try{await control.query('DROP DATABASE '+database+' WITH (FORCE)');}finally{await control.end();}}
}
