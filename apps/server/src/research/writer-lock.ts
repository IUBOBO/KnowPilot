import { randomUUID } from 'node:crypto';
import { mkdir, open, readFile, unlink, rmdir } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { hostname } from 'node:os';
import { AppError } from '@knowpilot/shared';

type Owner={version:1;host:string;pid:number;token:string};
const busy=()=>new AppError('invalid_argument','该科研主题仍由其他进程占用；确认旧进程退出后再继续。',{httpStatus:409});
async function ownerAt(directory:string):Promise<Owner> {
  let value:unknown;
  try{value=JSON.parse(await readFile(join(directory,'owner.json'),'utf8'));}catch{throw busy();}
  if(!value||typeof value!=='object'||!('version' in value)||value.version!==1||!('pid' in value)||!Number.isInteger(value.pid)||Number(value.pid)<=0
   ||!('host' in value)||typeof value.host!=='string'||!('token' in value)||typeof value.token!=='string')throw busy();
  return value as Owner;
}
function exited(owner:Owner):boolean {
  if(owner.host!==hostname())return false;
  try{process.kill(owner.pid,0);return false;}catch(error){return !!error&&typeof error==='object'&&'code' in error&&error.code==='ESRCH';}
}

/** No time-based takeover: Pi's own SQLite writes cannot be fenced by a PG lease. */
export async function acquireWriter(path:string):Promise<()=>Promise<void>> {
  const directory=resolve(path+'.writer');
  await mkdir(dirname(directory),{recursive:true});
  let created=false;
  try{await mkdir(directory);created=true;}
  catch(error){if(!error||typeof error!=='object'||!('code' in error)||error.code!=='EEXIST')throw error;}
  if(!created){
    const previous=await ownerAt(directory);
    if(!exited(previous))throw busy();
    const reclaimPath=join(directory,'reclaim');
    let claim;
    try{claim=await open(reclaimPath,'wx');}catch{throw busy();}
    try{
      // The guard belongs to this directory; a competing recovery must fail closed.
      const current=await ownerAt(directory);
      if(current.token!==previous.token||!exited(current))throw busy();
      await unlink(join(directory,'owner.json'));
    }finally{await claim.close();await unlink(reclaimPath).catch(()=>undefined);}
    try{await rmdir(directory);await mkdir(directory);created=true;}catch{throw busy();}
  }
  const owner:Owner={version:1,host:hostname(),pid:process.pid,token:randomUUID()};
  const file=await open(join(directory,'owner.json'),'wx',0o600);
  try{await file.writeFile(JSON.stringify(owner));await file.sync();}finally{await file.close();}
  return async()=>{
    const current=await ownerAt(directory);
    if(current.token!==owner.token||current.pid!==owner.pid)throw busy();
    await unlink(join(directory,'owner.json'));await rmdir(directory);
  };
}
