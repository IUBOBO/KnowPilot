const KEY='knowpilot.workspace.v2';
const pending=new AbortController();
export function selectedWorkspace():string|undefined{try{return sessionStorage.getItem(KEY)??undefined;}catch{return undefined;}}
export function rememberWorkspace(id:string|undefined){try{if(id)sessionStorage.setItem(KEY,id);else sessionStorage.removeItem(KEY);}catch{/* Current server default remains available. */}}
export function workspaceHeaders(path:string):Record<string,string>{const selected=selectedWorkspace();return {...(selected?{'x-knowpilot-workspace':selected}:{}),...(path.startsWith('/api/v3/')?{'x-knowpilot-protocol':'3'}:path.startsWith('/api/v2/')?{'x-knowpilot-protocol':'2'}:{})};}
export function workspaceSignal(signal?:AbortSignal|null):AbortSignal{return signal?AbortSignal.any([signal,pending.signal]):pending.signal;}
export function isSwitchingWorkspace():boolean{return pending.signal.aborted;}
export function switchWorkspace(id:string){
 // Keep requests cancelled until the new page loads; the departing UI still holds the old workspace's IDs.
 pending.abort();rememberWorkspace(id);
 try{for(const key of Object.keys(sessionStorage))if(key.startsWith('knowpilot.ask.')||key.startsWith('knowpilot.knowledge.chat'))sessionStorage.removeItem(key);}catch{/* No private chat state is reused. */}
 window.location.assign('/');
}
