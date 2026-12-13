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
const output=resolve('tmp/answer-scroll-fix');await mkdir(output,{recursive:true});
const prose=Array.from({length:38},(_,i)=>'## 第'+(i+1)+'节\n\n这是一份用于检验长回答滚动的合成资料。完整内容应当能够向下阅读，保留各段信息及最后的操作栏。').join('\n\n')+'\n\n回答正文结束标记。';
const response={runId:'scroll-run',question:'长回答滚动检查',answer:{answer:prose,citations:[],evidenceGaps:[],limits:[],confidenceNotes:[],conflicts:[],warnings:[],verification:{status:'not_checked',claims:[],counts:{supported:0,contradicted:0,unverified:0}},usage:{inputTokens:0,outputTokens:0,cacheReadTokens:0,cacheWriteTokens:0,costUsd:0},rounds:1,durationMs:1400},delivery:{status:'verified',stopReason:'completed',evidenceCount:0,contextChars:prose.length,verifiedClaimIds:[],unverifiedClaimIds:[]}};
const errors=[],checks=[],writes=[];
const json=(res,data)=>res.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify(data));
const api=createServer(async(req,res)=>{await finished(req.resume(),{cleanup:true});const url=new URL(req.url,'http://127.0.0.1:4367'),path=url.pathname;if(req.method!=='GET')writes.push(path);
  if(path==='/api/v2/workspaces')return json(res,{version:2,legacyWorkspaceId:'scroll-lab',workspaces:[{id:'scroll-lab',name:'合成滚动检查',role:'admin',status:'active',revision:1}]});
  if(path==='/api/v1/auth/me')return json(res,{user:{id:'scroll-admin',username:'scroll-admin',displayName:'合成验收',role:'admin',groupId:null},permissions:permissionsOf('admin')});
  return json(res,{version:2,items:[],jobs:[],topics:[],sources:[],hasMore:false,nextOffset:null});
});
let web,browser,page;
async function metrics(){return page.locator('.ask-answer-article').evaluate(article=>{const result=[];let el=article;while(el){const css=getComputedStyle(el);const r=el.getBoundingClientRect();result.push({tag:el.tagName,cls:el.className,top:Math.round(r.top),bottom:Math.round(r.bottom),height:el.clientHeight,scrollHeight:el.scrollHeight,scrollTop:el.scrollTop,overflowY:css.overflowY});el=el.parentElement;}return result;});}
async function scrollToEnd(){
  const article=await page.getByRole('article',{name:'回答',exact:true}).boundingBox();
  await page.mouse.move(Math.max(40,article.x+Math.min(150,article.width/2)),Math.min((await page.viewportSize()).height-80,article.y+200));
  await page.mouse.wheel(0,100000);await page.waitForTimeout(150);await page.mouse.wheel(0,100000);await page.waitForTimeout(150);
}
try{
  api.listen(4367,'127.0.0.1');await once(api,'listening');
  web=await preview({configFile:false,root:resolve('apps/web'),preview:{host:'127.0.0.1',port:4366,strictPort:true,proxy:{'/api':'http://127.0.0.1:4367'}}});
  browser=await chromium.launch({headless:true});const context=await browser.newContext();
  await context.addInitScript(({response})=>{if(!sessionStorage.getItem('knowpilot.ask.tab.v1'))sessionStorage.setItem('knowpilot.ask.tab.v1',JSON.stringify({scope:'scroll-admin:admin',turns:[{question:response.question,response}]}));localStorage.setItem('knowpilot.ask.consent.v3','1');},{response});
  page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));
  for(const [width,height] of [[1724,928],[1280,720],[360,740],[768,900],[1920,1080],[1280,480]]){
    await page.setViewportSize({width,height});await page.goto('http://127.0.0.1:4366/workbench?mode=deep');await page.getByRole('article',{name:'回答',exact:true}).waitFor();
    await page.screenshot({path:resolve(output,'top-'+width+'.png')});
    const before=await metrics();await scrollToEnd();
    const toolbar=page.getByRole('group',{name:'回答工具'}),bounds=await toolbar.boundingBox();
    await writeFile(resolve(output,'metrics-'+width+'.json'),JSON.stringify({before,after:await metrics(),toolbar:bounds},null,2));
    await page.screenshot({path:resolve(output,'bottom-'+width+'.png')});
    assert(bounds&&bounds.y>=0&&bounds.y+bounds.height<=height+2,'Mouse wheel cannot reach complete answer toolbar at '+width+'px');
    assert.equal(await page.getByText('回答正文结束标记。',{exact:true}).isVisible(),true);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);
    checks.push(width+'×'+height+'px鼠标滚轮可到回答末尾及三个操作');
  }
  await page.setViewportSize({width:1600,height:900});await page.goto('http://127.0.0.1:4366/workbench?mode=deep');await page.getByRole('article',{name:'回答',exact:true}).waitFor();
  const mainScroll=page.locator('.research-content');await mainScroll.focus();await page.keyboard.press('End');
  await page.waitForFunction(()=>{const e=document.querySelector('[aria-label="回答工具"]');return e&&e.getBoundingClientRect().bottom<=innerHeight+2;},null,{timeout:3000});
  let bottom=await page.getByRole('group',{name:'回答工具'}).boundingBox();assert(bottom&&bottom.y>=0&&bottom.y+bottom.height<=900,'Keyboard End cannot reach answer toolbar');checks.push('键盘End可读到回答末尾');
  const reader=page.getByRole('navigation',{name:'回答目录',exact:true});if(await reader.count()===0)await page.getByRole('button',{name:'研究目录',exact:true}).click();await reader.waitFor();const beforeReader=await mainScroll.evaluate(e=>e.scrollTop);const box=await reader.boundingBox();await page.mouse.move(box.x+box.width/2,box.y+box.height/2);await page.mouse.wheel(0,100000);await page.waitForTimeout(150);
  const last=await reader.getByRole('button',{name:'第38节',exact:true}).boundingBox();assert(last&&last.y>=box.y&&last.y+last.height<=900,'Directory scroll must reach its last entry');assert.equal(await mainScroll.evaluate(e=>e.scrollTop),beforeReader,'Reader wheel must not move the answer');
  await page.screenshot({path:resolve(output,'reader-independent-1600.png')});checks.push('目录侧栏独立滚动，不带动回答区');
  assert.deepEqual(writes,[]);assert.deepEqual(errors,[]);
  const result={status:'PASS',checks,errors,externalModelCalls:0,realBusinessWrites:0};await writeFile(resolve(output,'result.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result));
}catch(e){await writeFile(resolve(output,'failed.json'),JSON.stringify({message:e.message,checks,errors},null,2));throw e;}
finally{await browser?.close();await web?.close();api.closeAllConnections();await new Promise(r=>api.close(r));}
