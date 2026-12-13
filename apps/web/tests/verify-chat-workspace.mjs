import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {once,EventEmitter} from 'node:events';
import {mkdir,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {preview} from 'vite';

const runner=process.env.KP_UI_PLAYWRIGHT;
assert(runner,'Set KP_UI_PLAYWRIGHT to the installed Playwright index.mjs.');
const {chromium}=await import(pathToFileURL(resolve(runner)).href);
const output=resolve('tmp/ui/compact-research');
await mkdir(output,{recursive:true});
const quote='原始实验数据应完整保留，禁止直接覆盖。';
const body='实验数据应按项目统一管理，并记录责任人、日期与样本编号。\n\n'+quote+'处理结果须记录所用脚本、参数和版本。\n\n共享资料应设置访问权限，交接时保留归档记录。';
const summaries=[['document','实验室数据管理规范'],['document','实验数据归档指南'],['document','数据备份流程']].map(([kind,title],n)=>({id:'fixture-source-'+n,workspaceId:'fixture-lab',kind,title,revision:'1',state:'published',visibility:'workspace',indexState:'ready',grounded:true,canEdit:true,updatedAt:'2026-12-06T00:00:00Z'}));
const citations=summaries.map(s=>({source:{kind:s.kind,sourceId:s.id,workspaceId:s.workspaceId,revision:'1',contentHash:'a'.repeat(64),locator:{page:3,chunkId:'fixture-chunk',sectionPath:['数据管理']}},title:s.title,excerpt:quote,verification:'excerpt_matched'}));
const document={id:summaries[0].id,title:summaries[0].title,material:'sop',fileName:'fixture.txt'};
const documentChunks=body.split('\n\n').map((text,n)=>({id:n===1?'fixture-chunk':'context-'+n,ordinal:n,text,page:3,sectionPath:['数据管理']}));
const researchCitation={id:'E1',sourceType:'document',documentId:document.id,documentTitle:document.title,material:'sop',page:3,sectionPath:['数据管理'],chunkId:'fixture-chunk',sourceVersion:'1',score:1,excerpt:documentChunks[1].text,quote,originalChars:documentChunks[1].text.length};
const answer={version:2,mode:'evidence_only',text:'建议统一命名，并将原始数据、处理结果和分析记录分层保存。\n\n## 1. 统一命名\n\n推荐格式：项目简称_日期_样本编号_版本。\n\n## 2. 分层归档\n\n| 目录 | 保存内容 | 维护要求 |\n| --- | --- | --- |\n| raw/ | 原始实验数据 | 只读保留 |\n| processed/ | 处理结果 | 关联脚本与版本 |\n| notes/ | 分析记录 | 记录参数与结论 |\n\n## 3. 定期备份\n\n定期同步工作目录，并检查备份能否恢复。共享资料按课题组权限访问。',citations,originRootCount:1,diagnostics:[]};
const history={id:'quick:fixture-turn',originalId:'fixture-turn',kind:'quick',question:'实验数据备份与恢复',preview:'合成界面验收记录',status:'completed',createdAt:'2026-12-05T00:00:00Z',threadId:'fixture-thread'};
const writes=[];const reads=[];const events=new EventEmitter();let revoked=false;let held;let generationConfirmed=false;let generationScope=[];
const sessionRuns=new Map(),sessionThreads=[];
const notes=[{id:'fixture-note',title:'归档方法笔记',body:'## 讨论要点\n\n保留原始数据和参数记录。[第1轮 · E1]',tags:['归档'],runs:[],revision:1,createdAt:'2026-12-06T00:00:00Z',updatedAt:'2026-12-06T00:00:00Z'}];
const json=(res,data,status=200)=>res.writeHead(status,{'content-type':'application/json'}).end(JSON.stringify(data));
const server=createServer(async(req,res)=>{
 const chunks=[];for await(const chunk of req)chunks.push(chunk);
 const path=new URL(req.url,'http://127.0.0.1:4419').pathname;
 const input=chunks.length?JSON.parse(Buffer.concat(chunks).toString()):{};
 if(req.method!=='GET')writes.push({path,method:req.method,input});
 else reads.push(path);
 const sessionAsk=path.match(/^\/api\/v1\/research-sessions\/([^/]+)\/ask$/u);
 if(sessionAsk){
  assert.equal(input.consentConfirmed,true);
  const thread=sessionAsk[1],topicId='session-'+thread;
  sessionThreads.push(thread);
  const run={id:'run-'+thread,question:input.question,status:'running',revision:1,
    started_at:new Date().toISOString(),response:null};
  sessionRuns.set(topicId,run);
  return json(res,{id:run.id,topicId,status:'admitted'},202);
 }
 const sessionHistory=path.match(/^\/api\/v1\/research-topics\/([^/]+)\/history$/u);
 if(sessionHistory){
  const run=sessionRuns.get(sessionHistory[1]);
  return json(res,{items:run?[run]:[],nextOffset:null});
 }
 const action=path.match(/^\/api\/v1\/research-runs\/(run-[^/]+)\/(pause|resume|cancel)$/u);
 if(action){
  const run=[...sessionRuns.values()].find(item=>item.id===action[1]);
  assert.ok(run);
  if(action[2]==='resume')assert.equal(input.consentConfirmed,true);
  run.status={pause:'paused',resume:'running',cancel:'cancelled'}[action[2]];run.revision++;
  return json(res,{id:run.id,status:run.status});
 }
 if(path==='/api/v2/chat/history/research%3Ahistorical'){
  const stored=response('旧研究记录');stored.runId='historical';
  return json(res,{kind:'research',topicId:'legacy-scope',runId:'historical',response:stored,status:'completed'});
 }
 if(path==='/api/v1/research-notes'&&req.method==='POST'){const note={...notes[0],...input,id:'fixture-saved-note'};notes.unshift(note);return json(res,note);}
 if(path==='/api/v1/research-notes')return json(res,{items:notes,nextOffset:null});
 if(path.startsWith('/api/v1/research-notes/'))return json(res,notes.find(note=>path.endsWith('/'+note.id)));
 if(path==='/api/v1/ask/stream'){res.writeHead(200,{'content-type':'text/event-stream','cache-control':'no-cache'});res.flushHeaders();held=res;events.emit('stream',{res,question:input.question});return;}
 if(path==='/api/v1/auth/me')return json(res,{user:{id:'wide-fixture',username:'fixture',displayName:'合成验收',role:'admin',groupId:null},permissions:['chat.use','knowledge.read','material.upload','material.manage','knowledge.review']});
 if(path==='/api/v2/workspaces')return json(res,{version:2,workspaces:[{id:'fixture-lab',name:'本实验室',role:'admin',status:'active',revision:1}]});
 if(path==='/api/v2/sources')return json(res,{version:2,sources:summaries,total:3});
 if(path==='/api/v1/documents/'+document.id+'/file')return res.writeHead(200,{'content-type':'text/plain;charset=utf-8'}).end(body);
 if(path==='/api/v1/chunks/fixture-chunk')return revoked?json(res,{error:{code:'permission_denied',title:'已撤权',message:'无权读取此来源',retryable:false,requestId:'fixture'}},403):json(res,{document,chunk:documentChunks[1],siblings:documentChunks,sourceVersion:'1',readingContext:{scope:'page',complete:true,totalChunks:3}});
 if(path==='/api/v2/chat/history'){
  const grouped=new URL(req.url,'http://127.0.0.1:4419').searchParams.get('view')==='groups';
  const group={id:'thread:'+history.threadId,title:history.question,kind:'quick',count:1,latestId:history.id,latestAt:history.createdAt};
  return json(res,{version:2,items:grouped?[group]:[history],hasMore:false});
 }
 if(path.startsWith('/api/v2/chat/history/'))return json(res,{kind:'quick',question:history.question,threadId:'fixture-thread',turnId:'fixture-turn',answer,sourceIds:null,conditions:[],status:'completed'});
 if(path==='/api/v2/chat/resolve')return json(res,{threadId:input.threadId??'fixture-thread',turnId:'fixture-turn',answer:{...answer,citations:input.sourceIds?citations.filter(c=>input.sourceIds.includes(c.source.sourceId)):citations}});
 if(path==='/api/v2/generation/preview'){generationScope=input.sourceIds;return json(res,{consentId:'fixture-consent',destination:'模拟供应商',modelId:'fixture-research-model',sources:summaries.filter(s=>input.sourceIds.includes(s.id)).map(s=>({title:s.title,revision:1,characters:body.length})),maxRequests:2,maxTokens:24000,notice:'合成授权预览，不会调用真实模型。'});}
 if(path==='/api/v2/generation/confirm'){generationConfirmed=true;return json(res,{jobId:'fixture-generation-job'});}
 if(path==='/api/v2/knowledge-jobs/fixture-generation-job')return json(res,{job:{id:'fixture-generation-job',kind:'answer',status:'completed',progress:100,result:{...answer,mode:'rag',text:'已按所选文档完成分析。'}}});
 if(path==='/api/v2/knowledge-jobs')return json(res,{jobs:generationConfirmed?[{id:'fixture-generation-job',kind:'answer',status:'completed',progress:1,result:{...answer,mode:'rag',text:'已按所选文档完成分析。',citations:citations.filter(c=>generationScope.includes(c.source.sourceId))}}]:[]});
 if(path.startsWith('/api/v2/chat/turns/')&&path.endsWith('/generation'))return json(res,{turnId:'fixture-generation-turn',threadId:'fixture-thread'});
 if(path==='/api/v2/sources/read'){
  const citation=citations.find(c=>c.source.sourceId===input.source?.sourceId);
  return revoked||!citation?json(res,{error:{code:'permission_denied',title:'已撤权',message:'无权读取此来源',retryable:false,requestId:'fixture'}},403):json(res,{version:2,source:citation.source,title:citation.title,body,metadata:{}});
 }
 const selected=summaries.find(s=>path==='/api/v2/sources/'+s.id);
 if(selected)return json(res,{version:2,source:{...selected,body,revision:1,currentRevision:1,contentHash:'a'.repeat(64),metadata:{fileName:'fixture.txt'}}});
 if(path.endsWith('/versions'))return json(res,{version:2,versions:[{revision:1}]});
 if(path.endsWith('/dependencies'))return json(res,{version:2,sources:[]});
 if(path==='/api/v1/documents')return json(res,{items:[{...summaries[0],id:'fixture-source-0',material:'sop',chunkCount:3,fileName:'fixture.txt'}],total:1});
 return json(res,{version:2,items:[],jobs:[],sources:[],hasMore:false,nextOffset:null});
});

class ResearchWorkspaceView {
 constructor(page){this.page=page;}
 get question(){return this.page.getByRole('textbox',{name:/^(你想查找或分析什么？|继续分析)$/});}
 get start(){return this.page.getByRole('button',{name:/^(开始分析|继续分析)$/});}
 async screenshot(name){await this.page.screenshot({path:resolve(output,name+'.png'),fullPage:true});}
 async assertPrimary(){
  await this.question.waitFor();
  assert.equal(await this.page.getByRole('navigation',{name:'问答方式',exact:true}).count(),0);
  assert.equal(await this.page.getByRole('button',{name:'查找依据',exact:true}).count(),0);
  assert.equal(await this.page.locator('.chat-workspace > .source-reader,.evidence-reader-dock,.ask-evidence-reader').count(),0);
 }
 async send(question){const incoming=once(events,'stream');await this.question.fill(question);await this.question.press('Enter');return (await incoming)[0];}
}

const draft='## 初步建议\n\n建议按项目归档，关联责任人、版本和处理记录。\n\n## 两种方式的比较\n\n| 比较项 | 按人员归档 | 按项目归档 |\n| --- | --- | --- |\n| 共享协作 | 交接时额外整理 | 项目资料集中管理 |\n| 历史追溯 | 依赖个人记录 | 关联项目与版本 |\n\n## 实施顺序\n\n1. 建立统一目录与命名规则。\n2. 保留原始数据和处理参数。\n3. 设置权限与备份检查。\n\n草稿收尾：以上仅为合成验收内容。';
const finalText='建议按项目归档，并完整保留原始实验数据；处理结果关联脚本、参数与版本。[E1]\n\n这样可以在共享和交接时追溯处理过程。';
const response=question=>({runId:'fixture-research',question,answer:{answer:finalText,citations:[researchCitation],evidenceGaps:[],limits:[],confidenceNotes:[],conflicts:[],warnings:[],verification:{status:'not_checked',claims:[],counts:{}},usage:{inputTokens:0,outputTokens:0,cacheReadTokens:0,cacheWriteTokens:0,costUsd:0},rounds:1,durationMs:100},delivery:{status:'verified',stopReason:'completed',evidenceCount:1,contextChars:body.length,verifiedClaimIds:[],unverifiedClaimIds:[]}});
let web,browser,page;const errors=[];const widths=[];
try {
 server.listen(4419,'127.0.0.1');await once(server,'listening');
 web=await preview({configFile:false,root:resolve('apps/web'),preview:{host:'127.0.0.1',port:4418,strictPort:true,proxy:{'/api':'http://127.0.0.1:4419'}}});
 browser=await chromium.launch({headless:true,executablePath:process.env.KP_UI_CHROME});
 page=await browser.newPage({viewport:{width:1920,height:1080},reducedMotion:'reduce'});page.setDefaultTimeout(12000);page.on('pageerror',error=>errors.push(error.message));
 const view=new ResearchWorkspaceView(page);
 await page.goto('http://127.0.0.1:4418/workbench');await view.assertPrimary();
 assert.deepEqual(await page.locator('.smart-chat-heading button, .smart-chat-heading a').allTextContents(),['新建会话']);
 assert.equal(await view.start.isDisabled(),true);await view.question.fill('比较两种数据归档方式，给出实施建议。');await view.question.press('Enter');assert.equal(writes.length,0);
 await view.question.press('Shift+Enter');assert.ok((await view.question.inputValue()).includes('\n'));assert.equal(writes.length,0);
 await view.question.dispatchEvent('keydown',{key:'Enter',code:'Enter',isComposing:true});assert.equal(writes.length,0);
 const consent=page.getByRole('checkbox',{name:'我已阅读并理解',exact:true});await consent.click();
 await page.getByText('DeepSeek · 云端已授权',{exact:true}).waitFor();assert.equal(await consent.count(),0);
 await page.getByRole('button',{name:'云端授权详情',exact:true}).click();await page.getByRole('dialog',{name:'云端授权',exact:true}).waitFor();await page.getByRole('button',{name:'撤销授权',exact:true}).click();await consent.waitFor();assert.equal(await view.start.isDisabled(),true);await view.question.press('Enter');assert.equal(writes.length,0);await consent.click();
 assert.equal(await page.getByRole('combobox',{name:'科研主题',exact:true}).count(),0);
 assert.equal(reads.filter(path=>path.startsWith('/api/v1/research-notes')).length,0);
 await view.question.dispatchEvent('keydown',{key:'Enter',code:'Enter',isComposing:true});
 await view.question.dispatchEvent('keydown',{key:'Enter',code:'Enter',keyCode:229});
 await view.question.dispatchEvent('keydown',{key:'Enter',code:'Enter',repeat:true});assert.equal(writes.length,0);
 await view.screenshot('01-unified-question');
 const {res,question}=await view.send('请说明实验数据归档流程。');assert.equal(writes.filter(call=>call.path==='/api/v1/ask/stream').length,1);
 await view.question.fill('运行中不要重复发送');await view.question.press('Enter');assert.equal(writes.filter(call=>call.path==='/api/v1/ask/stream').length,1);
 const steps=[{order:0,phase:'understanding',atMs:0,state:'done',durationMs:20},{order:1,phase:'retrieval',atMs:20,state:'done',durationMs:40,source:'documents'},{order:2,phase:'generation',atMs:60,state:'running'}];
 for(const step of steps)res.write('event: status\ndata: '+JSON.stringify({type:'status',phase:step.phase,state:step.state==='done'?'end':'start',message:'正在整理回答',process:{version:1,step,counts:{documents:1,pooled:3}}})+'\n\n');
 await page.getByText('检索 0.04 秒',{exact:true}).waitFor();
 const timingPosition=await page.getByText('检索 0.04 秒',{exact:true}).boundingBox();assert.ok(timingPosition?.height>0);
 res.write('event: draft_delta\ndata: '+JSON.stringify({type:'draft_delta',text:draft})+'\n\n');
 await page.getByText('草稿收尾：以上仅为合成验收内容。',{exact:true}).waitFor();assert.equal(await page.getByRole('list',{name:'研究执行步骤',exact:true}).getByRole('listitem').count(),3);
 const metrics=await page.locator('.ask-live-draft').evaluate(el=>{const p=el.querySelector('.answer-body');const composer=document.querySelector('.research-composer-area');const content=document.querySelector('.research-content');return {paragraph:p.getBoundingClientRect().width,panel:el.closest('.card').getBoundingClientRect().width,font:parseFloat(getComputedStyle(p).fontSize),clipped:p.scrollHeight>p.clientHeight+1,questionAbove:composer.getBoundingClientRect().bottom<=content.getBoundingClientRect().top+1,defaultSourcePanels:document.querySelectorAll('.chat-workspace > .source-reader,.evidence-reader-dock,.ask-evidence-reader').length};});
 assert(metrics.panel>=metrics.paragraph);assert(metrics.paragraph>300);assert.equal(metrics.font,17);assert.equal(metrics.clipped,false);assert.equal(metrics.questionAbove,true);assert.equal(metrics.defaultSourcePanels,0);
 assert.equal(await page.getByRole('button',{name:'新建会话',exact:true}).isDisabled(),true);await view.screenshot('02-search-and-analysis');
 res.write('event: verified_final\ndata: '+JSON.stringify({type:'verified_final',response:response(question)})+'\n\n');res.end();
 await page.getByRole('article',{name:'回答',exact:true}).waitFor();await page.getByRole('button',{name:'引用来源（1 份）',exact:true}).waitFor();await view.assertPrimary();await view.screenshot('03-answer-first');
 const evidenceButton=page.getByRole('button',{name:'引用来源（1 份）',exact:true});await evidenceButton.click();await page.getByRole('complementary',{name:'会话与资料'}).getByRole('button',{name:'源文档'}).waitFor();
 const citation=page.getByRole('link',{name:'来源 1：实验室数据管理规范',exact:true});await citation.click();await page.locator('.source-full-text mark').waitFor();assert.equal(await page.locator('.source-full-text mark').innerText(),quote);await view.screenshot('04-optional-original');
 await page.getByRole('button',{name:/^← 返回/}).click();revoked=true;await citation.click();await page.getByText('此证据不可读取，可能已失效或当前账号无权查看。',{exact:true}).waitFor();assert.equal(await page.locator('.document-reading-context').count(),0);await page.getByRole('button',{name:/^← 返回/}).click();revoked=false;
 for(const width of [1600,1280,360]){
  await page.setViewportSize({width,height:980});await view.screenshot('layout-'+width);
  const metric=await page.evaluate(()=>({viewport:innerWidth,width:document.querySelector('main').getBoundingClientRect().width,overflow:document.documentElement.scrollWidth>innerWidth+1,sourcePanels:document.querySelectorAll('.chat-workspace > .source-reader,.evidence-reader-dock,.ask-evidence-reader').length}));assert.equal(metric.overflow,false);assert.equal(metric.sourcePanels,0);widths.push(metric);
 }
 await page.getByRole('button',{name:'问答',exact:true}).click();await citation.click();await page.getByRole('complementary',{name:'会话与资料'}).waitFor();await page.locator('.source-full-text mark').waitFor();await page.keyboard.press('Escape');
 await page.setViewportSize({width:1920,height:1080});await page.getByRole('button',{name:'历史记录',exact:true}).click();await page.getByRole('button',{name:'全部历史',exact:true}).click();await page.getByRole('button',{name:/实验数据备份与恢复/}).click();await page.getByRole('link',{name:'从这轮继续研究',exact:true}).waitFor();
 const historyReferences=page.locator('.history-side-detail details').filter({has:page.getByText('引用位置（3 处）',{exact:true})});
 assert.equal(await historyReferences.getByRole('button').count(),0);
 await historyReferences.locator('summary').focus();await page.keyboard.press('Enter');
 assert.equal(await historyReferences.getByRole('button').count(),3);
 await page.goto('http://127.0.0.1:4418/workbench?turn=fixture-turn');
 await page.getByRole('article',{name:'本轮回答',exact:true}).waitFor();const resumed=page.getByRole('complementary',{name:'会话与资料'});await resumed.getByRole('button',{name:'当前会话',exact:true}).waitFor();
 const quickSources=page.getByRole('region',{name:'回答引用'});
 assert.equal(await quickSources.getByRole('button').count(),0);
 await quickSources.getByText('引用位置（3 处）',{exact:true}).click();
 assert.equal(await quickSources.getByRole('button').count(),3);
 await quickSources.getByTitle(summaries[0].title,{exact:true}).click();
 await resumed.locator('.source-full-text mark').first().waitFor();assert.equal(await resumed.locator('.source-full-text').innerText(),body);
 await resumed.getByRole('button',{name:'返回当前会话',exact:true}).click();
 assert.equal(writes.filter(call=>call.path==='/api/v1/ask/stream').length,1);assert.equal(writes.some(call=>/generation|model/.test(call.path)),false);
 await page.getByRole('button',{name:'新建会话',exact:true}).click();await view.assertPrimary();await page.waitForFunction(()=>document.querySelector('.research-question-composer textarea')?.value==='');
 await page.goto('http://127.0.0.1:4418/workbench?mode=deep&q='+encodeURIComponent('补充归档方式的适用条件'));await view.assertPrimary();assert.equal(await view.question.inputValue(),'补充归档方式的适用条件');assert.equal(writes.filter(call=>call.path==='/api/v1/ask/stream').length,1);
 const second=await view.send('补充归档方式的适用条件');await page.getByRole('button',{name:'停止',exact:true}).click();second.res.end();await page.getByText('已停止本次查询。',{exact:true}).waitFor();assert.equal(writes.filter(call=>call.path==='/api/v1/ask/stream').length,2);assert.equal(writes.some(call=>call.method==='DELETE'),false);
 await page.goto('http://127.0.0.1:4418/workbench?source=fixture-source-1');await view.assertPrimary();
 assert.equal(await page.getByText('选资料',{exact:true}).count(),0);
 assert.equal(writes.some(call=>call.path==='/api/v2/chat/resolve'),false);
 await page.goto('http://127.0.0.1:4418/workbench?mode=fast');await view.assertPrimary();
 await page.evaluate(()=>window.dispatchEvent(new Event('knowpilot:focus-question')));
 await page.waitForFunction(()=>document.activeElement?.id==='knowledge-question');
 await page.goto('http://127.0.0.1:4418/workbench?mode=deep&new=native-three-source');await view.assertPrimary();await page.getByText('DeepSeek · 云端已授权',{exact:true}).waitFor();
 const native=await view.send('如何归档实验资料');
 const nativeResponse=response(native.question);nativeResponse.runId='fixture-native-research';nativeResponse.answer.retrievalDurationMs=180;nativeResponse.answer.durationMs=980;
 const internalGap='FAQ / Wiki 类条目：返回 0 条候选。';
 nativeResponse.answer.evidenceGaps=[internalGap];
 nativeResponse.answer.warnings=['内部校验：'+internalGap];
 nativeResponse.answer.answer='三份资料都要求保留原始实验数据[E1][E2][E3]。\n\n## 结论\n\n以下为界面验收合成记录。\n\n## 登记明细\n\n| 登记人 | 专利名称 | 专利号 | 申请日期 | 台账状态 |\n| --- | --- | --- | --- | --- |\n| 甲 | 一种面向实验室多源材料归档与记录追溯的知识管理方法 | 202611037714.9 | 2026-07-14 | 实质审查中 |\n| 乙 | 一种研究方法对比分析与实验参数关联的资料管理方法 | 202610340968.1 | 2026-03-17 | 实质审查中 |\n\n## 适用条件\n\n公开资料与获准使用的实验记录。\n\n```text\n## 代码里的标题不应进入目录\n```';
 nativeResponse.answer.citations=citations.map((c,n)=>({id:'E'+(n+1),sourceType:'knowledge',source:c.source,title:c.title,sourceVersion:c.source.revision,excerpt:body,quote,score:1,originalChars:body.length}));
 native.res.write('event: verified_final\ndata: '+JSON.stringify({type:'verified_final',response:nativeResponse})+'\n\n');native.res.end();
 await page.getByRole('button',{name:'引用来源（3 份）',exact:true}).waitFor();await page.getByText('检索 0.18 秒',{exact:true}).waitFor();assert.equal(await page.locator('.ask-answer-article .ask-answer-time').count(),0);await view.screenshot('06-native-three-source-answer');
 assert.equal(await page.getByText(internalGap,{exact:false}).count(),0,'retrieval diagnostics must stay outside the rendered answer and its notes');
 const sidebar=page.getByRole('complementary',{name:'会话与资料'});
 const activeQuote=sidebar.locator('.source-full-text mark');
 const group=page.getByRole('button',{name:'查看此处的 3 条引用'});
 async function openGroupedCitation(title){
  await group.click();
  await page.getByRole('menuitem').filter({hasText:title}).click();
 }
 for(const citation of nativeResponse.answer.citations){
  await openGroupedCitation(citation.title);
  await activeQuote.waitFor();
  assert.equal(await activeQuote.innerText(),quote);
  assert((await sidebar.locator('select[aria-label="选择资料与引用位置"] option:checked').innerText()).includes(citation.title));
  await sidebar.getByRole('button',{name:/^← 返回/}).click();
 }
 await page.setViewportSize({width:360,height:980});
 await page.getByRole('button',{name:'问答',exact:true}).click();
 await openGroupedCitation(summaries[2].title);
 await activeQuote.waitFor();
 await view.screenshot('07-native-document-narrow');
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);
 await page.getByRole('button',{name:'问答',exact:true}).click();
 await page.setViewportSize({width:1920,height:1080});
 const divider=page.getByRole('separator',{name:'调整回答与侧栏宽度'});
 const initialRatio=Number(await divider.getAttribute('aria-valuenow'));
 await divider.focus();await divider.press('ArrowRight');
 assert(Number(await divider.getAttribute('aria-valuenow'))>initialRatio);
 await divider.press('Enter');
 const noteTitle=page.getByRole('textbox',{name:'研究记录标题'});
 const noteMenu=page.getByRole('button',{name:'回答更多操作',exact:true});
 await noteMenu.click();
 assert.equal(await page.getByRole('menuitem',{name:'保存选段为笔记'}).count(),0);
 assert.equal(await page.getByRole('menuitem',{name:'追加到已有笔记'}).count(),1);
 await page.getByRole('menuitem',{name:'保存完整回答为笔记'}).click();
 await page.waitForFunction(title=>document.querySelector('[aria-label="研究记录标题"]')?.value===title,native.question);
 assert.equal(await noteTitle.inputValue(),native.question);
 const saved=writes.find(call=>call.path==='/api/v1/research-notes');
 assert.deepEqual(saved.input.runs,[{runId:nativeResponse.runId,mode:'answer'}]);assert(saved.input.body.includes('E1'));
 assert(!saved.input.body.includes(internalGap),'saving an answer must not export retrieval diagnostics');
 await page.setViewportSize({width:360,height:980});
 await sidebar.getByRole('textbox',{name:'研究记录正文'}).waitFor();await view.screenshot('10-notes-narrow');
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);
 await page.getByRole('button',{name:'问答',exact:true}).click();
 await page.setViewportSize({width:1920,height:1080});
 await page.getByRole('button',{name:'新建会话',exact:true}).click();
 await page.getByRole('textbox',{name:'你想查找或分析什么？',exact:true}).waitFor();
 await page.waitForURL(url=>!url.searchParams.has('new'));
 await view.question.fill('逐份核对三份文件中的归档要求');await view.question.press('Enter');
 const pause=page.getByRole('button',{name:'暂停任务',exact:true});
 await pause.waitFor();await pause.click();
 const resume=page.getByRole('button',{name:'继续任务',exact:true});
 await resume.waitFor();
 await page.reload();await resume.waitFor();
 assert.equal(writes.filter(call=>call.path.endsWith('/resume')).length,0);
 await resume.click();await pause.waitFor();
 await page.getByRole('button',{name:'取消任务',exact:true}).click();await pause.waitFor({state:'hidden'});
 await page.getByRole('button',{name:'新建会话',exact:true}).click();
 await page.getByRole('textbox',{name:'你想查找或分析什么？',exact:true}).waitFor();
 await page.waitForURL(url=>!url.searchParams.has('new'));
 await view.question.fill('分步整理三份制度');await view.question.press('Enter');await pause.waitFor();
 assert.equal(sessionThreads.length,2);assert.notEqual(sessionThreads[0],sessionThreads[1]);
 await page.goto('http://127.0.0.1:4418/workbench?mode=deep&topic=legacy-scope&run=historical');
 await page.getByRole('heading',{name:'旧研究记录',exact:true}).waitFor();
 assert.equal(writes.filter(call=>call.path.endsWith('/resume')).length,1);
 assert.equal(writes.filter(call=>call.path==='/api/v1/ask/stream').length,3);
 const result={status:'PASS',metrics,widths,timingPosition,checks:['deep-research-entry','explicit-model-consent','streamed-progress-and-draft','enter-ime-and-repeat-guards','citation-quote-and-revocation','desktop-and-360px-reader','historical-answer-and-new-session','prefill-without-running','cancel-stream','legacy-source-and-mode-open-research','no-quick-chat-submission','three-native-citation-readers','keyboard-resizing','minimal-workspace-toolbar','desktop-focus-shortcut','saved-note-retains-run-and-citations','private-durable-session','pause-and-explicit-resume','session-isolation','legacy-run-history'],externalModelCalls:0,databaseWrites:0};
 assert.deepEqual(errors,[]);await writeFile(resolve(output,'result.json'),JSON.stringify(result,null,2));console.log(result);
} catch(error){console.error('Fixture request paths',writes.slice(-5).map(item=>item.path),reads.slice(-5));if(page)await page.screenshot({path:resolve(output,'failure.png'),fullPage:true}).catch(()=>{});throw error;}
finally {held?.end();await browser?.close();await web?.close();await new Promise(done=>server.close(done));}
