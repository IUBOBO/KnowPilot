import {createServer} from 'node:http';
import {once} from 'node:events';
import {mkdir,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';
import {preview} from 'vite';
import {permissionsOf} from '@knowpilot/shared';

const {chromium}=await import(pathToFileURL(resolve(process.env.KP_UI_PLAYWRIGHT)).href);
const output=resolve(process.env.KP_UI_ARTIFACTS??'tmp/topic-ui-fix');await mkdir(output,{recursive:true});
const topics={a:{id:'topic-a',title:'本实验室研究课题',revision:1},b:{id:'topic-b',title:'另一课题组研究课题',revision:1}};
const writes=[],wrongReads=[],errors=[],checks=[];
const memorySource={kind:'wiki',sourceId:'memory-source',workspaceId:'lab-a',revision:'1',contentHash:'a'.repeat(64),locator:{sectionId:'memory-section'}};
const claim={id:'memory-claim',kind:'claim',body:{text:'样品应在低温条件下保存。',conditions:['日常实验']},dependencies:[{kind:'knowledge',source:memorySource,sourceVersion:'1'}],level:'candidate',revision:1,disabled:0,valid:true};
const summary={id:'memory-summary',kind:'summary',body:{text:JSON.stringify([{id:claim.id,revision:1,kind:claim.kind,level:claim.level,body:{...claim.body,sourceRunId:'internal-run'},dependencies:[]}])},dependencies:[],level:'candidate',revision:1,disabled:0,valid:true};
const memories=[summary,claim];
const json=(res,data,status=200)=>res.writeHead(status,{'content-type':'application/json'}).end(JSON.stringify(data));
const api=createServer(async(req,res)=>{try{
  const parts=[];for await(const p of req)parts.push(p);
  const url=new URL(req.url,'http://127.0.0.1:4363'),path=url.pathname,workspace=req.headers['x-knowpilot-workspace']??'lab-a';
  const own=workspace==='lab-a'?topics.a:topics.b;
  const data=parts.length?JSON.parse(Buffer.concat(parts).toString()):{};
  if(req.method!=='GET'&&!path.endsWith('/read'))writes.push({path,data});
  if(path==='/api/v2/workspaces')return json(res,{version:2,legacyWorkspaceId:'lab-a',workspaces:[{id:'lab-a',name:'本实验室',role:'admin',status:'active',revision:1},{id:'lab-b',name:'另一课题组',role:'admin',status:'active',revision:1}]});
  if(path==='/api/v1/auth/me')return json(res,{user:{id:'context-admin',username:'context-admin',displayName:'合成验收',role:'admin',groupId:null},permissions:permissionsOf('admin')});
  if(path==='/api/v1/research-topics')return json(res,{items:[own],nextOffset:null});
  if(path==='/api/v2/sources/read')return json(res,{source:memorySource,title:'课题记忆来源（合成）',body:'完整记忆来源：'+claim.body.text,metadata:{}});
  if(path==='/api/v2/sources/memory-source')return json(res,{source:{id:'memory-source',workspaceId:'lab-a',kind:'wiki',title:'课题记忆来源（合成）',revision:1,currentRevision:1,body:'完整记忆来源：'+claim.body.text,metadata:{},canEdit:false}});
  if(path.endsWith('/versions'))return json(res,{versions:[{revision:1}]});
  if(path.endsWith('/dependencies'))return json(res,{sources:[]});
  const match=path.match(/^\/api\/v1\/research-topics\/([^/]+)\/(history|memories|compact)(?:\/([^/]+))?$/);
  if(match){
    if(match[1]!==own.id){wrongReads.push({workspace,topic:match[1]});return json(res,{error:{code:'not_found',title:'未找到',message:'科研主题不存在。',requestId:'fixture',retryable:false}},404);}
    if(match[2]==='history')return json(res,{items:[],nextOffset:null});
    if(match[2]==='memories'&&req.method==='PATCH'){
      const m=memories.find(m=>m.id===match[3]);assert.equal(data.revision,m.revision);
      if(data.disabled!==undefined)m.disabled=Number(data.disabled);if(data.text)m.body.text=data.text;
      if(data.conditions)m.body.conditions=data.conditions;
      m.revision++;return json(res,m);
    }
    if(match[2]==='memories')return json(res,{items:memories,nextOffset:null});
    if(match[2]==='compact')return json(res,summary);
  }
  return json(res,{version:2,items:[],jobs:[],topics:[],sources:[],hasMore:false,nextOffset:null});
}catch(e){json(res,{error:{code:'internal',title:'fixture',message:e.message,requestId:'fixture',retryable:false}},500);}});
let web,browser,page;
async function ready(p,workspace){await p.waitForFunction(w=>document.querySelector('[aria-label="切换课题组"]')?.value===w,workspace);await p.getByRole('combobox',{name:'科研主题',exact:true}).locator('option[value="'+(workspace==='lab-a'?'topic-a':'topic-b')+'"]').waitFor({state:'attached'});}
try{
  api.listen(4363,'127.0.0.1');await once(api,'listening');
  web=await preview({configFile:false,root:resolve('apps/web'),preview:{host:'127.0.0.1',port:4362,strictPort:true,proxy:{'/api':'http://127.0.0.1:4363'}}});
  browser=await chromium.launch({headless:true, executablePath:process.env.KP_UI_CHROME});const context=await browser.newContext({viewport:{width:1600,height:1000}});
  page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));
  await page.goto('http://127.0.0.1:4362/workbench');await ready(page,'lab-a');
  await page.evaluate(()=>sessionStorage.setItem('knowpilot.research-topic.v1:context-admin','topic-b'));
  await page.reload();await ready(page,'lab-a');
  await page.waitForTimeout(100);
  assert.equal(wrongReads.length,0,'Legacy topic from another workspace must not be requested');
  checks.push('旧的跨组课题选择不会带入当前课题组');
  const topic=page.getByRole('combobox',{name:'科研主题',exact:true});
  await topic.selectOption('topic-a');
  await page.getByRole('button',{name:'课题上下文',exact:true}).click();
  let dialog=page.getByRole('dialog',{name:'课题上下文',exact:true});
  const enabled=dialog.getByRole('checkbox',{name:'后续分析参考：样品应在低温条件下保存。',exact:true});
  await enabled.waitFor();assert.equal(await enabled.isChecked(),true);
  assert.equal(await dialog.getByText('sourceRunId',{exact:false}).count(),0);
  const before=writes.length;await page.getByRole('button',{name:'课题记忆更多操作'}).click();await page.keyboard.press('Escape');assert.equal(writes.length,before);
  await enabled.click();await page.waitForFunction(()=>{const e=document.querySelector('.research-memory-item input');return e&&!e.checked&&!e.disabled;});
  assert.equal(claim.disabled,1);assert.equal(writes.at(-1).data.confirmed,undefined);assert.equal(claim.level,'candidate');
  await enabled.click();await page.waitForFunction(()=>{const e=document.querySelector('.research-memory-item input');return e&&e.checked&&!e.disabled;});assert.equal(claim.disabled,0);
  await dialog.getByText('自动摘要（1）',{exact:true}).click();assert.equal(await dialog.getByText('sourceRunId',{exact:false}).count(),0);await dialog.getByText('样品应在低温条件下保存。',{exact:true}).first().waitFor();
  await page.screenshot({path:resolve(output,'context-1600.png')});checks.push('可勾选记忆、候选语义保留、自动摘要无原始JSON、菜单不写入');
  await dialog.getByRole('button',{name:'记忆操作：研究结论'}).click();await page.getByRole('menuitem',{name:'修改说明'}).click();
  const conditions=dialog.getByRole('textbox',{name:'适用条件（每行一条）'});
  assert.equal(await conditions.inputValue(),'日常实验');
  await conditions.fill('仅适用于批次 B\n保持 4 ℃');
  await dialog.getByRole('button',{name:'保存修改',exact:true}).click();
  await dialog.getByText('适用条件：仅适用于批次 B；保持 4 ℃',{exact:true}).waitFor();
  assert.deepEqual(writes.at(-1).data.conditions,['仅适用于批次 B','保持 4 ℃']);
  checks.push('编辑结构化适用条件并重读提交后的版本');
  await dialog.getByRole('button',{name:'记忆操作：研究结论'}).click();await page.getByRole('menuitem',{name:'查看来源与版本'}).click();
  await dialog.getByRole('button',{name:'来源 1 · 第 1 版',exact:true}).click();
  await dialog.waitFor({state:'hidden'});await page.locator('.source-full-text').getByText('完整记忆来源：样品应在低温条件下保存。',{exact:true}).waitFor();
  await page.getByRole('complementary',{name:'会话与资料'}).getByRole('button',{name:/^← 返回/u}).click();checks.push('从记忆打开来源后，关闭上下文不会丢失原文阅读器');
  await page.getByRole('combobox',{name:'切换课题组',exact:true}).selectOption('lab-b');await ready(page,'lab-b');assert.equal(await topic.inputValue(),'');
  await topic.selectOption('topic-b');
  await page.getByRole('combobox',{name:'切换课题组',exact:true}).selectOption('lab-a');await ready(page,'lab-a');assert.equal(await topic.inputValue(),'topic-a');
  await page.getByRole('combobox',{name:'切换课题组',exact:true}).selectOption('lab-b');await ready(page,'lab-b');assert.equal(await topic.inputValue(),'topic-b');
  assert.equal(wrongReads.length,0);assert.equal(await page.getByText('科研主题不存在。',{exact:true}).count(),0);checks.push('双课题组往返分别恢复选择且没有跨组历史请求');
  await page.setViewportSize({width:360,height:900});await page.getByRole('button',{name:'课题上下文',exact:true}).click();dialog=page.getByRole('dialog',{name:'课题上下文',exact:true});await enabled.waitFor();assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);await page.screenshot({path:resolve(output,'context-360.png')});await dialog.getByRole('button',{name:'完成',exact:true}).click();
  const chevron=page.locator('.research-topic-chevron');const bounds=await chevron.boundingBox();assert(bounds?.width>=28);assert.equal(await topic.evaluate(e=>getComputedStyle(e).appearance),'none');await topic.focus();assert.equal(await topic.evaluate(e=>e===document.activeElement),true);await page.screenshot({path:resolve(output,'selector-360.png')});checks.push('手机上下文不溢出，选择器具有明确箭头及键盘焦点');
  await page.evaluate(()=>sessionStorage.setItem('knowpilot.research-topic.v2:lab-b:context-admin','deleted-topic'));
  await page.reload();await ready(page,'lab-b');await page.getByText('该课题已不可用，已切换为未归属课题。',{exact:true}).waitFor();assert.equal(await topic.inputValue(),'');assert.equal(await page.getByText('科研主题不存在。',{exact:true}).count(),0);checks.push('已删除或无权限的旧选择安全回到未归属课题');
  assert.deepEqual(errors,[]);
  const result={status:'PASS',checks,externalModelCalls:0,realBusinessWrites:0,fixtureWrites:writes,errors};
  await writeFile(resolve(output,'result.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result));
}catch(e){await writeFile(resolve(output,'failed.json'),JSON.stringify({message:e.message,checks,wrongReads},null,2));if(page)await page.screenshot({path:resolve(output,'failure.png')});throw e;}
finally{await browser?.close();await web?.close();api.closeAllConnections();await new Promise(r=>api.close(r));}
