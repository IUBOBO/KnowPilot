import type {Context,Hono} from 'hono';
import {AppError,parseHistoryAnnotation,type AuthUser} from '@knowpilot/shared';
import type {Db} from '../../db/index.ts';
import {listTaskSubjects} from '../tasks/service.ts';
import {researchHistory,annotateHistory} from './service.ts';

type Env={Variables:{user:AuthUser|null;requestId:string}};
const base='/api/v1/research-history',path=base+'/:group/:owner';
export const historyPermissions=[{method:'GET',path:base,rule:'meeting.access'},{method:'GET',path,rule:'meeting.access'},{method:'POST',path,rule:'meeting.access'}] as const;
export function registerHistoryRoutes(app:Hono<Env>,db:Db,readObject:(c:Context<Env>)=>Promise<Record<string,unknown>>){
  const args=(c:Context<Env>)=>[c.req.param('group')!,c.req.param('owner')!,c.get('user')!.id] as const;
  app.get(base,async c=>{c.header('Cache-Control','private, no-store');return c.json((await listTaskSubjects(db,c.get('user')!.id)));});
  app.get(path,async c=>{c.header('Cache-Control','private, no-store');return c.json((await researchHistory(db,...args(c),c.req.query('from'),c.req.query('to'))));});
  app.post(path,async c=>{const body=parseHistoryAnnotation(await readObject(c));if(!body)throw new AppError('invalid_argument','标注参数无效。');(await annotateHistory(db,...args(c),body));return c.json({ok:true});});
}
