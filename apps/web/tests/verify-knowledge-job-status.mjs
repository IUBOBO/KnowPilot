import assert from 'node:assert/strict';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {preview} from 'vite';

const {chromium} = await import(pathToFileURL(resolve(process.env.KP_UI_PLAYWRIGHT)).href);
const web = await preview({configFile:false,root:resolve('apps/web'),build:{outDir:resolve(process.env.KP_UI_DIST??'apps/web/dist')},preview:{host:'127.0.0.1',port:0}});
const url = new URL('workbench?job=fixture-job',web.resolvedUrls.local[0]).href;
let browser;
try {
  browser = await chromium.launch({headless:true,executablePath:process.env.KP_UI_CHROME});
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror',error=>errors.push(error.message));
  const job = {id:'fixture-job',kind:'answer',status:'running',progress:42,cancelRequested:false};
  let sourceReads = 0, previews = 0, jobs = [job], accepted = true, forbidden = false, cancelRequests = 0, jobRequests = 0, fullListRequests = 0;
  await page.route('**/api/**',route=>{
    const path = new URL(route.request().url()).pathname;
    if(path==='/api/v1/auth/me')return route.fulfill({json:{user:{id:'tester',displayName:'合成验收',role:'member'},permissions:['chat.use']}});
    if(path==='/api/v2/workspaces')return route.fulfill({json:{workspaces:[{id:'lab',name:'合成课题组',role:'member'}],legacyWorkspaceId:'lab'}});
    if(path==='/api/v2/sources'){
      sourceReads++;
      return route.fulfill({json:{version:2,total:1,sources:[{id:'test-source',title:'任务测试资料',kind:'document',state:'published',grounded:true,updatedAt:'2026-01-01'}]}});
    }
    if(path==='/api/v2/knowledge-jobs'){
      if(!new URL(route.request().url()).search)fullListRequests++;
      // The target predates the list window.
      return route.fulfill({json:{version:2,jobs:[]}});
    }
    if(path==='/api/v2/knowledge-jobs/fixture-job'){
      jobRequests++;
      if(forbidden || !jobs.length)return route.fulfill({status:forbidden?403:404,json:{error:{code:forbidden?'permission_denied':'not_found',title:'任务不可用',message:'任务不可用'}}});
      return route.fulfill({json:{version:2,job:jobs[0]}});
    }
    if(path==='/api/v2/generation/preview'){
      previews++;
      assert.deepEqual(route.request().postDataJSON().sourceIds,['test-source']);
      return route.fulfill({json:{consentId:'consent',destination:'合成环境',modelId:'仅作展示',sources:[],maxRequests:2,maxTokens:24000,notice:'测试'}});
    }
    if(path==='/api/v2/knowledge-jobs/fixture-job/cancel'){
      cancelRequests++;
      return route.fulfill({json:{version:2,cancelled:accepted}});
    }
    return route.fulfill({json:{items:[],sources:[],total:0,jobs:[],nextOffset:null}});
  });

  const button = page.getByRole('button',{name:'取消任务'});
  await page.goto(url);
  await page.getByText('模型任务执行中',{exact:true}).waitFor();
  assert.equal(sourceReads,0,'direct tracking should not download the source list');
  await page.locator('summary').filter({hasText:'检索设置'}).click();
  await page.getByRole('radio',{name:/自选资料/}).click();
  await page.getByRole('checkbox',{name:/任务测试资料/}).waitFor();
  assert.equal(sourceReads,1);
  await page.locator('summary').filter({hasText:'检索设置'}).click();
  await button.click();
  await page.getByText('已请求取消，正在等待任务状态更新。',{exact:true}).waitFor();
  assert.equal(await button.isDisabled(),true);
  assert.equal(await page.getByText('模型任务已取消。',{exact:true}).count(),0);
  jobs = [{...job,status:'cancelled',cancelRequested:true}];
  await page.getByText('模型任务已取消。',{exact:true}).waitFor();

  accepted = false;
  jobs = [job];
  await page.reload();
  await page.getByText('模型任务执行中',{exact:true}).waitFor();
  await button.click();
  await page.getByText('此次取消未生效，正在核对任务状态。',{exact:true}).waitFor();
  assert.equal(await page.getByText('模型任务已取消。',{exact:true}).count(),0);
  jobs = [{...job,status:'completed',result:{version:2,mode:'evidence_only',text:'合成任务已完成',citations:[],diagnostics:[]}}];
  await page.getByText('合成任务已完成',{exact:true}).waitFor();

  jobs = [];
  await page.reload();
  const message = page.getByText('任务不存在或当前账号无权查看。',{exact:false});
  await message.waitFor();
  assert.equal(await message.getByRole('link',{name:'任务中心'}).getAttribute('href'),'/tasks?tab=generation');
  assert.equal(await button.count(),0);
  const readsAfterMissing = jobRequests;
  await page.waitForTimeout(1800);
  assert.equal(jobRequests,readsAfterMissing,'工作台应停止轮询无法定位的任务');
  forbidden = true;
  await page.reload();
  await message.waitFor();
  assert.equal(await button.count(),0);
  assert.equal(cancelRequests,2);
  assert.equal(fullListRequests,0,'tracking a job must not load the full list');
  forbidden = false;
  const citation={source:{sourceId:'test-source',kind:'wiki',revision:'1',locator:{sectionId:'part'}},title:'合成来源',excerpt:'合成依据'};
  jobs=[{...job,status:'completed',result:{version:2,mode:'rag',text:'任务回答',citations:[citation],diagnostics:[]}}];
  await page.reload();
  await page.getByText('任务回答',{exact:true}).waitFor();
  assert.equal(sourceReads,1);
  await page.getByRole('button',{name:'确认资料与模型后生成'}).click();
  const dialog=page.getByRole('dialog',{name:'确认模型回答范围'});
  await dialog.getByRole('textbox',{name:'研究问题'}).fill('核对来源并整理回答');
  assert.equal(sourceReads,2);
  assert.equal(previews,0);
  await dialog.getByRole('button',{name:'查看授权范围'}).click();
  await dialog.getByText('仅作展示').waitFor();
  assert.equal(previews,1);
  assert.deepEqual(errors,[]);
  console.log('PASS: accepted and declined cancellations follow server state, unavailable jobs stop polling, and direct links load sources only for scope or generation.');
} finally {
  await browser?.close();
  await web.close();
}
