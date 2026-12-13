const {contextBridge,ipcRenderer}=require('electron');

contextBridge.exposeInMainWorld('knowpilotDesktop',{
  connect: server=>ipcRenderer.invoke('settings:connect',server),
  questionReady: ()=>ipcRenderer.send('workspace:question-ready'),
  onFiles(context,listener){
    const subscription=crypto.randomUUID();
    const receive=(_event,packet)=>{
      if(packet.subscription!==subscription)return;
      listener(packet.files);
      ipcRenderer.send('workspace:received',subscription,packet.id);
    };
    ipcRenderer.on('workspace:files',receive);
    ipcRenderer.send('workspace:ready',subscription,context);
    return ()=>{
      ipcRenderer.removeListener('workspace:files',receive);
      ipcRenderer.send('workspace:leave',subscription);
    };
  },
  notifyReady: id=>ipcRenderer.send('workspace:notify',id),
});
ipcRenderer.on('workspace:focus',()=>window.dispatchEvent(new Event('knowpilot:focus-question')));
