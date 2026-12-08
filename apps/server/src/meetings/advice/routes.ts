import type {Context,Hono} from 'hono';
import type {AuthUser} from '@knowpilot/shared';
import type {KnowledgeDeps} from '../../knowledge/generate.ts';
import {listTaskSubjects} from '../tasks/service.ts';
import {parseInput,preview} from './sources.ts';
import {adviceList,generateAdvice,markAdvice} from './service.ts';
type Env={Variables:{user:AuthUser|null;requestId:string}};
const base='/api/v1/research-advice',path=base+'/:group/:owner';
export const advicePermissions=[{method:'GET',path:base,rule:'meeting.access'},{method:'GET',path,rule:'meeting.access'},
  {method:'POST',path:path+'/preview',rule:'meeting.access'},{method:'POST',path:path+'/generate',rule:'meeting.access'},{method:'POST',path:path+'/:id/decision',rule:'meeting.access'}] as const;
export function registerAdviceRoutes(app:Hono<Env>,deps:KnowledgeDeps,body:(c:Context<Env>)=>Promise<Record<string,unknown>>){
  const args=(c:Context<Env>)=>{c.header('Cache-Control','private, no-store');return [c.req.param('group')!,c.req.param('owner')!,c.get('user')!.id] as const;};
  app.get(base,async c=>{c.header('Cache-Control','private, no-store');return c.json((await listTaskSubjects(deps.db,c.get('user')!.id)));});
  app.get(path,async c=>c.json((await adviceList(deps,...args(c),true))));
  app.post(path+'/preview',async c=>c.json(await preview(deps,...args(c),parseInput(await body(c)))));
  app.post(path+'/generate',async c=>c.json(await generateAdvice(deps,...args(c),await body(c))));
  app.post(path+'/:id/decision',async c=>c.json((await markAdvice(deps,...args(c),c.req.param('id')!,await body(c)))));
}
