type DesktopFile = {name:string;bytes:Uint8Array<ArrayBuffer>};
declare global {
  interface Window {
    knowpilotDesktop?: {
      onFiles: (context:string,listener:(items:DesktopFile[])=>void) => () => void;
      notifyReady: (jobId:string) => void;
      questionReady?: () => void;
    };
  }
}
export function listenForDesktopFiles(context:string,listener:(files:File[])=>void):()=>void {
  return window.knowpilotDesktop?.onFiles(context,items=>listener(items.map(item=>new File([item.bytes],item.name)))) ?? (()=>{});
}
export function notifyDesktopReady(jobId:string):void {
  window.knowpilotDesktop?.notifyReady(jobId);
}
