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
  app.get(base,c=>c.json(readInbox(db,c.get('user')!.id,c.req.query('before')),200,privateHeaders));
  app.get(base+'/unread',c=>c.json({unread:countUnread(db,c.get('user')!.id)},200,privateHeaders));
  app.get(preferences,c=>c.json(preferenceFor(db,c.get('user')!.id),200,privateHeaders));
  app.put(preferences,async c=>c.json(savePreferences(db,c.get('user')!.id,await readObject(c))));
  app.post(read,c=>c.json(markNotificationRead(db,c.get('user')!.id,c.req.param('id')!,Date.now())));
}
