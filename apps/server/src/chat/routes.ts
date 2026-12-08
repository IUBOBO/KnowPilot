import {Hono} from 'hono';
import {AppError,hasPermission,type AuthUser} from '@knowpilot/shared';
import type {PgDatabase} from '../db/pg-database.ts';
import type {AppConfig} from '../config.ts';
import {resolveChat,listChatHistory,listHistoryGroups,readChatHistory,importBrowserHistory,linkChatGeneration} from './service.ts';

type Env={Variables:{user:AuthUser|null}};
async function json(c:{req:{json:()=>Promise<unknown>}}){try{return await c.req.json();}catch{throw new AppError('invalid_argument','请求不是有效JSON。');}}
export function chatRoutes(db:PgDatabase,cfg:AppConfig){
 const app=new Hono<Env>();
 app.use('*',async(c,next)=>{if(!c.get('user')||!hasPermission(c.get('user')!.role,'chat.use'))throw new AppError('permission_denied','当前账号没有问答权限。');await next();});
 app.post('/resolve',async c=>c.json(await resolveChat(db,cfg,await json(c))));
 app.get('/history',async c=>{
  const limit=Number(c.req.query('limit')??40),offset=Number(c.req.query('offset')??0),query=c.req.query('q')??'';
  if(!Number.isSafeInteger(limit)||limit<1||limit>100||!Number.isSafeInteger(offset)||offset<0||offset>1000000||query.length>2000)throw new AppError('invalid_argument','历史分页或检索参数无效。');
  const group=c.req.query('group')??null;
  if(group!==null&&!/^(thread|topic|legacy|generation|browser|quick|analysis|research):[a-zA-Z0-9._:-]{1,128}$/.test(group))throw new AppError('invalid_argument','会话筛选参数无效。');
  return c.json(c.req.query('view')==='groups'?await listHistoryGroups(db,limit,offset,query):await listChatHistory(db,limit,offset,query,group));
 });
 app.get('/history/:id',async c=>c.json(await readChatHistory(db,cfg,c.get('user')!,c.req.param('id'))));
 app.post('/import',async c=>c.json(await importBrowserHistory(db,await json(c))));
 app.post('/turns/:id/generation',async c=>{const body=await json(c);if(!/^[a-zA-Z0-9._:-]{1,128}$/.test(c.req.param('id')))throw new AppError('invalid_argument','会话标识无效。');if(!body||typeof body!=='object'||!('jobId' in body)||typeof body.jobId!=='string'||!/^[a-zA-Z0-9._:-]{1,128}$/.test(body.jobId))throw new AppError('invalid_argument','生成任务标识无效。');return c.json({version:2,...await linkChatGeneration(db,c.req.param('id'),body.jobId)});});
 return app;
}
