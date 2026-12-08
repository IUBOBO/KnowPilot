import type { Context,Hono } from 'hono';
import type { AuthUser } from '@knowpilot/shared';
import type { Db } from '../../db/index.ts';
import { countUnread, markNotificationRead, readInbox } from './inbox.ts';
import { preferenceFor, savePreferences } from './preferences.ts';

type Env={Variables:{requestId:string;user:AuthUser|null}};
const base='/api/v1/meeting-notifications';
const preferences=base+'/preferences';
const read=base+'/:id/read';
const privateHeaders={'Cache-Control':'private, no-store'};

export const meetingNotificationPermissions=[
  {method:'GET',path:base,rule:'meeting.access'},
  {method:'GET',path:base+'/unread',rule:'meeting.access'},
  {method:'GET',path:preferences,rule:'meeting.access'},
  {method:'PUT',path:preferences,rule:'meeting.access'},
  {method:'POST',path:read,rule:'meeting.access'},
] as const;

export function registerMeetingNotificationRoutes(
  app:Hono<Env>,db:Db,readObject:(c:Context<Env>)=>Promise<Record<string,unknown>>,
): void {
  app.get(base,async c=>c.json((await readInbox(db,c.get('user')!.id,c.req.query('before'))),200,privateHeaders));
  app.get(base+'/unread',async c=>c.json({unread:(await countUnread(db,c.get('user')!.id))},200,privateHeaders));
  app.get(preferences,async c=>c.json((await preferenceFor(db,c.get('user')!.id)),200,privateHeaders));
  app.put(preferences,async c=>c.json((await savePreferences(db,c.get('user')!.id,await readObject(c)))));
  app.post(read,async c=>c.json((await markNotificationRead(db,c.get('user')!.id,c.req.param('id')!,Date.now()))));
}
