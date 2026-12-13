import {sourceListResponse} from './fixtures/knowledge-source-page.mjs';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {preview} from 'vite';
const {chromium}=await import(pathToFileURL(resolve(process.env.KP_UI_PLAYWRIGHT)).href),out=resolve(process.env.KP_UI_ARTIFACTS??'tmp/rag-refactor/ui');await mkdir(out,{recursive:true});
const ir=JSON.parse(await readFile('tmp/rag-refactor/parser-check/rule-1.pdf.ir.json','utf8'));ir.sourceId='ui-rag-document';ir.workspaceId='ui-rag-lab';ir.parseId='ui-rag-parse';
const body=ir.nodes.map(n=>n.text).filter(Boolean).join('\n\n'),main=ir.nodes.find(n=>n.text.startsWith('第七条')),quote=main.text,spans=ir.spans.filter(s=>s.nodeId===main.id),hash='a'.repeat(64);
const sourceRef={kind:'document',sourceId:ir.sourceId,workspaceId:ir.workspaceId,revision:'1',contentHash:hash,locator:{chunkId:'ui-rag-unit',page:3,sectionPath:main.sectionPath}},evidenceRef={version:3,sourceId:ir.sourceId,workspaceId:ir.workspaceId,kind:'document',revision:'1',contentHash:hash,parseId:ir.parseId,originalSha256:ir.originalSha256,spans,quote,precision:'exact_region',quoteMatch:'matched',semanticSupport:'unverified',historical:false};
let revision=1,cancelCalls=0,askBody,finishAsk,job={version:3,id:'ui-parse-request',documentId:ir.sourceId,options:{parseId:ir.parseId,expectedRevision:1,mode:'preview',profile:'regulation-v1',language:'ch'},progress:{state:'preview_ready',parseId:ir.parseId,quality:ir.quality,report:{blockCount:ir.nodes.length,chunkCount:2,ocrPageCount:0,embeddedChunkCount:0,warnings:[]}},cancelRequested:false};
const unit={unitId:'ui-unit-1',parseId:ir.parseId,parentId:'ui-parent',body:main.text,retrievalText:main.text,ranges:[{nodeId:main.id,start:0,end:main.text.length}],parentRanges:ir.nodes.filter(n=>n.text.startsWith('第七条')||n.text.startsWith('涉及高压')).map(n=>({nodeId:n.id,start:0,end:n.text.length})),spanIds:main.spanIds,sectionPath:main.sectionPath,embeddingTokens:110,policyVersion:'parent-child-v1'};
const source=()=>({id:ir.sourceId,workspaceId:ir.workspaceId,kind:'document',title:'合成制度：设备使用',body,revision,currentRevision:revision,contentHash:hash,activeGeneration:'ui-current-generation',canEdit:true,metadata:{fileName:'rule-1.pdf',originalHash:ir.originalSha256,parseId:ir.parseId}}),summary=()=>({...source(),revision:String(revision),state:'published',visibility:'private',indexState:'ready',grounded:true,canEdit:true,updatedAt:new Date().toISOString()});
const response={runId:'ui-rag-run',question:'合成提问',answer:{answer:'周末使用设备需要培训、批准、两人同行；高压实验还要求值班教师在场。[E1]',citations:[{id:'E1',sourceType:'knowledge',source:sourceRef,sourceVersion:'1',title:source().title,excerpt:quote,quote,originalChars:quote.length,score:1,originRootIds:[ir.sourceId],evidenceReference:evidenceRef}],evidenceGaps:[],limits:['离线合成界面验收'],confidenceNotes:[],conflicts:[],warnings:[],verification:{status:'not_checked',claims:[],counts:{supported:0,contradicted:0,insufficient:0,review_required:0}},usage:{inputTokens:0,outputTokens:0,cacheReadTokens:0,cacheWriteTokens:0,costUsd:0},rounds:1,durationMs:120,retrievalDurationMs:24},delivery:{status:'partial',stopReason:'completed',evidenceCount:1,contextChars:quote.length,verifiedClaimIds:[],unverifiedClaimIds:[]}};
const json=(res,value,status=200)=>res.writeHead(status,{'content-type':'application/json'}).end(JSON.stringify(value));
const server=createServer(async(req,res)=>{try{const data=[];for await(const b of req)data.push(b);const path=new URL(req.url,'http://localhost').pathname,input=data.length?JSON.parse(Buffer.concat(data).toString()):{};
 if(path==='/api/v1/auth/me')return json(res,{user:{id:'ui-rag-user',username:'synthetic',displayName:'合成验收',role:'admin',groupId:null},permissions:['chat.use','knowledge.read','material.upload','material.manage','knowledge.review']});
 if(path==='/api/v2/workspaces')return json(res,{version:2,workspaces:[{id:ir.workspaceId,name:'离线合成实验室',role:'admin',status:'active',revision:1}]});
 if(path==='/api/v2/sources')return json(res,sourceListResponse([summary()],new URL(req.url,'http://localhost').searchParams));
 if(path==='/api/v2/sources/'+ir.sourceId)return json(res,{version:2,source:{...source(),revision:Number(new URL(req.url,'http://localhost').searchParams.get('revision')??revision)}});
 if(path.endsWith('/versions'))return json(res,{version:2,versions:[{revision:2},{revision:1}]});
 if(path.endsWith('/dependencies'))return json(res,{version:2,sources:[]});
 if(path==='/api/v2/sources/read')return json(res,{source:sourceRef,title:source().title,body:quote,metadata:source().metadata});
 if(path==='/api/v3/evidence/resolve'){assert.equal(req.headers['x-knowpilot-protocol'],'3');return json(res,{version:3,source:sourceRef,title:source().title,body,metadata:source().metadata,reference:evidenceRef,pages:ir.pages,nodes:ir.nodes,message:'已定位原文区域；唯一文字匹配后显示句子高亮。'});}
 if(path==='/api/v2/directories')return json(res,{version:2,directories:[]});
 if(path.endsWith('/original')){res.writeHead(200,{'content-type':'application/pdf'});return res.end(await readFile('tmp/rag-refactor/fixtures/rule-1.pdf'));}
 if(path==='/api/v3/documents/'+ir.sourceId+'/parse-jobs')return json(res,{version:3,items:[job]});
 if(path==='/api/v3/parse-jobs/'+job.id+'/preview')return json(res,{...job,ir,split:{units:[unit],warnings:[],policyHash:'fixture'}});
 if(path==='/api/v3/parse-jobs/'+job.id+'/activate'){assert.equal(input.confirmed,true);job={...job,progress:{...job.progress,state:'indexing'}};setTimeout(()=>{revision=2;job={...job,progress:{...job.progress,state:'ready'}};},800);return json(res,job,202);}
 if(path==='/api/v3/parse-jobs/'+job.id+'/cancel'){cancelCalls++;job={...job,progress:{...job.progress,state:'cancelled'}};return json(res,job);}
 if(path==='/api/v3/parse-jobs/'+job.id)return json(res,job);
 if(path==='/api/v1/ask/stream'){askBody=input;res.writeHead(200,{'content-type':'text/event-stream'});res.write(': running\n\n');finishAsk=()=>res.end('event: partial\ndata: '+JSON.stringify({type:'partial',response})+'\n\n');return;}
 return json(res,{version:2,items:[],jobs:[],sources:[],hasMore:false,nextOffset:null});
}catch(error){json(res,{error:{code:'fixture_error',title:'夹具错误',message:error.message}},500);}});
let web,browser;const errors=[];
const startedAt=performance.now();
try{
 server.listen(0,'127.0.0.1');await once(server,'listening');web=await preview({configFile:false,root:resolve('apps/web'),preview:{host:'127.0.0.1',port:0,proxy:{'/api':'http://127.0.0.1:'+server.address().port}}});
 browser=await chromium.launch({headless:true,executablePath:process.env.KP_UI_BROWSER||undefined});const page=await browser.newPage({viewport:{width:1600,height:1000},reducedMotion:'reduce'});page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(12000);const base='http://127.0.0.1:'+web.httpServer.address().port;
 const openParsePreview=async()=>{
   await page.getByRole('button',{name:'资料阅读选项',exact:true}).click();
   await page.getByRole('menuitem',{name:'文档解析与分块',exact:true}).click();
 };
 await page.goto(base+'/library?read='+ir.sourceId);
 await page.getByRole('complementary',{name:'来源阅读器'}).getByRole('heading',{name:source().title,exact:true}).waitFor();
 await openParsePreview();
 const dialog=page.getByRole('dialog').filter({has:page.getByRole('button',{name:'章节与结构',exact:true})});
 await dialog.getByRole('button',{name:'章节与结构',exact:true}).waitFor();
 await page.screenshot({path:resolve(out,'parse-structure-desktop.png'),fullPage:true});
 await dialog.getByRole('button',{name:'完整解析正文',exact:true}).click();assert.ok((await dialog.locator('.source-full-text').innerText()).includes('附件一'));
 await dialog.getByRole('button',{name:'检索分块',exact:true}).click();await dialog.locator('.parse-node-list>details').first().locator('summary').first().click();await dialog.getByText('查看父段上下文',{exact:true}).click();assert.ok((await dialog.innerText()).includes('值班教师'));await page.screenshot({path:resolve(out,'parse-chunks-desktop.png'),fullPage:true});
 await page.setViewportSize({width:360,height:900});await page.waitForFunction(()=>document.documentElement.scrollWidth<=innerWidth);await page.waitForTimeout(200);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);await page.screenshot({path:resolve(out,'parse-chunks-360.png'),fullPage:true});
 await dialog.getByRole('button',{name:'关闭',exact:true}).click();
 await openParsePreview();
 await dialog.getByRole('button',{name:'章节与结构',exact:true}).waitFor();
 await page.setViewportSize({width:1600,height:1000});await dialog.getByRole('button',{name:'确认建立新版本索引',exact:true}).click();await dialog.getByText('新版本已启用',{exact:true}).waitFor();await dialog.getByRole('button',{name:'关闭',exact:true}).click();assert.equal(cancelCalls,0,'closing a window never cancels a task');
 await page.goto(base+'/workbench?mode=deep');await page.getByRole('heading',{name:'智能问答',exact:true}).waitFor();await page.getByRole('checkbox',{name:'我已阅读并理解',exact:true}).click();const question=page.getByRole('textbox',{name:'你想查找或分析什么？',exact:true});await question.fill('合成提问');await question.press('Shift+Enter');assert.equal(askBody,undefined);await question.type('请分析适用条件');await question.press('Enter');
 const timing=page.getByLabel('本次查询耗时',{exact:true});await timing.getByText('已用时', {exact:false}).waitFor();
 const clockValue=await timing.innerText();await page.waitForFunction(previous=>document.querySelector('[aria-label="本次查询耗时"]').innerText!==previous,clockValue);
 const assertTimingPosition=async()=>{
   const summary=page.locator('.ask-query-details summary').filter({has:timing});
   assert.equal(await summary.count(),1,'running and completed timings stay in the query summary');
   assert.equal(await timing.isVisible(),true);
   const box=await timing.boundingBox(), width=await page.evaluate(()=>innerWidth);
   assert.ok(box && box.x>=0 && box.x+box.width<=width,'query timing fits the viewport');
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
 };
 await assertTimingPosition();await page.screenshot({path:resolve(out,'timing-running-desktop.png'),fullPage:true});await page.setViewportSize({width:360,height:900});await page.getByRole('navigation',{name:'工作区域'}).waitFor();await page.waitForFunction(()=>document.documentElement.scrollWidth<=innerWidth);await assertTimingPosition();await page.screenshot({path:resolve(out,'timing-running-360.png'),fullPage:true});await page.setViewportSize({width:1600,height:1000});await page.getByRole('separator',{name:'调整回答与侧栏宽度'}).waitFor();
 assert.equal(typeof finishAsk,'function');finishAsk();await page.locator('.cite-mark').first().waitFor();assert.equal(askBody.knowledgeProtocolVersion,3);assert.equal(askBody.consentVersion,3);assert.equal(askBody.allowFullDocumentRead,false);assert.ok(askBody.question.includes('\n'));await assertTimingPosition();assert.ok((await timing.innerText()).includes('总用时'));
 const reader=page.getByRole('complementary',{name:'会话与资料',exact:true});
 const openFullText=async()=>{
   await reader.getByRole('button',{name:'全文',exact:true}).click();
   const fullText=reader.locator('.source-full-text');
   const marked=fullText.locator('mark');
   await marked.waitFor();
   assert.equal(await marked.count(),1);
   assert.equal(await marked.innerText(),quote);
   assert.ok((await fullText.innerText()).includes('附件一'));
 };
 const checkPdf=async()=>{
   await reader.getByRole('button',{name:'原件',exact:true}).click();
   await reader.locator('.pdf-preview-page canvas').first().waitFor({state:'visible'});
   await reader.locator('[data-pdf-highlight],[data-pdf-region]').first().waitFor({state:'visible'});
 };
 await page.locator('.cite-mark').first().click();
 await openFullText();
 await page.screenshot({path:resolve(out,'rag-answer-reader-desktop.png'),fullPage:true});
 await checkPdf();
 const nativeMarks=await reader.locator('[data-pdf-highlight]').count(),regionMarks=await reader.locator('[data-pdf-region]').count();
 await page.screenshot({path:resolve(out,'original-highlight-desktop.png'),fullPage:true});
 await page.setViewportSize({width:360,height:900});
 const panes=page.getByRole('navigation',{name:'工作区域'});
 await panes.getByRole('button',{name:'问答',exact:true}).click();
 await page.locator('.cite-mark').first().click();
 await checkPdf();
 await page.screenshot({path:resolve(out,'original-highlight-360.png'),fullPage:true});
 await openFullText();
 await page.waitForFunction(()=>document.documentElement.scrollWidth<=innerWidth);
 await page.screenshot({path:resolve(out,'rag-reader-360.png'),fullPage:true});
 assert.deepEqual(errors,[]);
 await writeFile(resolve(out,'result.json'),JSON.stringify({status:'PASS',api:'MOCKED_UI_ONLY; server integration tested separately',checks:['structure_preview','canonical_fulltext','parent_context','confirm_and_ready','close_does_not_cancel','360_no_overflow','enter_send','shift_enter_newline','v3_consent_not_legacy','full_body_unique_highlight','original_pdf_position','timing_in_query_summary','live_timer_advances','timing_visible_1600_and_360','completed_timing_retained'],nativeMarks,regionMarks,elapsedMs:Math.round(performance.now()-startedAt),externalModelCalls:0},null,2));console.log('PASS RAG browser: preview, complete text, parent context, confirmation, keyboard, original highlights and responsive layouts');
}catch(error){if(browser){const p=browser.contexts()[0]?.pages()[0];await p?.screenshot({path:resolve(out,'failure.png'),fullPage:true}).catch(()=>{});await writeFile(resolve(out,'failure.html'),await p?.content()??'');await writeFile(resolve(out,'failure-layout.json'),JSON.stringify(await p.evaluate(()=>({width:innerWidth,scroll:document.documentElement.scrollWidth,elements:[...document.querySelectorAll('body *')].filter(el=>el.getBoundingClientRect().right>innerWidth+1&&getComputedStyle(el).position!=='fixed').slice(0,20).map(el=>({tag:el.tagName,class:el.className,width:el.getBoundingClientRect().width,right:el.getBoundingClientRect().right}))})),null,2));}throw error;}finally{await browser?.close();await web?.close();await new Promise(r=>server.close(r));}
