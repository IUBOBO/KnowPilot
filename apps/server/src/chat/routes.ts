import {previewSubmissionChange} from '../submissions/change-preview.ts';
import {Hono} from 'hono';
import {streamSSE} from 'hono/streaming';
import {Value} from 'typebox/value';
import {AppError,hasPermission,personalHistoryFilter,ResolveChatSchema,type AuthUser,type QuickChatStreamEvent} from '@knowpilot/shared';
import {historyPreference, updateHistoryPreference} from './history-preference.ts';
import type {PgDatabase} from '../db/pg-database.ts';
import type {AppConfig} from '../config.ts';
import {resolveChat,listChatHistory,listHistoryGroups,readChatHistory,relatedChatHistory,deleteQuickHistory,importBrowserHistory,linkChatGeneration} from './service.ts';

type Env={Variables:{user:AuthUser|null}};
async function json(c:{req:{json:()=>Promise<unknown>}}){try{return await c.req.json();}catch{throw new AppError('invalid_argument','请求不是有效JSON。');}}
export function chatRoutes(db:PgDatabase,cfg:AppConfig){
 const app=new Hono<Env>();
 app.use('*',async(c,next)=>{if(!c.get('user')||!hasPermission(c.get('user')!.role,'chat.use'))throw new AppError('permission_denied','当前账号没有问答权限。');await next();});
 app.post('/submission-change-preview',async c=>c.json(await previewSubmissionChange(db,c.get('user')!,await json(c))));
 app.post('/resolve',async c=>{
   const input=await json(c), viewer=c.get('user')!;
   c.header('Vary','Accept');
   if(!c.req.header('Accept')?.includes('text/event-stream'))return c.json(await resolveChat(db,cfg,input,viewer));
   if(!Value.Check(ResolveChatSchema,input))throw new AppError('invalid_argument','问题或会话参数无效。');
   c.header('X-Accel-Buffering','no');
   return streamSSE(c,async stream=>{
     const controller=new AbortController();
     const signal=AbortSignal.any([controller.signal,c.req.raw.signal]);
     stream.onAbort(()=>controller.abort());
     let delivery=Promise.resolve();
     function send(event:QuickChatStreamEvent){
       delivery=delivery.then(async()=>{
         if(!signal.aborted && !stream.closed)await stream.writeSSE({event:event.type,data:JSON.stringify(event)});
       }).catch(()=>controller.abort());
     }
     try {
       const result=await resolveChat(db,cfg,input,viewer,{send,signal});
       send({type:'verified_final',result});
     } catch(error) {
       if(!signal.aborted)send({type:'failed',message:error instanceof AppError?error.message:'检索未能完成，请重试。'});
     }
     await delivery;
   });
 });
 app.get('/preferences',async c=>c.json({historyDays:await historyPreference(db)}));
 app.patch('/preferences',async c=>c.json({historyDays:await updateHistoryPreference(db,await json(c))}));
 app.get('/history',async c=>{
  const limit=Number(c.req.query('limit')??40),offset=Number(c.req.query('offset')??0),query=c.req.query('q')??'';
  if(!Number.isSafeInteger(limit)||limit<1||limit>100||!Number.isSafeInteger(offset)||offset<0||offset>1000000||query.length>2000)throw new AppError('invalid_argument','历史分页或检索参数无效。');
  const group=c.req.query('group')??null;
  if(group!==null&&!/^(thread|topic|legacy|generation|browser|quick|analysis|research):[a-zA-Z0-9._:-]{1,128}$/.test(group))throw new AppError('invalid_argument','会话筛选参数无效。');
  const bounds=[c.req.query('from'),c.req.query('until')];
  let [from,until]=bounds.map(value=>{
    if(value===undefined)return null;
    const date=new Date(value);
    if(!Number.isFinite(date.getTime())||value!==date.toISOString())throw new AppError('invalid_argument','历史时间范围无效。');
    return value;
  });
  if(from&&until&&from>=until)throw new AppError('invalid_argument','历史时间范围无效。');
  if(!group&&!from&&!until&&c.req.query('view')!=='groups'&&c.req.query('allTime')!=='1'){
    const days=await historyPreference(db);
    if(days){
      try{
        const range=personalHistoryFilter('',new Date(),{timeZone:c.req.query('tz')??'Asia/Shanghai',defaultDays:days});
        from=range.from;until=range.until;
      }catch(e){if(e instanceof RangeError)throw new AppError('invalid_argument','历史查询时区无效。');throw e;}
    }
  }
  return c.json(c.req.query('view')==='groups'?await listHistoryGroups(db,limit,offset,query,from,until):await listChatHistory(db,limit,offset,query,group,from,until));
 });
 app.delete('/history/:id',async c=>{await deleteQuickHistory(db,c.req.param('id'));return c.json({ok:true});});
 app.get('/history/:id/related',async c=>c.json(await relatedChatHistory(db,cfg,c.get('user')!,c.req.param('id'))));
 app.get('/history/:id',async c=>c.json(await readChatHistory(db,cfg,c.get('user')!,c.req.param('id'))));
 app.post('/import',async c=>c.json(await importBrowserHistory(db,await json(c))));
 app.post('/turns/:id/generation',async c=>{const body=await json(c);if(!/^[a-zA-Z0-9._:-]{1,128}$/.test(c.req.param('id')))throw new AppError('invalid_argument','会话标识无效。');if(!body||typeof body!=='object'||!('jobId' in body)||typeof body.jobId!=='string'||!/^[a-zA-Z0-9._:-]{1,128}$/.test(body.jobId))throw new AppError('invalid_argument','生成任务标识无效。');return c.json({version:2,...await linkChatGeneration(db,c.req.param('id'),body.jobId)});});
 return app;
}
