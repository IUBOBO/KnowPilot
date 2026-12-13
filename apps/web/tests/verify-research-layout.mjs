import {createServer} from 'node:http';
import {finished} from 'node:stream/promises';
import {once} from 'node:events';
import {mkdir,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';
import {preview} from 'vite';
import {permissionsOf} from '@knowpilot/shared';
const {chromium}=await import(pathToFileURL(resolve(process.env.KP_UI_PLAYWRIGHT)).href);
const output=resolve(process.env.KP_UI_ARTIFACTS??'tmp/ask-split/layout');await mkdir(output,{recursive:true});
const quote='方法应结合适用条件与实验结果进行比较。';
const ref={kind:'wiki',workspaceId:'layout-lab',sourceId:'layout-source',revision:'1',contentHash:'a'.repeat(64),locator:{sectionId:'layout-section'}};
const citation={id:'E1',sourceType:'knowledge',source:ref,title:'方法说明（合成）',sourceVersion:'1',quote,excerpt:quote,score:1,originalChars:quote.length};
const text='**论文是什么**\n\n'+Array.from({length:8},()=>quote).join('\n\n')+'\n\n**实验与投稿状态**\n\n'+Array.from({length:8},()=>quote).join('\n\n')+' [E1]';
const response={runId:'layout-run',question:'这篇论文的方法和进展是什么？',answer:{answer:text,citations:[citation],evidenceGaps:['实验细节仍需进一步核实。'],limits:[],confidenceNotes:[],conflicts:[],warnings:[],verification:{status:'not_checked',claims:[],counts:{supported:0,contradicted:0,unverified:0}},usage:{inputTokens:0,outputTokens:0,cacheReadTokens:0,cacheWriteTokens:0,costUsd:0},rounds:1,durationMs:1400},delivery:{status:'verified',stopReason:'completed',evidenceCount:1,contextChars:text.length,verifiedClaimIds:[],unverifiedClaimIds:[]}};
const reads=[],writes=[],errors=[],checks=[];
const longTitle='面向高分辨率遥感影像的语义拓扑任务解耦地块提取方法及其在多种不同实验条件下的泛化能力与不确定性评估';
const json=(res,data)=>res.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify(data));
const api=createServer(async(req,res)=>{await finished(req.resume(),{cleanup:true});const path=new URL(req.url,'http://127.0.0.1:4371').pathname;if(req.method==='GET')reads.push(path);else if(!path.endsWith('/read'))writes.push(path);
 if(path==='/api/v2/workspaces')return json(res,{version:2,legacyWorkspaceId:'layout-lab',workspaces:[{id:'layout-lab',name:'合成布局验收',role:'admin',status:'active',revision:1}]});
 if(path==='/api/v1/documents')return json(res,{items:[{id:'paper',material:'paper',title:longTitle,fileName:'paper.pdf',chunkCount:2}]});
 if(path==='/api/v1/auth/me')return json(res,{user:{id:'layout-admin',username:'layout-admin',displayName:'合成验收',role:'admin',groupId:null},permissions:permissionsOf('admin')});
 if(path==='/api/v2/sources/read')return json(res,{source:ref,title:citation.title,body:'完整原文：'+quote,metadata:{}});
 if(path==='/api/v2/sources/layout-source')return json(res,{source:{id:'layout-source',workspaceId:'layout-lab',kind:'wiki',title:citation.title,body:'完整原文：'+quote,metadata:{},revision:1,currentRevision:1,canEdit:false}});
 if(path.endsWith('/versions'))return json(res,{versions:[{revision:1}]});if(path.endsWith('/dependencies'))return json(res,{sources:[]});
 return json(res,{version:2,items:[],jobs:[],topics:[],sources:[],hasMore:false,nextOffset:null});
});
let web,browser,page;
async function open(context,answer=response){const p=await context.newPage();p.on('pageerror',e=>errors.push(e.message));await p.addInitScript(({answer})=>{if(!sessionStorage.getItem('knowpilot.ask.tab.v1'))sessionStorage.setItem('knowpilot.ask.tab.v1',JSON.stringify({scope:'layout-admin:admin',turns:[{question:answer.question,response:answer}]}));localStorage.setItem('knowpilot.ask.consent.v3','1');},{answer});await p.goto('http://127.0.0.1:4370/workbench');await p.getByRole('article',{name:'回答',exact:true}).waitFor();return p;}
try{
 api.listen(4371,'127.0.0.1');await once(api,'listening');web=await preview({configFile:false,root:resolve('apps/web'),preview:{host:'127.0.0.1',port:4370,strictPort:true,proxy:{'/api':'http://127.0.0.1:4371'}}});
 browser=await chromium.launch({headless:true,executablePath:process.env.KP_UI_CHROME});const context=await browser.newContext({viewport:{width:1724,height:928}});page=await open(context);
 const side=page.getByRole('complementary',{name:'会话与资料'});
 const handle=page.getByRole('separator',{name:'调整回答与侧栏宽度'});
 const answer=page.locator('.research-content');
 await side.getByRole('button',{name:'当前会话',exact:true}).waitFor();
 await page.getByRole('button',{name:'研究目录',exact:true}).click();
 await side.getByRole('button',{name:'实验与投稿状态',exact:true}).click();
 await page.waitForFunction(()=>document.querySelector('.research-content').scrollTop>0);
 await side.getByRole('button',{name:'历史记录',exact:true}).click();
 assert.equal(await handle.getAttribute('aria-valuenow'),'60');
 await handle.focus();await page.keyboard.press('ArrowLeft');
 assert.equal(await handle.getAttribute('aria-valuenow'),'58');
 await page.reload();await handle.waitFor();assert.equal(await handle.getAttribute('aria-valuenow'),'58');
 await handle.dblclick();assert.equal(await handle.getAttribute('aria-valuenow'),'60');
 checks.push('默认六四分栏、键盘调宽、刷新恢复、双击复位、目录定位');
 for(const width of [1920,1600,1280,768,360]){
   await page.setViewportSize({width,height:900});
   if(width>=1280){
     await handle.waitFor();
     const box=await answer.boundingBox(),panel=await side.boundingBox(),form=await page.locator('.ask-form').boundingBox();
     assert(Math.abs(box.x-form.x)<=2 && Math.abs(box.width/(box.width+panel.width)-.6)<.02);
   }else{
     await page.getByRole('button',{name:'侧栏',exact:true}).click();
     await side.getByRole('button',{name:'全部历史',exact:true}).click();
     assert.equal(await page.getByRole('dialog').count(),0);
     await page.getByRole('button',{name:'问答',exact:true}).click();await answer.waitFor();
   }
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);
   await page.screenshot({path:resolve(output,'split-'+width+'.png')});
 }
 checks.push('五档尺寸对齐、独立面板与窄屏切换');
 const partial=await open(context,{...response,delivery:{...response.delivery,status:'partial',stopReason:'no_new_evidence'}});
 await partial.getByText('连续补读未找到新证据。',{exact:false}).waitFor();
 await partial.getByRole('note').getByText('实验细节仍需进一步核实。',{exact:true}).waitFor();
 assert.equal(await partial.getByRole('button',{name:'继续检索',exact:true}).count(),0);
 await partial.close();
 checks.push('连续无新增证据的停止原因、遗留问题和续跑资格');
 await page.getByRole('button',{name:'新建会话'}).click();
 const question='《'+longTitle+'》采用了哪些研究方法，实验结果如何？';
 const chip=page.getByRole('button',{name:question,exact:true});await chip.waitFor();
 assert(await chip.locator('span').evaluate(el =>
   el.scrollHeight > el.clientHeight && el.clientHeight <= 2 * parseFloat(getComputedStyle(el).lineHeight) + 1
 ));
 await chip.click();const input=page.locator('.research-question-composer textarea');
 assert.equal(await input.inputValue(),question);assert(await input.evaluate(el=>document.activeElement===el));
 assert(!writes.includes('/api/v1/ask/stream'));
 await page.screenshot({path:resolve(output,'full-question-mobile.png')});
 checks.push('长推荐问题仅视觉截断，原句填入可编辑且没有自动发送');
 assert.deepEqual(errors,[]);assert.deepEqual(writes,[]);const result={status:'PASS',checks,errors,externalModelCalls:0,realBusinessWrites:0};await writeFile(resolve(output,'result.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result));
}catch(e){await writeFile(resolve(output,'failed.json'),JSON.stringify({message:e.message,checks,errors},null,2));if(page)await page.screenshot({path:resolve(output,'failure.png')});throw e;}
finally{await browser?.close();await web?.close();api.closeAllConnections();await new Promise(r=>api.close(r));}
