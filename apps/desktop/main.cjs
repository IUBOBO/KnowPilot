const {app,BrowserWindow,dialog,Menu,ipcMain,globalShortcut,Notification,session}=require('electron');
const fs=require('node:fs/promises');
const path=require('node:path');
const {randomUUID}=require('node:crypto');
const {pathToFileURL}=require('node:url');

const settings=pathToFileURL(path.join(__dirname,'settings.html')).href;
const types=new Set(['.pdf','.docx','.pptx','.md','.txt']);
const maxBytes=50*1024*1024;
let win,origin,configPath,listener,lastContext,sending,focusRequested=false,composerReady=false;
const queue=[];

function serverOrigin(value){
  const url=new URL(value);
  const local=['localhost','127.0.0.1','[::1]'].includes(url.hostname);
  if((url.protocol!=='https:'&&!(local&&url.protocol==='http:')) || url.username || url.password ||
    url.pathname!=='/' || url.search || url.hash)throw Error('无效的服务器地址');
  return url.origin;
}
function isWorkspace(value){
  try{return !!origin&&new URL(value).origin===origin;}catch{return false;}
}
function isComposer(value){
  if(!isWorkspace(value))return false;
  const url=new URL(value);
  return url.pathname==='/workbench'&&!['turn','receipt','job','source','memory'].some(key=>url.searchParams.has(key));
}
function isLibrary(value){
  return isWorkspace(value)&&new URL(value).pathname==='/library';
}
function trusted(event){
  return win&&!win.isDestroyed()&&event.sender===win.webContents&&event.senderFrame===win.webContents.mainFrame;
}
function resetListener(){listener=undefined;sending=undefined;}
function show(){if(!win||win.isDestroyed())return;if(win.isMinimized())win.restore();win.show();win.focus();}
async function loadPage(url){
  try{await win.loadURL(url);}
  catch(error){
    if(error.code==='ERR_ABORTED'||win.isDestroyed())return;
    await win.loadURL(settings);
  }
}
async function workbench(jobId){
  if(!win||win.isDestroyed())return;
  show();
  if(!origin)return;
  const current=win.webContents.getURL();
  if(jobId){await loadPage(origin+'/workbench?job='+encodeURIComponent(jobId));return;}
  focusRequested=true;
  if(!isComposer(current))await loadPage(origin+'/workbench');
  else if(composerReady){focusRequested=false;win.webContents.send('workspace:focus');}
}
async function drain(){
  if(sending||!listener||!queue.length||!isLibrary(win.webContents.getURL()))return;
  const next=queue[0],target=listener;
  if(next.context&&next.context!==target.context){
    queue.shift();void drain();return;
  }
  next.context=target.context;
  sending=next.id;
  try{
    const file=await fs.open(next.path,'r');
    let bytes;
    try{
      const info=await file.stat();
      if(!info.isFile()||info.size>maxBytes)throw Error('请选择小于或等于 50 MiB 的普通文件。');
      bytes=await file.readFile();
      if(bytes.length>maxBytes)throw Error('文件已变化，请重新选择。');
    }finally{await file.close();}
    if(listener!==target||sending!==next.id||!isLibrary(win.webContents.getURL()))return;
    win.webContents.send('workspace:files',{id:next.id,subscription:target.id,files:[{name:path.basename(next.path),bytes}]});
  }catch(error){
    if(sending!==next.id)return;
    queue.shift();sending=undefined;
    dialog.showErrorBox('无法读取资料',error.code?'请检查文件是否存在并具有读取权限。':error.message);
    void drain();
  }
}
async function arrive(files){
  for(const file of files){
    if(path.isAbsolute(file)&&types.has(path.extname(file).toLowerCase())&&!queue.some(item=>item.path===file))
      queue.push({id:randomUUID(),path:file,context:lastContext});
  }
  if(!win||!origin||!queue.length)return;
  show();
  if(!isLibrary(win.webContents.getURL()))await loadPage(origin+'/library');
  await drain();
}
app.on('open-file',(event,file)=>{event.preventDefault();void arrive([file]);});
if(!app.requestSingleInstanceLock())app.quit();
else{
  app.on('second-instance',(_event,argv)=>{
    const files=argv.slice(1).filter(file=>path.isAbsolute(file)&&types.has(path.extname(file).toLowerCase()));
    if(files.length)void arrive(files);
    else show();
  });
  app.whenReady().then(async()=>{
    configPath=path.join(app.getPath('userData'),'server.json');
    try{origin=serverOrigin(process.env.KNOWPILOT_SERVER_URL||JSON.parse(await fs.readFile(configPath,'utf8')).origin);}catch{origin=undefined;}
    win=new BrowserWindow({width:1240,height:820,minWidth:480,minHeight:440,webPreferences:{
      preload:path.join(__dirname,'preload.cjs'),sandbox:true,contextIsolation:true,nodeIntegration:false,webviewTag:false
    }});
    session.defaultSession.setPermissionRequestHandler((_contents,_permission,callback)=>callback(false));
    session.defaultSession.setPermissionCheckHandler(()=>false);
    win.webContents.setWindowOpenHandler(()=>({action:'deny'}));
    for(const name of ['will-navigate','will-redirect']){
      win.webContents.on(name,event=>{if(!isWorkspace(event.url))event.preventDefault();});
    }
    win.webContents.on('did-start-navigation',event=>{
      if(!event.isMainFrame)return;
      if(!event.isSameDocument||!isLibrary(event.url))resetListener();
      if(!event.isSameDocument||!isComposer(event.url))composerReady=false;
    });
    ipcMain.handle('settings:connect',async(event,value)=>{
      if(!trusted(event)||event.senderFrame.url!==settings)throw Error('无权限');
      const target=serverOrigin(value),previous=origin;
      if(previous&&target!==previous){queue.length=0;resetListener();lastContext=undefined;}
      origin=target;
      try{
        await win.loadURL(target+(queue.length?'/library':'/'));
        await fs.writeFile(configPath,JSON.stringify({origin:target}),{mode:0o600});
      }catch{
        origin=previous;
        await win.loadURL(settings);
        dialog.showErrorBox('连接失败','请核对服务器地址和网络连接。');
      }
    });
    ipcMain.on('workspace:question-ready',event=>{
      if(!trusted(event)||!isComposer(event.senderFrame.url))return;
      composerReady=true;
      if(focusRequested){focusRequested=false;win.webContents.send('workspace:focus');}
    });
    ipcMain.on('workspace:ready',(event,id,context)=>{
      if(!trusted(event)||!isLibrary(event.senderFrame.url)||typeof id!=='string'||typeof context!=='string'||context.length>512)return;
      lastContext=context;
      listener={id,context};sending=undefined;
      void drain();
    });
    ipcMain.on('workspace:leave',(event,id)=>{if(trusted(event)&&listener?.id===id)resetListener();});
    ipcMain.on('workspace:received',(event,id,fileId)=>{
      if(!trusted(event)||!isLibrary(event.senderFrame.url)||listener?.id!==id||sending!==fileId||queue[0]?.id!==fileId)return;
      queue.shift();sending=undefined;void drain();
    });
    ipcMain.on('workspace:notify',(event,jobId)=>{
      if(!trusted(event)||!isWorkspace(event.senderFrame.url)||typeof jobId!=='string'||!/^[-a-zA-Z0-9_:]{1,160}$/.test(jobId)||win.isFocused()||!Notification.isSupported())return;
      const atOrigin=origin,atContext=lastContext;
      const notice=new Notification({title:'KnowPilot',body:'资料问答已完成，点击查看结果。'});
      notice.on('click',()=>{if(origin===atOrigin&&atContext===lastContext)void workbench(jobId);});
      notice.show();
    });
    const menu=[{label:'KnowPilot',submenu:[
      {label:'首页',click:()=>{if(origin){show();void loadPage(origin+'/');}}},
      {label:'知识检索',accelerator:'CmdOrCtrl+Shift+K',click:()=>void workbench()},
      {label:'连接课题组…',click:()=>{resetListener();void win.loadURL(settings);}},
      {role:'quit'}]}, {role:'editMenu'}, {role:'viewMenu'}];
    Menu.setApplicationMenu(Menu.buildFromTemplate(menu));
    globalShortcut.register('CommandOrControl+Shift+Space',()=>void workbench());
    if(process.platform!=='darwin'){
      for(const file of process.argv.slice(1))if(path.isAbsolute(file)&&types.has(path.extname(file).toLowerCase()))queue.push({id:randomUUID(),path:file});
    }
    await loadPage(origin?origin+(queue.length?'/library':'/'):settings);
  });
  app.on('will-quit',()=>globalShortcut.unregisterAll());
  app.on('window-all-closed',()=>app.quit());
}
