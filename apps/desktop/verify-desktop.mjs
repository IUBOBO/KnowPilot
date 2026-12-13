import assert from 'node:assert/strict';
import {mkdtemp,writeFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {once} from 'node:events';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {preview} from 'vite';

const {_electron}=await import(pathToFileURL(resolve(process.env.KP_UI_PLAYWRIGHT)).href);
const executablePath=process.env.KP_DESKTOP_EXECUTABLE;
assert.ok(executablePath,'Set KP_DESKTOP_EXECUTABLE to the packaged executable.');
const root=await mkdtemp(join(tmpdir(),'knowpilot-desktop-check-'));
const api=createServer((req,res)=>{
  const path=new URL(req.url,'http://127.0.0.1').pathname;
  let response={items:[],jobs:[],sources:[],directories:[],total:0,page:1};
  if(path==='/api/v1/auth/me')response={user:{id:'desktop-user',username:'fixture',displayName:'桌面验收',role:'member'},permissions:['chat.use','knowledge.read','material.upload']};
  if(path==='/api/v2/workspaces')response={workspaces:[{id:'lab',name:'测试课题组',role:'member',status:'active',revision:1}]};
  if(path==='/api/v1/me/overview')response={reviewQueue:[],askRecords:[],pending:{overdueSubmissions:0,proposedKnowledge:0,unfinishedUploads:0},library:{total:0,collection:'sources',recent:[]}};
  if(path==='/api/v2/knowledge-jobs')response={jobs:[],activeCount:0};
  res.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify(response));
});
let web,client;
try{
  api.listen(0,'127.0.0.1');await once(api,'listening');
  const backend='http://127.0.0.1:'+api.address().port;
  web=await preview({configFile:false,root:fileURLToPath(new URL('../web/',import.meta.url)),preview:{host:'127.0.0.1',port:0,proxy:{'/api':backend}}});
  const base='http://127.0.0.1:'+web.httpServer.address().port;
  client=await _electron.launch({executablePath,args:['--user-data-dir='+root],env:{...process.env,KNOWPILOT_SERVER_URL:base},timeout:30000});
  const page=await client.firstWindow();
  await page.waitForURL(base+'/');
  await page.getByRole('heading',{name:'今天待办',exact:true}).waitFor();
  const prefs=await client.evaluate(({BrowserWindow})=>{
    const {sandbox,contextIsolation,nodeIntegration,webviewTag}=BrowserWindow.getAllWindows()[0].webContents.getLastWebPreferences();
    return {sandbox,contextIsolation,nodeIntegration,webviewTag};
  });
  assert.deepEqual(prefs,{sandbox:true,contextIsolation:true,nodeIntegration:false,webviewTag:false});
  assert.equal(await page.evaluate(()=>typeof window.require),'undefined');
  async function openResearch(){
    await client.evaluate(({Menu,BrowserWindow})=>{
      const item=Menu.getApplicationMenu().items.flatMap(menu=>menu.submenu?.items??[]).find(entry=>entry.label==='知识检索');
      if(!item)throw new Error('桌面菜单缺少知识检索');
      item.click(item,BrowserWindow.getFocusedWindow());
    });
  }
  await openResearch();
  await page.waitForURL(base+'/workbench');
  await page.locator('#knowledge-question').waitFor();
  await page.getByRole('button',{name:'开始分析',exact:true}).waitFor();
  await page.waitForFunction(()=>document.activeElement?.id==='knowledge-question');
  await page.locator('#knowledge-question').fill('从桌面继续检索这份论文');
  await page.locator('#knowledge-question').evaluate(input=>input.blur());
  await openResearch();
  await page.waitForFunction(()=>document.activeElement?.id==='knowledge-question');
  assert.equal(await page.locator('#knowledge-question').inputValue(),'从桌面继续检索这份论文');
  assert.equal(await page.getByRole('button',{name:'上传资料',exact:true}).count(),0);
  const first=join(root,'第一份资料.txt'), second=join(root,'第二份资料.txt');
  await Promise.all([writeFile(first,'合成资料甲'),writeFile(second,'合成资料乙')]);
  await client.evaluate(({app},files)=>{for(const file of files)app.emit('open-file',{preventDefault(){}},file);},[first,second]);
  const dialog=page.getByRole('dialog',{name:'上传文档'});
  await dialog.getByText('第一份资料.txt',{exact:false}).first().waitFor();
  await dialog.getByText('第二份资料.txt',{exact:false}).first().waitFor();
  assert.equal(await dialog.getByRole('button',{name:'加入上传队列'}).isDisabled(),true);
  await dialog.getByRole('button',{name:'取消',exact:true}).click();
  await page.waitForURL(base+'/library');
  console.log('Passed packaged startup, renderer isolation, menu focus on the default research composer, draft retention and two-file import in the library.');
}finally{
  await client?.close();
  await web?.close();
  api.closeAllConnections();await new Promise(done=>api.close(done));
}
