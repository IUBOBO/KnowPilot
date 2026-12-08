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
const summaries=[['document','实验室数据管理规范'],['wiki','实验数据归档指南'],['faq','数据备份常见问题']].map(([kind,title],n)=>({id:'fixture-source-'+n,workspaceId:'fixture-lab',kind,title,revision:'1',state:'published',visibility:'workspace',indexState:'ready',grounded:true,canEdit:true,updatedAt:'2026-12-06T00:00:00Z'}));
const citations=summaries.map(s=>({source:{kind:s.kind,sourceId:s.id,workspaceId:s.workspaceId,revision:'1',contentHash:'a'.repeat(64),locator:s.kind==='document'?{page:3,chunkId:'fixture-chunk',sectionPath:['数据管理']}:s.kind==='wiki'?{sectionId:'fixture-section'}:{answerPartId:'fixture-answer'}},title:s.title,excerpt:quote,verification:'excerpt_matched'}));
const document={id:summaries[0].id,title:summaries[0].title,material:'sop',fileName:'fixture.txt'};
const documentChunks=body.split('\n\n').map((text,n)=>({id:n===1?'fixture-chunk':'context-'+n,ordinal:n,text,page:3,sectionPath:['数据管理']}));
const researchCitation={id:'E1',sourceType:'document',documentId:document.id,documentTitle:document.title,material:'sop',page:3,sectionPath:['数据管理'],chunkId:'fixture-chunk',sourceVersion:'1',score:1,excerpt:documentChunks[1].text,quote,originalChars:documentChunks[1].text.length};
const answer={version:2,mode:'evidence_only',text:'建议统一命名，并将原始数据、处理结果和分析记录分层保存。\n\n## 1. 统一命名\n\n推荐格式：项目简称_日期_样本编号_版本。\n\n## 2. 分层归档\n\n| 目录 | 保存内容 | 维护要求 |\n| --- | --- | --- |\n| raw/ | 原始实验数据 | 只读保留 |\n| processed/ | 处理结果 | 关联脚本与版本 |\n| notes/ | 分析记录 | 记录参数与结论 |\n\n## 3. 定期备份\n\n定期同步工作目录，并检查备份能否恢复。共享资料按课题组权限访问。',citations,originRootCount:1,diagnostics:[]};
const history={id:'quick:fixture-turn',originalId:'fixture-turn',kind:'quick',question:'实验数据备份与恢复',preview:'合成界面验收记录',status:'completed',createdAt:'2026-12-05T00:00:00Z',threadId:'fixture-thread'};
const writes=[];const reads=[];const events=new EventEmitter();let revoked=false;let held;let generationConfirmed=false;let generationScope=[];
const topics=[{id:'fixture-topic',title:'归档方法研究',revision:1}];let topicHistory=[];
const notes=[{id:'fixture-note',title:'归档方法笔记',body:'## 讨论要点\n\n保留原始数据和参数记录。[第1轮 · E1]',tags:['归档'],runs:[],revision:1,createdAt:'2026-12-06T00:00:00Z',updatedAt:'2026-12-06T00:00:00Z'}];
const json=(res,data,status=200)=>res.writeHead(status,{'content-type':'application/json'}).end(JSON.stringify(data));
const server=createServer(async(req,res)=>{
 const chunks=[];for await(const chunk of req)chunks.push(chunk);
 const path=new URL(req.url,'http://127.0.0.1:4419').pathname;
 const input=chunks.length?JSON.parse(Buffer.concat(chunks).toString()):{};
 if(req.method!=='GET')writes.push({path,method:req.method,input});
 else reads.push(path);
 if(path==='/api/v1/research-topics'&&req.method==='POST'){const topic={id:'fixture-created-topic',title:input.title,revision:1};topics.push(topic);return json(res,topic);}
 if(path==='/api/v1/research-topics')return json(res,{items:topics,nextOffset:null});
 if(/^\/api\/v1\/research-topics\/[^/]+\/history$/.test(path))return json(res,{items:topicHistory,nextOffset:null});
 if(/^\/api\/v1\/research-topics\/[^/]+\/memories$/.test(path))return json(res,{items:[{id:'fixture-memory',kind:'constraint',body:{text:'只使用获准的公开资料'},dependencies:[{kind:'document',documentId:document.id,chunkId:'fixture-chunk',sourceVersion:'1'}],level:'user_confirmed',revision:1,disabled:0}],nextOffset:null});
 if(path==='/api/v1/research-runs/fixture-paused/cancel'){topicHistory=[];return json(res,{});}
 if(path==='/api/v1/research-notes'&&req.method==='POST'){const note={...notes[0],...input,id:'fixture-saved-note'};notes.unshift(note);return json(res,note);}
 if(path==='/api/v1/research-notes')return json(res,{items:notes,nextOffset:null});
 if(path.startsWith('/api/v1/research-notes/'))return json(res,notes.find(note=>path.endsWith('/'+note.id)));
 if(path==='/api/v1/ask/stream'){res.writeHead(200,{'content-type':'text/event-stream','cache-control':'no-cache'});res.flushHeaders();held=res;events.emit('stream',{res,question:input.question});return;}
 if(path==='/api/v1/auth/me')return json(res,{user:{id:'wide-fixture',username:'fixture',displayName:'合成验收',role:'admin',groupId:null},permissions:['chat.use','knowledge.read','material.upload','material.manage','knowledge.review']});
 if(path==='/api/v2/workspaces')return json(res,{version:2,workspaces:[{id:'fixture-lab',name:'本实验室',role:'admin',status:'active',revision:1}]});
 if(path==='/api/v2/sources')return json(res,{version:2,sources:summaries,total:3});
 if(path==='/api/v1/chunks/fixture-chunk')return revoked?json(res,{error:{code:'permission_denied',title:'已撤权',message:'无权读取此来源',retryable:false,requestId:'fixture'}},403):json(res,{document,chunk:documentChunks[1],siblings:documentChunks,sourceVersion:'1',readingContext:{scope:'page',complete:true,totalChunks:3}});
 if(path==='/api/v2/chat/history')return json(res,{version:2,items:[history],hasMore:false});
 if(path.startsWith('/api/v2/chat/history/'))return json(res,{kind:'quick',question:history.question,threadId:'fixture-thread',turnId:'fixture-turn',answer,sourceIds:null,conditions:[],status:'completed'});
 if(path==='/api/v2/chat/resolve')return json(res,{threadId:input.threadId??'fixture-thread',turnId:'fixture-turn',answer:{...answer,citations:input.sourceIds?citations.filter(c=>input.sourceIds.includes(c.source.sourceId)):citations}});
 if(path==='/api/v2/generation/preview'){generationScope=input.sourceIds;return json(res,{consentId:'fixture-consent',destination:'模拟供应商',modelId:'fixture-research-model',sources:summaries.filter(s=>input.sourceIds.includes(s.id)).map(s=>({title:s.title,revision:1,characters:body.length})),maxRequests:2,maxTokens:24000,notice:'合成授权预览，不会调用真实模型。'});}
 if(path==='/api/v2/generation/confirm'){generationConfirmed=true;return json(res,{jobId:'fixture-generation-job'});}
 if(path==='/api/v2/knowledge-jobs')return json(res,{jobs:generationConfirmed?[{id:'fixture-generation-job',kind:'answer',status:'completed',progress:1,result:{...answer,mode:'rag',text:'已按所选文档、Wiki 和 FAQ 完成分析。',citations:citations.filter(c=>generationScope.includes(c.source.sourceId))}}]:[]});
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
  assert.equal(await this.page.locator('.chat-context-panel,.evidence-reader-dock,.ask-evidence-reader').count(),0);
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
 browser=await chromium.launch({headless:true});
 page=await browser.newPage({viewport:{width:1920,height:1080},reducedMotion:'reduce'});page.setDefaultTimeout(12000);page.on('pageerror',error=>errors.push(error.message));
 const view=new ResearchWorkspaceView(page);
 await page.goto('http://127.0.0.1:4418/workbench');await view.assertPrimary();
 assert.equal(await view.start.isDisabled(),true);await view.question.fill('比较两种数据归档方式，给出实施建议。');await view.question.press('Enter');assert.equal(writes.length,0);
 await view.question.press('Shift+Enter');assert.ok((await view.question.inputValue()).includes('\n'));assert.equal(writes.length,0);
 await view.question.dispatchEvent('keydown',{key:'Enter',code:'Enter',isComposing:true});assert.equal(writes.length,0);
 const consent=page.getByRole('checkbox',{name:'我已阅读并理解',exact:true});await consent.click();
 await page.getByText('DeepSeek · 云端已授权',{exact:true}).waitFor();assert.equal(await consent.count(),0);
 await page.getByRole('button',{name:'云端授权详情',exact:true}).click();await page.getByRole('dialog',{name:'云端授权',exact:true}).waitFor();await page.getByRole('button',{name:'撤销授权',exact:true}).click();await consent.waitFor();assert.equal(await view.start.isDisabled(),true);await view.question.press('Enter');assert.equal(writes.length,0);await consent.click();
 assert.equal(await page.getByRole('combobox',{name:'科研主题',exact:true}).inputValue(),'');assert.equal(await page.getByRole('option',{name:'未归属课题',exact:true}).count(),1);
 assert.equal(reads.filter(path=>path.startsWith('/api/v1/research-notes')).length,0);
 await view.question.dispatchEvent('keydown',{key:'Enter',code:'Enter',isComposing:true});
 await view.question.dispatchEvent('keydown',{key:'Enter',code:'Enter',keyCode:229});
 await view.question.dispatchEvent('keydown',{key:'Enter',code:'Enter',repeat:true});assert.equal(writes.length,0);
 await view.screenshot('01-unified-question');
 const {res,question}=await view.send('比较两种数据归档方式，给出实施建议。');assert.equal(writes.filter(call=>call.path==='/api/v1/ask/stream').length,1);
 await view.question.fill('运行中不要重复发送');await view.question.press('Enter');assert.equal(writes.filter(call=>call.path==='/api/v1/ask/stream').length,1);
 const steps=[{order:0,phase:'understanding',atMs:0,state:'done',durationMs:20},{order:1,phase:'retrieval',atMs:20,state:'done',durationMs:40,source:'documents'},{order:2,phase:'generation',atMs:60,state:'running'}];
 for(const step of steps)res.write('event: status\ndata: '+JSON.stringify({type:'status',phase:step.phase,state:step.state==='done'?'end':'start',message:'正在整理回答',process:{version:1,step,counts:{documents:1,pooled:3}}})+'\n\n');
 await page.getByText('检索 0.04 秒',{exact:true}).waitFor();
 const timingPosition=await page.locator('.ask-composer-timing').evaluate(el=>({below:el.getBoundingClientRect().top>=document.querySelector('.research-question-composer form').getBoundingClientRect().bottom,inputFont:parseFloat(getComputedStyle(document.querySelector('.research-question-composer textarea')).fontSize)}));assert.equal(timingPosition.below,true);assert.equal(timingPosition.inputFont,17);
 res.write('event: draft_delta\ndata: '+JSON.stringify({type:'draft_delta',text:draft})+'\n\n');
 await page.getByText('草稿收尾：以上仅为合成验收内容。',{exact:true}).waitFor();assert.equal(await page.getByRole('list',{name:'研究执行步骤',exact:true}).getByRole('listitem').count(),3);
 const metrics=await page.locator('.ask-live-draft').evaluate(el=>{const p=el.querySelector('.answer-body');const composer=document.querySelector('.research-composer-area');const content=document.querySelector('.research-content');return {paragraph:p.getBoundingClientRect().width,panel:el.closest('.card').getBoundingClientRect().width,font:parseFloat(getComputedStyle(p).fontSize),clipped:p.scrollHeight>p.clientHeight+1,questionAbove:composer.getBoundingClientRect().bottom<=content.getBoundingClientRect().top+1,defaultSourcePanels:document.querySelectorAll('.chat-context-panel,.evidence-reader-dock,.ask-evidence-reader').length};});
 assert(metrics.panel>1500);assert(metrics.paragraph<=993);assert(metrics.paragraph>=800);assert.equal(metrics.font,17);assert.equal(metrics.clipped,false);assert.equal(metrics.questionAbove,true);assert.equal(metrics.defaultSourcePanels,0);
 assert.equal(await page.getByRole('button',{name:'＋ 新建会话',exact:true}).isDisabled(),true);await view.screenshot('02-search-and-analysis');
 res.write('event: verified_final\ndata: '+JSON.stringify({type:'verified_final',response:response(question)})+'\n\n');res.end();
 await page.getByRole('article',{name:'回答',exact:true}).waitFor();await page.getByRole('button',{name:'查看依据（1）',exact:true}).waitFor();await view.assertPrimary();await view.screenshot('03-answer-first');
 const evidenceButton=page.getByRole('button',{name:'查看依据（1）',exact:true});await evidenceButton.click();await page.getByRole('complementary',{name:'来源（1）',exact:true}).waitFor();await page.getByRole('button',{name:'关闭来源',exact:true}).click();
 const citation=page.getByRole('link',{name:'来源 1：实验室数据管理规范',exact:true});await citation.click();await page.getByRole('region',{name:'原文上下文',exact:true}).waitFor();assert.equal(await page.locator('.document-reading-context mark').innerText(),quote);await view.screenshot('04-optional-original');
 await page.getByRole('button',{name:'关闭阅读器',exact:true}).click();revoked=true;await citation.click();await page.getByText('此证据不可读取，可能已失效或当前账号无权查看。',{exact:true}).waitFor();assert.equal(await page.locator('.document-reading-context').count(),0);await page.getByRole('button',{name:'关闭阅读器',exact:true}).click();revoked=false;
 for(const width of [1600,1280,360]){
  await page.setViewportSize({width,height:980});await page.waitForFunction(expected=>Math.abs(document.querySelector('.sidebar').getBoundingClientRect().width-expected)<1,width<=760?60:224);await view.screenshot('layout-'+width);
  const metric=await page.evaluate(()=>({viewport:innerWidth,width:document.querySelector('main').getBoundingClientRect().width,overflow:document.documentElement.scrollWidth>innerWidth+1,sourcePanels:document.querySelectorAll('.chat-context-panel,.evidence-reader-dock,.ask-evidence-reader').length}));assert.equal(metric.overflow,false);assert.equal(metric.sourcePanels,0);widths.push(metric);
 }
 await citation.click();await page.getByRole('dialog').waitFor();await page.getByRole('region',{name:'原文上下文',exact:true}).waitFor();await page.keyboard.press('Escape');
 await page.setViewportSize({width:1920,height:1080});await page.getByRole('link',{name:'历史记录',exact:true}).click();await page.getByRole('link',{name:/实验数据备份与恢复/}).click();await page.getByRole('link',{name:'回到此会话继续提问',exact:true}).click();
 await page.getByRole('article',{name:'本轮回答',exact:true}).waitFor();assert.equal(await page.locator('.chat-context-panel').count(),0);
 const legacySources=page.getByText('查看依据（3）',{exact:true});await legacySources.click();await page.getByRole('button',{name:/^\[1\] 文档/}).click();await page.locator('.source-full-text mark').waitFor();assert.equal(await page.locator('.source-full-text').innerText(),body);await page.keyboard.press('Escape');
 assert.equal(writes.filter(call=>call.path==='/api/v1/ask/stream').length,1);assert.equal(writes.some(call=>/generation|model/.test(call.path)),false);
 await page.getByRole('button',{name:'＋ 新建会话',exact:true}).click();await view.assertPrimary();assert.equal(await view.question.inputValue(),'');
 await page.goto('http://127.0.0.1:4418/workbench?mode=fast&q='+encodeURIComponent('补充比较归档方式的适用条件'));await view.assertPrimary();assert.equal(await view.question.inputValue(),'补充比较归档方式的适用条件');assert.equal(writes.filter(call=>call.path==='/api/v1/ask/stream').length,1);
 const second=await view.send('补充比较归档方式的适用条件');await page.getByRole('button',{name:'停止',exact:true}).click();second.res.end();await page.getByText('已停止本次查询。',{exact:true}).waitFor();assert.equal(writes.filter(call=>call.path==='/api/v1/ask/stream').length,2);assert.equal(writes.some(call=>call.method==='DELETE'),false);
 await page.goto('http://127.0.0.1:4418/workbench?source=fixture-source-0&source=fixture-source-1&source=fixture-source-2');const pinnedQuestion=page.getByRole('textbox',{name:'今天想了解什么？',exact:true});await pinnedQuestion.waitFor();await page.getByText('限定 3 份资料',{exact:true}).waitFor();assert.equal(await page.locator('.chat-context-panel').count(),0);
 await pinnedQuestion.fill('综合这些材料给出归档建议。');await page.getByRole('button',{name:'开始分析',exact:true}).click();await page.getByRole('dialog',{name:'确认模型回答范围',exact:true}).waitFor();await page.getByText('fixture-research-model',{exact:true}).waitFor();assert.equal(await page.getByRole('button',{name:'查看授权范围',exact:true}).count(),0);assert.equal(generationConfirmed,false);assert.deepEqual(generationScope,summaries.map(s=>s.id));
 const confirm=page.getByRole('button',{name:'确认并开始',exact:true});assert.equal(await confirm.isDisabled(),true);await page.getByRole('checkbox',{name:'我已获准向上述模型发送所选资料，并同意本次预算。',exact:true}).check();await confirm.click();await page.getByText('已按所选文档、Wiki 和 FAQ 完成分析。',{exact:true}).waitFor();assert.equal(await page.locator('.chat-context-panel').count(),0);await view.screenshot('05-pinned-knowledge-analysis');assert.deepEqual(errors,[]);
 await page.goto('http://127.0.0.1:4418/workbench?new=native-three-source');await view.assertPrimary();await page.getByText('DeepSeek · 云端已授权',{exact:true}).waitFor();
 const native=await view.send('同时查找 FAQ、Wiki 和原始文档，分析如何归档');
 const nativeResponse=response(native.question);nativeResponse.runId='fixture-native-research';nativeResponse.answer.retrievalDurationMs=180;nativeResponse.answer.durationMs=980;
 nativeResponse.answer.answer='综合原始文档[E1]、Wiki[E2]和 FAQ[E3]给出归档分析。\n\n## 结论\n\n以下为界面验收合成记录。\n\n## 登记明细\n\n| 登记人 | 专利名称 | 专利号 | 申请日期 | 台账状态 |\n| --- | --- | --- | --- | --- |\n| 甲 | 一种面向实验室多源材料归档与记录追溯的知识管理方法 | 202611037714.9 | 2026-07-14 | 实质审查中 |\n| 乙 | 一种研究方法对比分析与实验参数关联的资料管理方法 | 202610340968.1 | 2026-03-17 | 实质审查中 |\n\n## 适用条件\n\n公开资料与获准使用的实验记录。\n\n```text\n## 代码里的标题不应进入目录\n```';
 nativeResponse.answer.citations=citations.map((c,n)=>({id:'E'+(n+1),sourceType:'knowledge',source:c.source,title:c.title,sourceVersion:c.source.revision,excerpt:body,quote,score:1,originalChars:body.length}));
 native.res.write('event: verified_final\ndata: '+JSON.stringify({type:'verified_final',response:nativeResponse})+'\n\n');native.res.end();
 await page.getByRole('button',{name:'查看依据（3）',exact:true}).waitFor();await page.getByText('检索 0.18 秒',{exact:true}).waitFor();assert.equal(await page.locator('.ask-answer-article .ask-answer-time').count(),0);await view.screenshot('06-native-three-source-answer');
 for(const citation of nativeResponse.answer.citations){
  await page.getByRole('link',{name:'来源 '+citation.id.slice(1)+'：'+citation.title,exact:true}).click();
  await page.locator('.evidence-reader-dock .source-reader-body').getByRole('heading',{name:citation.title,exact:true}).waitFor();
  await page.locator('.evidence-reader-dock .source-full-text mark').waitFor();
  assert.equal(await page.locator('.evidence-reader-dock .source-full-text mark').innerText(),quote);
  await page.getByRole('button',{name:'关闭阅读器',exact:true}).click();
 }
 await page.setViewportSize({width:360,height:980});await page.getByRole('link',{name:'来源 3：'+summaries[2].title,exact:true}).click();await page.getByRole('dialog',{name:'证据阅读器',exact:true}).waitFor();await page.locator('.source-full-text mark').waitFor();await view.screenshot('07-native-faq-narrow');await page.keyboard.press('Escape');assert.equal(await page.getByRole('dialog').count(),0);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);
 // Auxiliary tools share one optional pane; ordinary answers keep the entire work area.
 await page.setViewportSize({width:1920,height:1080});await page.getByRole('heading',{name:'智能问答',exact:true}).click();
 const compactMetrics=await page.locator('.ask-answer-article').evaluate(article=>{
  const form=document.querySelector('.research-question-composer form');const table=article.querySelector('table');
  return {answerWidth:article.getBoundingClientRect().width,formHeight:form.getBoundingClientRect().height,
   inputHeight:form.querySelector('textarea').getBoundingClientRect().height,proseWidth:article.querySelector('.answer-body').getBoundingClientRect().width,
   tableWidth:table.getBoundingClientRect().width,columns:Array.from(table.querySelectorAll('th'),th=>th.getBoundingClientRect().width),
   shortcutVisibility:getComputedStyle(document.querySelector('.ask-keyboard-hint')).visibility,
   overflow:document.documentElement.scrollWidth>innerWidth+1};
 });
 assert(compactMetrics.answerWidth>1500);assert(compactMetrics.formHeight<100);assert(compactMetrics.inputHeight<60);
 assert(compactMetrics.proseWidth<=993);assert(compactMetrics.tableWidth>1400);assert(compactMetrics.columns[1]>compactMetrics.columns[0]*2);assert.equal(compactMetrics.overflow,false);assert.equal(compactMetrics.shortcutVisibility,'hidden');
 await view.question.focus();await page.waitForFunction(()=>getComputedStyle(document.querySelector('.ask-keyboard-hint')).visibility==='visible');
 const outlineButton=page.getByRole('button',{name:'研究目录',exact:true});await outlineButton.click();await page.getByRole('complementary',{name:'研究目录',exact:true}).waitFor();
 const outline=page.getByRole('navigation',{name:'回答目录',exact:true});assert.equal(await outline.getByRole('button').count(),3);assert.equal(await outline.getByText('代码里的标题不应进入目录',{exact:true}).count(),0);
 await view.screenshot('08-answer-outline');await page.keyboard.press('Escape');assert.equal(await outlineButton.evaluate(el=>el===document.activeElement),true);
 await outlineButton.click();await outline.getByRole('button',{name:'适用条件',exact:true}).click();assert.equal(await page.getByRole('heading',{name:'适用条件',exact:true}).evaluate(el=>el===document.activeElement),true);await page.getByRole('button',{name:'关闭目录',exact:true}).click();
 const notesButton=page.getByRole('button',{name:'研究笔记',exact:true});await notesButton.click();await page.getByRole('complementary',{name:'研究笔记',exact:true}).waitFor();
 await page.getByRole('button',{name:'归档方法笔记',exact:false}).click();await page.getByRole('region',{name:'笔记预览',exact:true}).waitFor();
 assert.equal(await page.getByRole('link',{name:'编辑与管理笔记 ↗',exact:true}).getAttribute('href'),'/knowledge/notes?note=fixture-note');await view.screenshot('09-research-notes');
 await page.getByRole('link',{name:'来源 3：'+summaries[2].title,exact:true}).click();await page.locator('.evidence-reader-dock .source-full-text mark').waitFor();assert.equal(await page.getByRole('complementary',{name:'研究笔记',exact:true}).count(),0);await page.getByRole('button',{name:'关闭阅读器',exact:true}).click();
 const noteMenu=page.getByText('保存到笔记',{exact:true});await noteMenu.click();assert.equal(await page.getByRole('button',{name:'保存选段',exact:true}).count(),0);
 await page.locator('.ask-note-content .answer-body').first().evaluate(el=>{const range=document.createRange();range.selectNodeContents(el);const selection=window.getSelection();selection.removeAllRanges();selection.addRange(range);});
 await page.getByRole('button',{name:'保存选段',exact:true}).waitFor();assert.equal(await page.getByRole('button',{name:'追加到已有笔记',exact:true}).count(),1);
 await page.getByRole('button',{name:'保存完整回答',exact:true}).click();await page.getByRole('region',{name:'笔记预览',exact:true}).getByRole('heading',{name:native.question,exact:true}).waitFor();
 assert.equal(new URL(page.url()).pathname,'/workbench');const saved=writes.find(call=>call.path==='/api/v1/research-notes');assert.deepEqual(saved.input.runs,[{runId:nativeResponse.runId,mode:'answer'}]);assert(saved.input.body.includes('[第 1 轮 · E1]'));assert.equal(await page.getByRole('link',{name:'编辑与管理笔记 ↗',exact:true}).getAttribute('href'),'/knowledge/notes?note=fixture-saved-note');
 await page.setViewportSize({width:360,height:980});await page.getByRole('dialog',{name:'研究笔记',exact:true}).waitFor();await view.screenshot('10-notes-narrow');await page.keyboard.press('Escape');assert.equal(await notesButton.evaluate(el=>el===document.activeElement),true);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);
 await outlineButton.click();await page.getByRole('dialog',{name:'研究目录',exact:true}).waitFor();await page.getByRole('navigation',{name:'回答目录',exact:true}).getByRole('button',{name:'登记明细',exact:true}).click();await page.getByRole('dialog').waitFor({state:'hidden'});await page.waitForFunction(()=>document.activeElement?.textContent==='登记明细');
 await page.setViewportSize({width:1920,height:1080});const topicSelect=page.getByRole('combobox',{name:'科研主题',exact:true});await topicSelect.selectOption('action:new');
 await page.getByRole('dialog',{name:'新建研究课题',exact:true}).waitFor();await page.getByRole('textbox',{name:'课题名称',exact:true}).fill('多源资料比较');await page.getByRole('button',{name:'新建课题',exact:true}).click();await page.waitForFunction(()=>document.querySelector('[aria-label="科研主题"]').value==='fixture-created-topic');
 await page.getByRole('button',{name:'课题记录与记忆',exact:true}).click();await page.getByRole('dialog',{name:'课题记录与记忆',exact:true}).waitFor();await page.getByRole('button',{name:'科研记忆',exact:true}).click();await page.getByText('只使用获准的公开资料',{exact:true}).waitFor();
 await page.getByRole('button',{name:'来源 1 · v1',exact:true}).click();await page.getByRole('region',{name:'原文上下文',exact:true}).waitFor();assert.equal(await page.getByRole('dialog',{name:'课题记录与记忆',exact:true}).count(),0);await page.getByRole('button',{name:'关闭阅读器',exact:true}).click();
 topicHistory=[{id:'fixture-paused',question:'暂停的合成研究任务',status:'paused',revision:1,error:'预算耗尽，等待继续',response:null,started_at:'2026-12-06T00:00:00Z'}];await topicSelect.selectOption('fixture-topic');
 await page.getByText('预算耗尽，等待继续',{exact:true}).waitFor();assert.equal(await page.getByRole('button',{name:'继续任务',exact:true}).isEnabled(),true);await page.getByRole('button',{name:'取消任务',exact:true}).click();await page.getByText('暂停的合成研究任务',{exact:false}).waitFor({state:'hidden'});
 const historical=response('旧课题的完整研究记录');historical.runId='fixture-historical-research';topicHistory=[{id:historical.runId,question:historical.question,status:'completed',revision:1,error:null,response:historical,started_at:'2026-12-05T00:00:00Z'}];await topicSelect.selectOption('fixture-created-topic');
 await page.getByRole('heading',{name:historical.question,exact:true}).waitFor();await page.getByRole('button',{name:'课题记录与记忆',exact:true}).click();await page.getByText('服务端历史（1 条已加载）',{exact:true}).click();await page.getByRole('button',{name:historical.question,exact:true}).click();assert.equal(await page.getByRole('dialog').count(),0);assert.equal(await outlineButton.count(),0);
 assert.equal(writes.filter(call=>call.path==='/api/v1/ask/stream').length,3);assert.equal(writes.some(call=>call.method==='DELETE'),false);
 assert.equal(writes.some(call=>/publish|\/sources$|\/memories$/.test(call.path)),false);
 const result={status:'PASS',metrics,widths,timingPosition,checks:['single-research-first-entry','no-mode-choice','consent-required-before-model-request','one-submit-search-and-analysis','question-above-answer','real-progress-and-complete-draft','answer-first-without-default-source-panel','on-demand-evidence-list','optional-original-and-exact-highlight','revocation-no-stale-content','1600-1280-360-responsive','narrow-original-drawer','legacy-answer-and-three-source-history-retained','new-session-always-research','old-fast-new-question-uses-research','url-prefill-without-auto-generation','stop-without-resubmission','pinned-source-compatibility','pinned-three-source-query-automatically-prepares-analysis','model-budget-consent-before-generated-answer','enter-to-send','shift-enter-newline','ime-and-repeat-guard','enter-blocked-without-consent-or-during-run','measured-retrieval-time-below-composer','native-three-source-answer-and-readers','native-faq-narrow-drawer'],externalModelCalls:0,databaseWrites:0};
 Object.assign(result,{compactMetrics});result.checks.push('full-width-workspace-and-natural-table-columns','readable-prose-measure','compact-followup-input','focus-only-keyboard-hint','quiet-consent-with-explicit-revoke','topic-selector-in-heading-and-create-dialog','on-demand-memory-and-server-history','paused-task-remains-visible-with-controls','actual-headings-only-outline-and-jump','outline-close-returns-focus','private-notes-loaded-only-on-demand','notes-preview-and-existing-editor-link','save-menu-and-selection-actions','save-with-citations-without-leaving-workbench','one-shared-panel-with-source-reader','narrow-notes-outline-drawers');
 result.checks.push('memory-citation-opens-reader-after-dialog-closes','narrow-outline-jump-retains-heading-focus');
 assert.deepEqual(errors,[]);await writeFile(resolve(output,'result.json'),JSON.stringify(result,null,2));console.log(result);
} catch(error){if(page)await page.screenshot({path:resolve(output,'failure.png'),fullPage:true}).catch(()=>{});throw error;}
finally {held?.end();await browser?.close();await web?.close();await new Promise(done=>server.close(done));}
