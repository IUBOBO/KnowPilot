import type { Context, Hono } from 'hono';
import type { AuthUser } from '@knowpilot/shared';
import type { Db } from '../db/index.ts';
import { feishuSettings, receiveFeishu } from './feishu.ts';
import { decideCandidate, forwardScheduleMessage, listCandidates } from './service.ts';

const prefix = '/api/v1/meeting-groups/:group/series/:series/channel/candidates';
const inbound = '/api/v1/meeting-channels/feishu/events';
export const channelPermissions = [
  { method: 'GET', path: prefix, rule: 'meeting.access' },
  { method: 'POST', path: prefix, rule: 'meeting.access' },
  { method: 'POST', path: prefix + '/:candidate', rule: 'meeting.access' },
  { method: 'POST', path: inbound, rule: 'public' },
] as const;

type Env = { Variables: { requestId: string; user: AuthUser | null } };
export function registerChannelRoutes(app: Hono<Env>, db: Db, readObject: (c: Context<Env>) => Promise<Record<string, unknown>>) {
  const settings = feishuSettings();
  app.get(prefix, async c => {
    const group = c.req.param('group'), series = c.req.param('series'), actor = c.get('user')!.id;
    return c.json({ items: (await listCandidates(db, group, series, actor)), bound: settings?.bindings.some(b => b.group === group && b.series === series) ?? false });
  });
  app.post(prefix, async c => c.json((await forwardScheduleMessage(db, c.req.param('group'), c.req.param('series'), c.get('user')!.id, await readObject(c))), 201));
  app.post(prefix + '/:candidate', async c => c.json((await decideCandidate(db, c.req.param('group')!, c.req.param('series')!, c.get('user')!.id, c.req.param('candidate')!, await readObject(c)))));
  app.post(inbound, async c => c.json(await receiveFeishu(db, settings, c.req.raw)));
}
