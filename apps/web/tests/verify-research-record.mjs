import {createServer} from 'node:http';
import {once} from 'node:events';
import {mkdir,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';
import {preview} from 'vite';
import {permissionsOf} from '@knowpilot/shared';
const {chromium}=await import(pathToFileURL(resolve(process.env.KP_UI_PLAYWRIGHT)).href);
const output=resolve(process.env.KP_UI_ARTIFACTS ?? 'tmp/research-records');await mkdir(output,{recursive:true});
const time='2026-12-07T12:00:00Z',quote='实验结论应结合适用条件核对。';
const source={kind:'wiki',sourceId:'record-source',workspaceId:'record-lab-a',revision:'1',contentHash:'a'.repeat(64),locator:{sectionId:'section'}};
const response={runId:'record-run',question:'如何理解实验条件？',answer:{answer:'## 实验结论\n\n'+quote+' [E1]\n\n## 后续研究\n\n继续核对实验细节。',citations:[{id:'E1',sourceType:'knowledge',source,title:'实验手册（合成）',sourceVersion:'1',quote,excerpt:quote,score:1}],evidenceGaps:[],limits:[],confidenceNotes:[],conflicts:[],warnings:[],verification:{status:'not_checked',claims:[],counts:{supported:0,contradicted:0,unverified:0}},usage:{inputTokens:0,outputTokens:0,cacheReadTokens:0,cacheWriteTokens:0,costUsd:0},rounds:1,durationMs:1200},delivery:{status:'verified',stopReason:'completed',evidenceCount:1,contextChars:quote.length,verifiedClaimIds:[],unverifiedClaimIds:[]}};
const old={id:'existing-note',title:'已有研究记录',body:'保留原始段落。',tags:['实验'],revision:2,createdAt:time,updatedAt:time,runs:[{runId:'old-run',mode:'reference',question:'旧研究',sources:[]}]};
const notes=new Map([[old.id,structuredClone(old)]]),owners=new Map([[old.id,'record-lab-a']]);
const writes=[],reads=[],errors=[],checks=[],dialogs=[];let failedSave=false,denied=false,nextId=1;
const json=(res,data,status=200)=>res.writeHead(status,{'content-type':'application/json'}).end(JSON.stringify(data));
const fail=(res,status,code,message)=>json(res,{error:{title:'请求未完成',code,message,requestId:'record-fixture',retryable:status>=500}},status);
const api=createServer(async(req,res)=>{try{
 const parts=[];for await(const p of req)parts.push(p);const data=parts.length?JSON.parse(Buffer.concat(parts).toString()):{};
 const url=new URL(req.url,'http://127.0.0.1:4375'),path=url.pathname,workspace=req.headers['x-knowpilot-workspace']??'record-lab-a';
 if(req.method==='GET')reads.push(path);else if(!path.endsWith('/read'))writes.push({path,data});
 if(path==='/api/v2/workspaces')return json(res,{version:2,legacyWorkspaceId:'record-lab-a',workspaces:['a','b'].map(s=>({id:'record-lab-'+s,name:s==='a'?'本实验室':'另一课题组',role:'admin',status:'active',revision:1}))});
 if(path==='/api/v1/auth/me')return json(res,{user:{id:'record-admin',username:'record-admin',displayName:'合成验收',role:'admin',groupId:null},permissions:permissionsOf('admin')});
 if(path==='/api/v1/research-notes'&&req.method==='POST'){
   const id='new-note-'+nextId++,item={...data,id,revision:1,createdAt:time,updatedAt:time,runs:(data.runs??[]).map(run=>({...run,question:'合成问答',sources:[]}))};
   notes.set(id,item);owners.set(id,workspace);return json(res,item);
 }
 if(path==='/api/v1/research-notes')return json(res,{items:[...notes.values()].filter(n=>owners.get(n.id)===workspace),nextOffset:null});
 if(path.startsWith('/api/v1/research-notes/')){
   const id=path.split('/').at(-1),item=notes.get(id);
   if(!item)return fail(res,404,'not_found','记录不存在');
   if(denied||owners.get(id)!==workspace)return fail(res,403,'permission_denied','无权读取这份研究记录');
   if(req.method==='PATCH'){
     if(failedSave){failedSave=false;return fail(res,503,'upstream_unavailable','暂时无法保存，请重试');}
     if(data.revision!==item.revision)return fail(res,409,'conflict','记录已有更新');
     const runs=[...item.runs];for(const run of data.appendRuns??[])if(!runs.some(r=>r.runId===run.runId))runs.push({...run,question:'新增问答',sources:[]});
     const next={...item,title:data.title,body:data.body,tags:data.tags,runs,revision:item.revision+1};notes.set(id,next);return json(res,next);
   }
   return json(res,item);
 }
 if(path==='/api/v2/sources/read')return json(res,{source,title:'实验手册（合成）',body:quote,metadata:{}});
 if(path==='/api/v2/sources/record-source')return json(res,{source:{id:'record-source',kind:'wiki',workspaceId:'record-lab-a',title:'实验手册（合成）',body:quote,revision:1,currentRevision:1,metadata:{},canEdit:false}});
 if(path.endsWith('/versions'))return json(res,{versions:[{revision:1}]});if(path.endsWith('/dependencies'))return json(res,{sources:[]});
 return json(res,{version:2,items:[],topics:[],sources:[],jobs:[],hasMore:false,nextOffset:null});
}catch(e){fail(res,500,'internal',e.message);}});
let browser,web,page;
const pane=()=>page.getByRole('complementary',{name:'会话与资料'}).filter({has:page.getByRole('heading',{name:'研究记录',exact:true})});
async function openRecord(){if(await pane().count()===0)await page.getByRole('button',{name:'研究记录',exact:true}).click();await pane().getByRole('textbox',{name:'研究记录正文',exact:true}).waitFor();return pane();}
async function saved(){await pane().getByRole('status').filter({hasText:'研究记录已保存'}).waitFor();await pane().getByRole('textbox',{name:'研究记录正文',exact:true}).waitFor();}
try{
 api.listen(4375,'127.0.0.1');await once(api,'listening');web=await preview({configFile:false,root:resolve('apps/web'),preview:{host:'127.0.0.1',port:4374,strictPort:true,proxy:{'/api':'http://127.0.0.1:4375'}}});
 browser=await chromium.launch({headless:true});const context=await browser.newContext({viewport:{width:1724,height:1000}});await context.addInitScript(({response})=>{if(!sessionStorage.getItem('knowpilot.ask.tab.v1'))sessionStorage.setItem('knowpilot.ask.tab.v1',JSON.stringify({scope:'record-admin:admin',turns:[{question:response.question,response}]}));localStorage.setItem('knowpilot.ask.consent.v3','1');},{response});
 page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>{dialogs.push(d.type());return d.accept();});
 await page.goto('http://127.0.0.1:4374/workbench');await page.getByRole('article',{name:'回答',exact:true}).waitFor();await page.getByRole('button',{name:'当前会话',exact:true}).waitFor();assert.equal(await page.getByRole('textbox',{name:'研究记录正文',exact:true}).count(),0);assert.equal(reads.filter(p=>p.includes('/research-notes')).length,0);assert.equal(writes.length,0);checks.push('普通回答不自动铺目录、空记录或调用模型');
 await openRecord();assert.equal(writes.length,0);const title=pane().getByRole('textbox',{name:'研究记录标题',exact:true}),body=pane().getByRole('textbox',{name:'研究记录正文',exact:true});
 await title.fill('当前课题研究记录');await body.fill('本地草稿：待核实实验条件。');assert.equal(writes.length,0);
 await pane().getByRole('button',{name:'返回历史',exact:true}).click();await openRecord();assert.equal(await body.inputValue(),'本地草稿：待核实实验条件。');
 await page.reload();await page.getByRole('article',{name:'回答',exact:true}).waitFor();await openRecord();assert.equal(await body.inputValue(),'本地草稿：待核实实验条件。');checks.push('关闭和刷新保留当前课题草稿，输入不自动写库');
 await pane().getByRole('button',{name:'保存记录',exact:true}).click();await saved();assert.equal(writes.filter(w=>w.path==='/api/v1/research-notes').length,1);assert.equal(notes.get('new-note-1').body,'本地草稿：待核实实验条件。');
 failedSave=true;await body.fill('保存失败仍保留的编辑。');await pane().getByRole('button',{name:'保存记录',exact:true}).click();await pane().getByText('暂时无法保存，请重试',{exact:true}).waitFor();assert.equal(await body.inputValue(),'保存失败仍保留的编辑。');await pane().getByRole('button',{name:'保存记录',exact:true}).click();await saved();assert.equal(notes.get('new-note-1').body,'保存失败仍保留的编辑。');checks.push('手动新建与更新使用原接口，失败可重试且不丢编辑');
 await pane().getByRole('button',{name:'研究记录更多操作'}).click();await page.getByRole('menuitem',{name:'选择已有记录',exact:true}).click();await page.getByRole('dialog',{name:'选择研究记录'}).getByRole('button',{name:'已有研究记录',exact:true}).click();await page.waitForFunction(()=>document.querySelector('[aria-label="研究记录正文"]')?.value==='保留原始段落。');
 await pane().getByRole('button',{name:'返回历史',exact:true}).click();await openRecord();assert.equal(await title.inputValue(),'已有研究记录');checks.push('已有记录选择可恢复，标签与历史关联保留');
 await page.locator('.ask-note-content .answer-body').first().evaluate(el=>{const range=document.createRange();range.selectNodeContents(el);const selection=window.getSelection();selection.removeAllRanges();selection.addRange(range);});
 const beforeAppend=writes.length;await page.getByRole('button',{name:'保存笔记',exact:true}).click();await page.getByRole('menuitem',{name:'选段加入研究记录',exact:true}).click();await page.waitForFunction(()=>document.querySelector('[aria-label="研究记录正文"]')?.value.includes('[第 2 轮 · E1]'));
 assert.equal(writes.length,beforeAppend);assert.match(await body.inputValue(),/^保留原始段落。/);await pane().getByRole('button',{name:'保存记录',exact:true}).click();await saved();
 const lastPatch=writes.filter(w=>w.path.endsWith('/existing-note')).at(-1);assert.deepEqual(lastPatch.data.tags,['实验']);assert.deepEqual(lastPatch.data.appendRuns,[{runId:'record-run',mode:'selection'}]);assert.deepEqual(notes.get(old.id).runs.map(r=>r.runId),['old-run','record-run']);const afterAppend=await body.inputValue();
 await pane().getByRole('button',{name:'返回历史',exact:true}).click();await openRecord();assert.equal(await body.inputValue(),afterAppend);checks.push('选段先入草稿，保存时带正确引用轮次，重新打开不重复追加');
 const remote=notes.get(old.id);notes.set(old.id,{...remote,body:remote.body+'\n服务器新增内容。',revision:remote.revision+1});await body.fill(afterAppend+'\n本地新增内容。');await pane().getByRole('button',{name:'保存记录',exact:true}).click();await pane().getByRole('region',{name:'记录保存冲突'}).waitFor();assert.match(await body.inputValue(),/本地新增内容/);const untouched=notes.get(old.id).body;
 await pane().getByRole('button',{name:'另存为新记录',exact:true}).click();await saved();assert.equal(notes.get(old.id).body,untouched);assert.deepEqual(notes.get('new-note-2').runs.map(r=>r.runId),['old-run','record-run']);checks.push('版本冲突不覆盖服务器内容，可保留全部来源另存');
 await page.screenshot({path:resolve(output,'record-1724.png')});
 await body.fill('仅本实验室的未保存草稿。');const writesBeforeReading=writes.length;await page.locator('.cite-mark').click();const evidence=page.getByRole('complementary',{name:'会话与资料'});await evidence.locator('.source-full-text').waitFor();await evidence.getByRole('button',{name:'← 返回研究记录',exact:true}).click();await body.waitFor();assert.equal(await body.inputValue(),'仅本实验室的未保存草稿。');assert.equal(writes.length,writesBeforeReading);checks.push('原文阅读替换记录侧栏，返回后未保存编辑仍在');
 const dialogsBeforeWorkspace=dialogs.length;await page.getByRole('combobox',{name:'切换课题组',exact:true}).selectOption('record-lab-b');await page.getByRole('combobox',{name:'切换课题组',exact:true}).locator('option[value="record-lab-b"]').waitFor({state:'attached'});await page.getByRole('article',{name:'回答',exact:true}).waitFor();await openRecord();assert.equal(await body.inputValue(),'');assert.equal(await page.getByText('仅本实验室的未保存草稿。',{exact:true}).count(),0);assert.equal(dialogs.length,dialogsBeforeWorkspace,'Persisted drafts must not interrupt the atomic workspace transition');checks.push('课题组隔离，草稿切组安全保留且不打断切换');
 for(const width of [360,768,1280]){
   await pane().getByRole('button',{name:'返回历史',exact:true}).click();await page.setViewportSize({width,height:900});await openRecord();
   await page.evaluate(()=>Promise.all(document.getAnimations().filter(a=>a.effect?.getTiming().iterations!==Infinity).map(a=>a.finished.catch(()=>{}))));
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);
   if(width===360){
     await title.fill('窄屏研究记录');await body.fill('手机端可继续整理研究结果。');
     const submit=pane().getByRole('button',{name:'保存记录',exact:true});await submit.scrollIntoViewIfNeeded();const bounds=await submit.boundingBox();assert(bounds&&bounds.y>=0&&bounds.y+bounds.height<=900);
     await submit.click();await saved();assert.equal(notes.get('new-note-3').body,'手机端可继续整理研究结果。');
   }
   await page.evaluate(()=>Promise.all(document.getAnimations().filter(a=>a.effect?.getTiming().iterations!==Infinity).map(a=>a.finished.catch(()=>{}))));
   await page.screenshot({path:resolve(output,'record-'+width+'.png')});
 }checks.push('窄屏可编辑并实际保存，控件可达且无横向溢出');
 await pane().getByRole('button',{name:'返回历史',exact:true}).click();await page.setViewportSize({width:1724,height:1000});await page.getByRole('combobox',{name:'切换课题组',exact:true}).selectOption('record-lab-a');await page.getByRole('article',{name:'回答',exact:true}).waitFor();await openRecord();assert.match(await body.inputValue(),/仅本实验室/);
 denied=true;await page.reload();await page.getByRole('heading',{name:'智能问答',exact:true}).waitFor();await page.getByRole('button',{name:'研究记录',exact:true}).click();await pane().getByText('无权读取这份研究记录',{exact:true}).waitFor();assert.equal(await pane().getByRole('textbox',{name:'研究记录正文',exact:true}).count(),0);checks.push('撤权重读不以缓存正文回退');
 assert.deepEqual(errors,[]);assert.equal(writes.some(w=>!w.path.startsWith('/api/v1/research-notes')),false);const result={status:'PASS',checks,errors,realBusinessWrites:0,externalModelCalls:0,fixtureWrites:writes.map(w=>({path:w.path,keys:Object.keys(w.data)}))};await writeFile(resolve(output,'result.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result));
}catch(e){await writeFile(resolve(output,'failed.json'),JSON.stringify({message:e.message,checks,errors},null,2));if(page)await page.screenshot({path:resolve(output,'failure.png')});throw e;}
finally{await browser?.close();await web?.close();api.closeAllConnections();await new Promise(r=>api.close(r));}
