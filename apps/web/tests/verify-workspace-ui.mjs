import {sourceListResponse} from './fixtures/knowledge-source-page.mjs';
import {createServer} from 'node:http';
import {once,EventEmitter} from 'node:events';
import {mkdir,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';
import {preview} from 'vite';
import {permissionsOf,INDEX_VERSION} from '@knowpilot/shared';

const runner=process.env.KP_UI_PLAYWRIGHT;assert(runner,'Set KP_UI_PLAYWRIGHT to the existing Playwright index.mjs');
const {chromium}=await import(pathToFileURL(resolve(runner)).href);
const output=resolve(process.env.KP_UI_ARTIFACTS??'tmp/ui-refresh');await mkdir(output,{recursive:true});
const quote='实验记录应保留日期、条件和原始结果。';
const body=['完整正文起点：合成界面验收资料。',quote,...Array.from({length:12},(_,i)=>'第'+(i+1)+'节：这里保留完整上下文，供核对适用条件和异常处理。'),'完整正文终点：所有上下文均可阅读。'].join('\n\n');
const time='2026-12-07T06:00:00.000Z';
const doc={id:'ui-doc',title:'实验记录规范（合成验收）',material:'sop',fileName:'ui-fixture.txt',byteSize:body.length,contentHash:'a'.repeat(64),status:'ready',chunkCount:3,embeddedChunkCount:3,ingestNote:null,createdAt:time,firstChunkId:'ui-chunk',indexVersion:INDEX_VERSION,knowledgeEntryId:null,uploadedById:'ui-admin',uploadedByName:'合成验收'};
const sources=[['ui-doc','document',doc.title,body],['ui-sop','document','实验方法（合成验收）',body],['ui-rule','document','实验制度（合成验收）',quote]].map(([id,kind,title,text])=>({id,kind,title,body:text,workspaceId:'ui-lab',revision:2,currentRevision:2,contentHash:'a'.repeat(64),metadata:{fileName:'ui-fixture.txt',question:title,conditions:['日常实验'],counterexamples:[]}}));
const sourceRef={kind:'document',sourceId:'ui-doc',workspaceId:'ui-lab',revision:'2',contentHash:'a'.repeat(64),locator:{chunkId:'ui-chunk',page:1,sectionPath:['操作规范']}};
const citation={id:'E1',sourceType:'knowledge',source:sourceRef,title:doc.title,score:1,excerpt:quote,quote,originalChars:body.length,sourceVersion:'2'};
const response={runId:'ui-run',question:'实验记录需要保留什么？',answer:{answer:'应保留日期、条件和原始结果。[E1]\n\n## 详细说明\n\n计算使用 $x_i^2$。\n\n| 项目 | 依据 |\n| --- | --- |\n| 日期 | [E2] |',citations:[citation,{...citation,id:'E2',source:{...sourceRef,locator:{chunkId:'ui-chunk-2',page:2,sectionPath:['操作规范']}}}],evidenceGaps:[],limits:['适用于本实验室日常记录。'],confidenceNotes:['原始数据另行保存。'],conflicts:[],warnings:[],verification:{status:'not_checked',claims:[],counts:{supported:0,contradicted:0,unverified:0}},usage:{inputTokens:0,outputTokens:0,cacheReadTokens:0,cacheWriteTokens:0,costUsd:0},rounds:1,durationMs:1400},delivery:{status:'verified',stopReason:'completed',evidenceCount:1,contextChars:body.length,verifiedClaimIds:[],unverifiedClaimIds:[]}};
response.answer.blocks = {version:1, items:[
 {kind:'papers',evidenceIds:['E1']},
 {kind:'comparison',metric:'召回率',dataset:'测试集',setting:'相同阈值',protocol:'逐题核对',unit:'%',points:[
  {evidenceId:'E1',value:'85.0'}, {evidenceId:'E2',value:'92.5'},
 ]},
]};
const events=new EventEmitter(),writes=[],reads=[],errors=[],checks=[];let held,revoked=false,indexFailed=true,note;
const summary=(s,role)=>({id:s.id,workspaceId:s.workspaceId,kind:s.kind,title:s.title,revision:String(s.revision),state:'published',visibility:'workspace',indexState:'ready',grounded:true,canEdit:role!=='member',canDelete:role==='admin',directoryId:null,updatedAt:time});
const json=(res,data,status=200)=>res.writeHead(status,{'content-type':'application/json'}).end(JSON.stringify(data));
const api=createServer(async(req,res)=>{try{const incoming=[];for await(const chunk of req)incoming.push(chunk);const url=new URL(req.url,'http://127.0.0.1:4359'),path=decodeURIComponent(url.pathname),role=req.headers['x-ui-role']??'admin';let data={};if(req.headers['content-type']?.includes('application/json')&&incoming.length)data=JSON.parse(Buffer.concat(incoming).toString());
 if(req.method==='GET')reads.push(path+url.search);
 if(req.method!=='GET'&&!path.endsWith('/read'))writes.push({path,data});
 if(path==='/api/v1/auth/login'&&role==='anonymous')return json(res,{error:{code:'unauthenticated',title:'登录失败',message:'用户名或口令不正确。',requestId:'ui-login-denied',retryable:false}},401);
 if(path==='/api/v1/auth/me'&&role==='anonymous')return json(res,{error:{code:'unauthenticated',message:'请登录',requestId:'ui-fixture',retryable:false}},401);
 if(path==='/api/v1/auth/me')return json(res,{user:{id:'ui-'+role,username:'ui-'+role,displayName:'合成验收',role,groupId:null},permissions:permissionsOf(role)});
 if(path==='/api/v2/workspaces')return json(res,{version:2,legacyWorkspaceId:'ui-lab',workspaces:[{id:'ui-lab',name:'界面验收课题组',role,status:'active',revision:1}]});
 if(path==='/api/v2/sources')return json(res,sourceListResponse(revoked?[]:sources.map(s=>summary(s,role)),url.searchParams));
 if(path==='/api/v2/sources/read'){if(revoked)return json(res,{error:{code:'permission_denied',message:'资料权限已撤回',requestId:'ui-fixture',retryable:false}},403);const item=sources.find(s=>s.id===data.source.sourceId);return json(res,{source:data.source,title:item.title,body:item.body,metadata:item.metadata});}
 if(path.match(/^\/api\/v2\/sources\/[^/]+$/)){if(revoked)return json(res,{error:{code:'permission_denied',message:'资料权限已撤回',requestId:'ui-fixture',retryable:false}},403);const item=sources.find(s=>s.id===path.split('/').at(-1));return json(res,{version:2,source:{...item,canEdit:role==='admin',revision:Number(url.searchParams.get('revision')??2)}});}
 if(path==='/api/v2/sources/ui-doc/original')return res.writeHead(200,{'content-type':'application/octet-stream'}).end(body);
 if(path.endsWith('/versions'))return json(res,{versions:[{revision:2},{revision:1}]});
 if(path.endsWith('/dependencies'))return json(res,{sources:[]});
 if(path==='/api/v2/directories')return json(res,{directories:[]});
 if(path==='/api/v1/research-topics')return json(res,{items:[{id:'ui-topic',title:'界面研究课题',revision:1}],nextOffset:null});
 if(path==='/api/v1/research-topics/ui-topic')return json(res,{id:'ui-topic',title:'界面研究课题',revision:1});
 if(path==='/api/v1/research-topics/ui-topic/history')return json(res,{items:[{id:'ui-topic-run',question:'当前课题已保存的研究',status:'completed',revision:1,error:null,response,started_at:time}],nextOffset:null});
 if(path.endsWith('/events'))return json(res,{events:[]});
 if(path==='/api/v2/chat/history')return json(res,{items:url.searchParams.get('view')==='groups'?[{id:'legacy:ui-old',title:'旧版本记录',count:1,latestId:'research:ui-old',latestAt:time}]:url.searchParams.has('group')?[]:[{id:'research:ui-old',originalId:'ui-old',kind:'research',question:'旧版本记录',status:'completed',createdAt:time}],hasMore:false});
 if(path==='/api/v2/chat/history/research:ui-old')return json(res,{kind:'research',question:'旧版本记录',response:{...response,runId:'ui-old',answer:{...response.answer,citations:[{...citation,source:{...sourceRef,revision:'1'},sourceVersion:'1'}]}}});
 if(path==='/api/v1/documents'&&req.method==='GET'){const failed=url.searchParams.get('status')==='failed';if(!failed&&url.searchParams.get('limit')==='200'&&url.searchParams.get('offset')==='0')return json(res,{items:Array.from({length:200},(_,i)=>({...doc,id:'older-'+i,title:'其他文档 '+i}))});return json(res,{items:failed?(indexFailed?[{...doc,status:'failed',ingestNote:'合成解析失败，请重试'}]:[]):[doc],total:failed?(indexFailed?1:0):1});}
 if(path==='/api/v1/documents/ui-doc/reindex'){indexFailed=false;return json(res,{document:doc,ingest:{chunkCount:3,embeddedChunkCount:3,warnings:[]}});}
 if(path==='/api/v1/documents'&&req.method==='POST'){const job={jobId:'ui-upload',documentId:doc.id,fileName:'ui-upload.txt',title:'合成上传',status:'COMPLETED',ingest:{chunkCount:3,embeddedChunkCount:3,warnings:[]},error:null,createdAt:time,updatedAt:time};return json(res,{job,duplicated:false});}
 if(path==='/api/v1/research-notes'&&req.method==='POST'){note={...data,id:'ui-note',revision:1,createdAt:time,updatedAt:time,runs:data.runs.map(run=>({...run,question:response.question,sources:[]}))};return json(res,note);}
 if(path==='/api/v1/research-notes/ui-note')return json(res,note);
 if(path==='/api/v1/research-notes')return json(res,{items:note?[note]:[],nextOffset:null});
 if(path==='/api/v1/ask/stream'){res.writeHead(200,{'content-type':'text/event-stream','cache-control':'no-cache'});res.flushHeaders();held=res;events.emit('stream',res);return;}
 return json(res,{version:2,items:[],jobs:[],topics:[],sources:[],hasMore:false,nextOffset:null,feedback:null});
 }catch(error){json(res,{error:{code:'internal',message:error.message,requestId:'ui-fixture',retryable:false}},500);}});
let web,browser,debugPage;
async function shot(page,name){await page.screenshot({path:resolve(output,name+'.png'),fullPage:false,animations:'disabled'});}
async function checkResearchLayout(page,width) {
 const input=page.locator('.research-question-composer textarea');
 await input.waitFor();
 assert.equal(await input.evaluate(el=>getComputedStyle(el).fontSize),'17px');
 if(width!==1920)return;
 await page.getByRole('separator',{name:'调整回答与侧栏宽度'}).waitFor();
 const {workspace,answer,sidebar}=await page.locator('.research-split').evaluate(el=>({
  workspace:el.getBoundingClientRect().width,
  answer:el.querySelector('.ask-conversation').getBoundingClientRect().width,
  sidebar:el.querySelector('.research-side').getBoundingClientRect().width,
 }));
 assert.ok(Math.abs(answer-(workspace-16)*0.7)<1,'回答区应占可用宽度的 70%');
 assert.ok(Math.abs(sidebar-(workspace-16)*0.3)<1,'侧栏应占可用宽度的 30%');
 const paragraph = page.locator('.ask-note-content .answer-body').first();
 const reading = await paragraph.evaluate(el => ({width:el.getBoundingClientRect().width, font:parseFloat(getComputedStyle(el).fontSize)}));
 assert.equal(reading.font, 17);
 assert.ok(reading.width <= 46 * reading.font + 1, '宽屏长文的行宽应控制在 46em 以内');
}
async function noOverflow(page){assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false,'Horizontal overflow '+page.url());}
async function checkLibraryContrast(page) {
 const metadata = page.locator('.library-identity p span').first();
 await metadata.waitFor();
 const pairs = await page.locator('.library-list').evaluate(list => {
   const text = getComputedStyle(list.querySelector('.library-identity p span'));
   const input = getComputedStyle(list.querySelector('.library-searchbar input'));
   const primary = getComputedStyle(document.querySelector('.kp-page-heading .ui-primary'));
   return [
     [text.color, getComputedStyle(list).backgroundColor, 4.5, '资料元数据'],
     [input.borderTopColor, input.backgroundColor, 3, '搜索框边界'],
     [primary.color, primary.backgroundColor, 4.5, '主操作文字'],
   ];
 });
 function luminance(rgb) {
   const channels = rgb.match(/[\d.]+/g).slice(0, 3).map(Number).map(value => value / 255);
   const [r, g, b] = channels.map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4);
   return .2126 * r + .7152 * g + .0722 * b;
 }
 for (const [foreground, background, minimum, label] of pairs) {
   const fg = luminance(foreground), bg = luminance(background);
   const ratio = (Math.max(fg, bg) + .05) / (Math.min(fg, bg) + .05);
   assert.ok(ratio >= minimum, `${label}对比度 ${ratio.toFixed(2)} 低于 ${minimum}`);
 }
}
async function checkEvidenceEntry(page) {
 const entry = page.getByRole('button', {name:'引用来源（1 份）'});
 const sourcesTab = page.getByRole('button', {name:'源文档', exact:true});
 await entry.click();
 await sourcesTab.waitFor();
 assert.equal(await sourcesTab.getAttribute('aria-pressed'), 'true');
 await page.waitForFunction(() => document.activeElement?.textContent === '源文档');
}
async function checkReaderResize(page) {
 await page.setViewportSize({width:1100, height:760});
 const title = page.getByRole('button', {name:doc.title, exact:true});
 await title.click();
 const dock = page.getByRole('complementary', {name:'来源阅读器'});
 await dock.getByText(quote, {exact:false}).first().waitFor();
 assert.equal(Math.round((await dock.boundingBox()).width), 360);
 await noOverflow(page);
 await page.setViewportSize({width:768, height:760});
 const drawer = page.getByRole('dialog', {name:'原文阅读'});
 await drawer.getByRole('button', {name:'关闭阅读器', exact:true}).click();
 assert.ok(await title.evaluate(el => document.activeElement === el));
 await page.setViewportSize({width:1600, height:1050});
}
async function checkSavedCitations(page) {
 const saved = {
   question:response.question, turnId:'ui-quick', threadId:'ui-thread', status:'completed', sourceIds:null, conditions:[],
   answer:{version:2, mode:'evidence_only', text:quote, diagnostics:[], citations:[{source:sourceRef, title:doc.title, excerpt:quote}]},
 };
 await page.route('**/api/v2/chat/history/*ui-quick', route => route.fulfill({json:saved}));
 await page.goto('http://127.0.0.1:4358/workbench?turn=ui-quick');
 const source = page.getByRole('region', {name:'回答引用'}).getByRole('button', {name:/实验记录规范/});
 await source.click();
 assert.equal(await page.locator('.source-full-text mark:not(.query-match)').innerText(), quote);
}
async function checkAnswerToolbar(page) {
 await page.goto('http://127.0.0.1:4358/workbench?mode=deep');
 const answer=page.getByRole('article',{name:'回答',exact:true});
 await answer.waitFor();
 const toolbar=answer.getByRole('group',{name:'回答工具'});
 assert.deepEqual(await toolbar.getByRole('button').allTextContents(),['引用来源（1 份）','复制','更多']);
 const more=toolbar.getByRole('button',{name:'回答更多操作'});
 const beforeMenu=writes.length;
 await more.click();
 await page.getByRole('menuitem',{name:'回答说明'}).click();
 await answer.getByRole('region',{name:'回答说明',exact:true}).waitFor();
 assert.equal(writes.length,beforeMenu);
 await answer.getByRole('button',{name:'收起回答工具'}).click();
 await toolbar.getByRole('button',{name:'复制',exact:true}).click();
 await toolbar.getByRole('button',{name:'已复制',exact:true}).waitFor();
 const copied=await page.evaluate(()=>navigator.clipboard.readText());
 assert(copied.includes(response.answer.answer),'折叠正文、原始公式、表格与全部引用可以完整复制');
 assert(copied.includes(doc.title+' [E1]\n  '+quote));
 assert(copied.includes('召回率 · 测试集 · 相同阈值 · 逐题核对'));
 assert(copied.includes(doc.title+' [E2]：92.5 %'));
 await more.press('ArrowDown');
 await page.getByRole('menuitem',{name:'保存完整回答为笔记'}).click();
 await page.getByRole('status').filter({hasText:'已保存到私人笔记'}).waitFor();
 const saved=writes.filter(w=>w.path==='/api/v1/research-notes');
 assert.equal(saved.length,1);
 assert(saved[0].data.body.includes(doc.title+' [第 1 轮 · E2]：92.5 %'));
 assert.equal(writes.filter(w=>w.path.includes('/proposals')||w.path.includes('/transition')).length,0);
 checks.push('复制保留公式、表格、资料摘录及带来源的指标值，私人笔记保留引用轮次');
 return answer;
}
async function checkSourceGroups(page) {
 await page.setViewportSize({width:360,height:900});
 await page.goto('http://127.0.0.1:4358/workbench?mode=deep');
 const beforeEvidence = writes.length;
 await checkEvidenceEntry(page);
 const locations=page.getByRole('region',{name:'本轮引用来源'});
 assert.equal(await locations.locator('summary').count(),1);
 assert.match(await locations.locator('summary').innerText(),/2 处引用/);
 const secondLocation=locations.getByRole('link',{name:'引用 2 · 第 2 页 · 操作规范'});
 await secondLocation.press('Enter');
 await page.getByRole('complementary',{name:'会话与资料'}).locator('.source-full-text mark:not(.query-match)').waitFor();
 assert.equal(await page.getByRole('combobox',{name:'选择资料与引用位置'}).inputValue(),'1');
 await page.getByRole('button',{name:'← 返回资料列表'}).click();
 await page.waitForFunction(el=>document.activeElement===el,await secondLocation.elementHandle());
 await page.getByRole('button',{name:'问答',exact:true}).click();
 await checkEvidenceEntry(page);
 assert.equal(writes.length, beforeEvidence);
 checks.push('同一资料的两处引用合并计数，手机可打开指定位置并返回问答');
 await noOverflow(page);
}
async function checkFullWorkspace(page) {
 await page.goto('http://127.0.0.1:4358/library');await page.getByRole('button',{name:'导入资料',exact:true}).waitFor();await page.getByRole('navigation',{name:'资料类型'}).getByRole('button',{name:'论文',exact:true}).waitFor();await shot(page,'library-1600');
 await page.locator('.knowledge-row').filter({hasText:doc.title}).getByRole('link',{name:'提问',exact:true}).click();await page.locator('#knowledge-question').waitFor();assert.match(await page.locator('#knowledge-question').inputValue(),/实验记录规范/);assert.equal(writes.filter(w=>w.path==='/api/v1/ask/stream').length,0);await page.goto('http://127.0.0.1:4358/library');await page.getByRole('button',{name:'导入资料',exact:true}).waitFor();checks.push('资料提问进入研究分析且不自动发送');
 await checkReaderResize(page);
 checks.push('紧凑桌面显示 360px 原文侧栏，缩窄后原文转入抽屉并归还焦点');
 await checkSavedCitations(page);
 checks.push('已保存的检索回答直接列出依据，一次点击可核对原文命中');
 await page.goto('http://127.0.0.1:4358/library');
 const prior=writes.length;await page.getByRole('button',{name:'资料库更多操作'}).click();await page.getByRole('menuitem',{name:'导入与批量处理'}).waitFor();assert.equal(writes.length,prior);await page.keyboard.press('Escape');await page.waitForFunction(()=>document.activeElement?.getAttribute('aria-label')==='资料库更多操作');
 await page.getByRole('button',{name:'导入资料',exact:true}).click();const upload=page.getByRole('dialog',{name:'上传文档'});await upload.waitFor();assert.equal(await upload.getByRole('button',{name:'加入上传队列'}).isEnabled(),false);await upload.locator('input[type=file]').setInputFiles({name:'ui-upload.txt',mimeType:'text/plain',buffer:Buffer.from('合成界面验收')});await upload.getByRole('checkbox',{name:'我已阅读并理解',exact:true}).check();const uploadDone=page.waitForResponse(r=>r.url().endsWith('/api/v1/documents')&&r.request().method()==='POST');await upload.getByRole('button',{name:'加入上传队列'}).click();await uploadDone;await upload.waitFor({state:'hidden'});assert.equal(writes.filter(w=>w.path==='/api/v1/documents').length,1);checks.push('导入使用原上传授权及后台队列');
 await page.getByRole('button',{name:'更多操作：'+doc.title}).click();
 assert.equal(await page.getByRole('menuitem',{name:/打开资料|就此资料提问|版本记录|查看原件/}).count(),0);
 await page.getByRole('menuitem',{name:'删除文档'}).click();
 const confirmation=page.getByRole('dialog',{name:'删除知识库文档'});
 await confirmation.getByRole('button',{name:'取消'}).click();
 await page.getByRole('button',{name:'更多操作：'+doc.title}).click();
 await page.getByRole('menuitem',{name:'文档维护'}).click();
 const tools=page.getByRole('dialog',{name:'文档维护'});
 await tools.getByRole('button',{name:'文档操作：'+doc.title}).click();
 assert.ok(reads.some(path=>path.includes('/documents?limit=200&offset=200')));
 await page.getByRole('menuitem',{name:/重建索引/}).waitFor();
 await page.keyboard.press('Escape');await tools.getByRole('button',{name:'返回资料库'}).click();
 checks.push('行内删除直接打开确认，解析与重建可在维护入口找到');
 await page.getByRole('textbox',{name:'搜索知识标题'}).fill('不存在的合成资料');await page.getByRole('heading',{name:'没有匹配的资料',exact:true}).waitFor();await page.getByRole('textbox',{name:'搜索知识标题'}).clear();
 await page.getByRole('button',{name:'资料库更多操作'}).click();await page.getByRole('menuitem',{name:'失败文档与重试'}).click();const failedTools=page.getByRole('dialog',{name:'导入与批量处理'});await failedTools.getByRole('button',{name:'文档操作：'+doc.title}).click();await page.getByRole('menuitem',{name:/重建索引/}).click();await failedTools.getByRole('status').filter({hasText:'重建完成'}).waitFor();assert.equal(writes.filter(w=>w.path.endsWith('/reindex')).length,1);await failedTools.getByRole('button',{name:'返回资料库'}).click();checks.push('空结果提示与失败文档重试保留');
 const answer=await checkAnswerToolbar(page);
 await page.locator('.cite-mark').first().click();const reader=page.getByRole('complementary',{name:'会话与资料'});await reader.waitFor();await reader.locator('.source-full-text mark:not(.query-match)').waitFor();assert.equal(await reader.locator('.source-full-text').innerText(),body);assert.equal(await reader.locator('.source-full-text mark:not(.query-match)').innerText(),quote);assert.equal(await reader.getByRole('button',{name:'全文',exact:true}).count(),1);assert.equal(await reader.getByRole('combobox',{name:'选择资料与引用位置'}).inputValue(),'0');await shot(page,'reader-1600');await reader.getByRole('button',{name:/^← 返回/u}).click();await reader.getByRole('button',{name:'历史记录',exact:true}).click();
 const history=reader;await history.waitFor();await history.getByRole('button',{name:'全部历史',exact:true}).click();await history.getByRole('button',{name:'旧版本记录',exact:false}).click();await page.getByRole('button',{name:doc.title,exact:false}).click();const historical=reader;await historical.waitFor();await historical.getByText('历史版本 1 · 当前版本为 2',{exact:true}).waitFor();assert.match(await historical.locator('.source-full-text').innerText(),/完整正文终点/);await historical.getByRole('button',{name:'← 返回历史记录',exact:true}).click();checks.push('全文/高亮/旧引用版本与统一历史保留');
 for(const width of [360,768,1280,1600,1920]){await page.setViewportSize({width,height:1050});for(const path of ['/library','/drafts','/workbench']){await page.goto('http://127.0.0.1:4358'+path+(path==='/workbench'?'?mode=deep':''));await page.getByRole('heading',{level:1}).waitFor();await noOverflow(page);if(path==='/workbench')await checkResearchLayout(page,width);await shot(page,path.slice(1)+'-'+width);}if(width===360){await page.getByRole('button',{name:'展开或收起导航'}).click();const nav=page.getByRole('dialog',{name:'导航',exact:true});await nav.waitFor();await nav.getByRole('link',{name:'资料库',exact:true}).click();await page.getByRole('heading',{name:'资料库',exact:true}).waitFor();await nav.waitFor({state:'hidden'});}}
 checks.push('核心三入口五档宽度与手机导航，提问框 17px，宽屏回答与侧栏 70/30');
 await page.setViewportSize({width:1600,height:1050});await page.goto('http://127.0.0.1:4358/workbench?mode=deep');await answer.waitFor();const input=page.getByRole('textbox',{name:'继续分析',exact:true});await input.fill('键盘发送验收');await input.press('Shift+Enter');assert.match(await input.inputValue(),/\n/);assert.equal(writes.filter(w=>w.path==='/api/v1/ask/stream').length,0);const pending=once(events,'stream');await input.press('Enter');await pending;await page.getByRole('button',{name:'停止',exact:true}).waitFor();await page.locator('.ask-query-details summary').getByLabel('本次查询耗时').waitFor();assert.equal(await page.locator('.ask-composer-meta .ask-query-timing').count(),0);await page.getByRole('button',{name:'停止',exact:true}).click();await page.getByRole('button',{name:'继续分析',exact:true}).waitFor();assert.equal(writes.filter(w=>w.path==='/api/v1/ask/stream').length,1);checks.push('Enter发送/Shift换行/停止不重复提交');
 for(const role of ['member','mentor']){const c=await browser.newContext({viewport:{width:1280,height:980},extraHTTPHeaders:{'x-ui-role':role},reducedMotion:'reduce'});const p=await c.newPage();p.on('pageerror',e=>errors.push(e.message));await p.goto('http://127.0.0.1:4358/library');await p.getByRole('heading',{name:'资料库',exact:true}).waitFor();if(role==='member')assert.equal(await p.getByRole('button',{name:'平台管理',exact:true}).count(),0);const menu=p.getByRole('button',{name:'更多操作：'+doc.title});
 await p.getByRole('button',{name:doc.title,exact:true}).waitFor();
 if(role==='mentor'){
   await menu.click();assert.equal(await p.getByRole('menuitem',{name:'删除文档'}).count(),0);
   await p.getByRole('menuitem',{name:'文档维护'}).waitFor();
   assert.equal(await p.getByRole('menu').evaluate(e=>getComputedStyle(e).animationName),'none');await p.keyboard.press('Escape');
 }else assert.equal(await menu.count(),0);
 await c.close();}
 checks.push('成员/审核者权限与减少动效');
 await page.goto('http://127.0.0.1:4358/workbench?mode=deep&topic=ui-topic');await answer.waitFor();const callsBeforeHistory=writes.length;const topicHistory=page.getByRole('complementary',{name:'会话与资料'});await topicHistory.getByRole('button',{name:'当前会话',exact:true}).click();await topicHistory.getByRole('button',{name:'当前课题已保存的研究',exact:true}).click();await topicHistory.waitFor({state:'visible'});assert.equal(writes.length,callsBeforeHistory);checks.push('当前研究课题历史已迁入统一历史，读取不续跑');
 await checkSourceGroups(page);
 await page.goto('http://127.0.0.1:4358/library');
 const topbar = page.getByRole('banner');
 await topbar.getByRole('button', {name:'全局搜索', exact:true}).waitFor();
 assert.equal(await topbar.getByRole('button', {name:/最近消息|最近入库|任务中心/}).count(), 0);
 assert.equal(await topbar.getByRole('link', {name:'任务中心'}).count(), 0);
 const navTrigger=page.getByRole('button',{name:'展开或收起导航'});
 const drawer=page.getByRole('dialog',{name:'导航',exact:true});
 await navTrigger.click();
 await drawer.getByRole('button',{name:'关闭导航'}).click();
 await drawer.waitFor({state:'hidden'});
 assert.ok(await navTrigger.evaluate(el=>el===document.activeElement));
 await navTrigger.click();
 await drawer.getByRole('link',{name:'资料库',exact:true}).click();
 await drawer.waitFor({state:'hidden'});
 await page.getByRole('button',{name:'全局搜索',exact:true}).click();
 const palette=page.getByRole('dialog',{name:'全局搜索'});
 const combo=palette.getByRole('combobox',{name:'搜索页面和资料'});
 await combo.fill('无快捷匹配的测试词');
 await palette.getByText(/没有快捷匹配/).waitFor();
 await combo.press('Tab');
 const closeSearch=palette.getByRole('button',{name:'关闭全局搜索'});
 assert.ok(await closeSearch.evaluate(el=>el===document.activeElement));
 await closeSearch.press('Tab');
 assert.ok(await combo.evaluate(el=>el===document.activeElement));
 await combo.press('Escape');
 await palette.waitFor({state:'hidden'});
 assert.ok(await page.getByRole('button',{name:'全局搜索',exact:true}).evaluate(el=>el===document.activeElement));
 await page.goto('http://127.0.0.1:4358/experience?focus=ui-doc#source');
 await page.waitForURL(u=>u.pathname==='/library'&&u.searchParams.get('material')==='experience'&&u.searchParams.get('focus')==='ui-doc'&&u.hash==='#source');
 await page.goto('http://127.0.0.1:4358/missing-bookmark');
 await page.getByRole('heading',{name:'页面未找到'}).waitFor();
 await page.getByRole('link',{name:'返回首页'}).click();
 await page.waitForURL(u=>u.pathname==='/');
 checks.push('手机抽屉关闭与焦点归还、搜索键盘操作、旧书签及未知路径恢复');

 const anonymous=await browser.newContext({viewport:{width:360,height:900},extraHTTPHeaders:{'x-ui-role':'anonymous'}});
 const login=await anonymous.newPage();
 await login.goto('http://127.0.0.1:4358/login');
 const submit=login.getByRole('button',{name:'登录',exact:true});
 await submit.waitFor();
 await noOverflow(login);
 await shot(login,'login-360');
 await submit.click();
 await login.getByRole('alert').getByText('请填写用户名与密码。').waitFor();
 await login.getByLabel('用户名',{exact:true}).fill('合成账号');
 await login.getByLabel('密码',{exact:true}).fill('fixture');
 await submit.click();
 const failure=login.getByRole('alert');
 await failure.getByText('用户名或密码不正确，请检查后重新登录。').waitFor();
 assert.equal(await failure.getByText(/ui-login-denied/).isVisible(),false);
 await shot(login,'login-360-error');
 await failure.getByText('查看错误详情').click();
 await failure.getByText(/ui-login-denied/).waitFor();
 await login.getByLabel('密码',{exact:true}).fill('updated');
 await failure.waitFor({state:'hidden'});
 await anonymous.close();
 checks.push('登录窄屏、空输入、错误提示、诊断详情与更正');
 await page.setViewportSize({width:1600,height:1050});
 await page.goto('http://127.0.0.1:4358/library');
 await checkLibraryContrast(page);
 const accountSidebar=page.getByRole('complementary',{name:'主导航'});
 await accountSidebar.getByRole('button',{name:'切换为深色主题'}).click();
 await page.waitForFunction(()=>document.documentElement.dataset.theme==='dark');
 await page.evaluate(()=>Promise.all(document.getAnimations().filter(a=>a.effect?.getTiming().iterations!==Infinity).map(a=>a.finished.catch(()=>{}))));
 await noOverflow(page);
 await checkLibraryContrast(page);
 await shot(page,'library-dark-1600');
 await accountSidebar.getByRole('button',{name:'切换为浅色主题'}).click();
 checks.push('明暗主题切换、资料元数据、搜索框边界和主操作文字对比度');
 await page.goto('http://127.0.0.1:4358/workbench?mode=deep');revoked=true;await page.getByRole('article',{name:'回答',exact:true}).locator('.cite-mark').first().click();await page.getByText('此证据不可读取，可能已失效或当前账号无权查看。',{exact:true}).waitFor();assert.equal(await page.locator('.source-full-text').count(),0);checks.push('撤权来源无缓存正文回退');
 await page.setViewportSize({width:360,height:900});
 let releaseJobs;
 const slowJobs = new Promise(resolve=>{releaseJobs=resolve;});
 let failJobs=false;
 await page.route('**/api/v2/knowledge-jobs?view=summary', async route=>{
   await slowJobs;
   if(failJobs) return route.fulfill({status:503,json:{error:{code:'upstream_unavailable',title:'暂时不可用',message:'请稍后重试',requestId:'ui-jobs',retryable:true}}});
   return route.fulfill({json:{version:2,jobs:[{id:'ui-running',kind:'answer',status:'running',progress:50,cancelRequested:true,updatedAt:time}]}});
 });
 await page.goto('http://127.0.0.1:4358/tasks?tab=generation');
 const tasks=page.locator('main');
 await tasks.getByRole('status').filter({hasText:'正在读取任务…'}).waitFor();
 assert.equal(await tasks.getByRole('heading',{name:'没有处理任务'}).count(),0);
 releaseJobs();
 await tasks.getByText('正在取消',{exact:true}).waitFor();
 assert.equal(await tasks.getByRole('button',{name:'取消',exact:true}).count(),0);
 assert.equal(await tasks.getByRole('link',{name:'查看进度'}).getAttribute('href'),'/workbench?job=ui-running');
 await noOverflow(page);
 assert.ok(await tasks.locator('.kp-table-scroll').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
 await shot(page,'tasks-360');
 failJobs=true;
 await tasks.getByRole('button',{name:'刷新状态'}).click();
 await tasks.getByRole('alert').waitFor();
 assert.equal(await tasks.getByRole('heading',{name:'没有处理任务'}).count(),0);
 failJobs=false;
 await tasks.getByRole('button',{name:'重新读取'}).click();
 await tasks.getByRole('link',{name:'查看进度'}).waitFor();
 await tasks.getByRole('link',{name:'查看进度'}).click();
 await page.waitForURL('**/workbench?job=ui-running');
 await page.goBack();
 await tasks.getByRole('link',{name:'查看进度'}).waitFor();
 checks.push('任务中心区分读取中、失败和取消中；可恢复，手机无需横向滑动查看操作');
}
try{
 api.listen(4359,'127.0.0.1');await once(api,'listening');web=await preview({configFile:false,root:resolve('apps/web'),build:{outDir:resolve(process.env.KP_LIBRARY_DIST??'apps/web/dist')},preview:{host:'127.0.0.1',port:4358,strictPort:true,proxy:{'/api':'http://127.0.0.1:4359'}}});
 browser=await chromium.launch({headless:true,executablePath:process.env.KP_UI_BROWSER});const context=await browser.newContext({viewport:{width:1600,height:1050},extraHTTPHeaders:{'x-ui-role':'admin'},permissions:['clipboard-read','clipboard-write']});
 await context.addInitScript(({response})=>{localStorage.setItem('knowpilot.ask.consent.v3','1');sessionStorage.setItem('knowpilot.ask.tab.v1',JSON.stringify({scope:'ui-admin:admin',turns:[{question:response.question,response}]}));},{response});
 const page=await context.newPage();debugPage=page;page.on('pageerror',e=>errors.push(e.message));
 if(process.argv.includes('--answer')){
  await checkAnswerToolbar(page);
  await checkSourceGroups(page);
 }else await checkFullWorkspace(page);
 assert.deepEqual(errors,[]);const result={status:'PASS',checks,errors,externalModelCalls:0,realBusinessWrites:0,fixtureWrites:writes.map(w=>w.path)};await writeFile(resolve(output,'core-result.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result));
}catch(error){if(debugPage&&!debugPage.isClosed())await shot(debugPage,'failure');await writeFile(resolve(output,'failure.json'),JSON.stringify({message:error.message,checks,errors},null,2));throw error;}finally{held?.end();await browser?.close();await web?.close();api.closeAllConnections();await new Promise(r=>api.close(r));}
