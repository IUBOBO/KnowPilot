import type {Context,Hono} from 'hono';
import {bodyLimit} from 'hono/body-limit';
import {AppError,type AuthUser} from '@knowpilot/shared';
import type {Db} from '../../db/index.ts';
import {taskScope} from './sources.ts';
import {listTaskSubjects,taskView,adoptSource,actOnTask,taskFile,taskAttachment} from './service.ts';
type Env={Variables:{user:AuthUser|null;requestId:string}};
const path='/api/v1/research-tasks/:group/:owner';
export const taskPermissions=[
  {method:'GET',path:'/api/v1/research-tasks',rule:'meeting.access'},
  {method:'GET',path,rule:'meeting.access'},{method:'POST',path,rule:'meeting.access'},
  {method:'POST',path:path+'/:id/events',rule:'meeting.access'},
  {method:'GET',path:path+'/:id/events/:rev/file',rule:'meeting.access'}
] as const;
export function registerTaskRoutes(app:Hono<Env>,db:Db,readObject:(c:Context<Env>)=>Promise<Record<string,unknown>>){
  const args=(c:Context<Env>)=>[c.req.param('group')!,c.req.param('owner')!,c.get('user')!.id] as const;
  app.get('/api/v1/research-tasks',async c=>{c.header('Cache-Control','private, no-store');return c.json((await listTaskSubjects(db,c.get('user')!.id)));});
  app.get(path,async c=>{c.header('Cache-Control','private, no-store');return c.json((await taskView(db,...args(c))));});
  app.post(path,async c=>c.json((await adoptSource(db,...args(c),await readObject(c)))));
  app.post(path+'/:id/events',bodyLimit({maxSize:11*1024*1024,onError:()=>{throw new AppError('invalid_argument','请求超过大小限制。');}}),async c=>{
    const sc=args(c);
    if(!(await taskScope(db,...sc)).active)throw new AppError('permission_denied','历史任务只读。');
    if(!c.req.header('Content-Type')?.startsWith('multipart/form-data'))return c.json((await actOnTask(db,...sc,c.req.param('id')!,await readObject(c))));
    const form=await c.req.formData(),raw=form.get('event'),file=form.get('file');
    let event:Record<string,unknown>;
    try{if(typeof raw!=='string'||raw.length>12000)throw Error();event=JSON.parse(raw);if(!event||Array.isArray(event)||typeof event!=='object')throw Error();}catch{throw new AppError('invalid_argument','操作表单格式不正确。');}
    if(file===null||typeof file==='string')throw new AppError('invalid_argument','附件无效。');
    return c.json((await actOnTask(db,...sc,c.req.param('id')!,event,await taskAttachment(file))));
  });
  app.get(path+'/:id/events/:rev/file',async c=>{const f=(await taskFile(db,...args(c),c.req.param('id')!,Number(c.req.param('rev'))));
    return new Response(f.content,{headers:{'Cache-Control':'private, no-store','Content-Type':'application/octet-stream','X-Content-Type-Options':'nosniff','Content-Disposition':"attachment; filename*=UTF-8''"+encodeURIComponent(f.name).replaceAll("'",'%27')}});
  });
}
