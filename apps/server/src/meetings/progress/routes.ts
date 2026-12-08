import type { Context,Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { AppError,type AuthUser } from '@knowpilot/shared';
import { analyzeProgress,previewProgressAnalysis } from '../../agent/meeting/progress-analyzer.ts';
import type { KnowledgeDeps } from '../../knowledge/generate.ts';
import { assertCurrent } from './cycles.ts';
import { getProgressOriginal,progressOptions,readCycle,readProgressFile,saveProgress,withdrawProgress,type TaskReader } from './service.ts';

type Env={Variables:{requestId:string;user:AuthUser|null}};
const base='/api/v1/research-progress';
const cycle=base+'/:series/cycles/:sequence/:owner';
export const progressPermissions=[
  {method:'GET',path:base,rule:'meeting.access'},
  {method:'GET',path:cycle,rule:'meeting.access'},
  {method:'POST',path:cycle,rule:'meeting.access'},
  {method:'POST',path:cycle+'/:update/withdraw',rule:'meeting.access'},
  {method:'GET',path:cycle+'/:update/materials/:file',rule:'meeting.access'},
  {method:'GET',path:base+'/analysis/:id',rule:'meeting.access'},
  {method:'POST',path:base+'/analysis/:id',rule:'meeting.access'},
] as const;
export function registerProgressRoutes(app:Hono<Env>,deps:KnowledgeDeps,tasks:TaskReader,readObject:(c:Context<Env>)=>Promise<Record<string,unknown>>,clock=()=>new Date()){
  const ctx=(c:Context<Env>)=>{
    const owner=c.req.param('owner')!,series=c.req.param('series')!,raw=c.req.param('sequence')!;
    if(!/^\d{1,6}$/.test(raw))throw new AppError('invalid_argument','周期序号无效。');
    return {owner,series,seq:Number(raw),actor:c.get('user')!.id};
  };
  const mine=(c:Context<Env>)=>{const p=ctx(c);if(p.actor!==p.owner)throw new AppError('permission_denied','仅本人可修改。');return p;};
  app.get(base,async c=>c.json((await progressOptions(deps.db,c.get('user')!.id,clock()))));
  app.get(cycle,async c=>{const {owner,series,seq,actor}=ctx(c);return c.json((await readCycle(deps.db,series,seq,owner,actor,clock(),tasks)));});
  app.post(cycle,bodyLimit({maxSize:21*1024*1024,onError:()=>{throw new AppError('invalid_argument','上传总大小超限。');}}),async c=>{
    const {series,seq,actor}=mine(c);
    (await assertCurrent(deps.db,series,seq,actor,clock()));
    const form=await c.req.formData();
    const raw=form.get('update');
    let body:Record<string,unknown>;
    try{if(typeof raw!=='string'||raw.length>100000)throw Error();body=JSON.parse(raw);if(!body||Array.isArray(body)||typeof body!=='object')throw Error();}
    catch{throw new AppError('invalid_argument','进展表单格式错误。');}
    const uploads=form.getAll('file');
    if(uploads.length>4)throw new AppError('invalid_argument','每次最多添加四份材料。');
    const files=await Promise.all(uploads.map(async f=>{if(typeof f==='string')throw new AppError('invalid_argument','请选择文件。');return (readProgressFile(f));}));
    return c.json((await saveProgress(deps.db,series,seq,actor,body,files,tasks,clock())));
  });
  app.post(cycle+'/:update/withdraw',async c=>{const {series,seq,actor}=mine(c);const body=await readObject(c);(await withdrawProgress(deps.db,series,seq,actor,c.req.param('update')!,Number(body.revision),clock()));return c.json({withdrawn:true});});
  app.get(cycle+'/:update/materials/:file',async c=>{
    const {series,seq,owner,actor}=ctx(c);
    const file=(await getProgressOriginal(deps.db,series,seq,owner,actor,c.req.param('update')!,c.req.param('file')!));
    return new Response(file.content,{headers:{'Content-Type':'application/octet-stream','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff',
      'Content-Disposition':"attachment; filename*=UTF-8''"+encodeURIComponent(file.name).replaceAll("'","%27")}});
  });
  app.get(base+'/analysis/:id',async c=>c.json((await previewProgressAnalysis(deps,c.req.param('id')!,c.get('user')!.id))));
  app.post(base+'/analysis/:id',async c=>c.json(await analyzeProgress(deps,c.req.param('id')!,c.get('user')!.id,await readObject(c))));
}
