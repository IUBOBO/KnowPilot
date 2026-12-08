import { AppError, type AuthUser } from '@knowpilot/shared';
import type { Context, Hono } from 'hono';
import type { Db } from '../../db/index.ts';
import { mentorMemberProfile, mentorWorkspace } from './service.ts';

type Env = { Variables: { user: AuthUser | null; requestId: string } };
const base = '/api/v1/mentor-workspace';
const profile = `${base}/:group/:owner` as const;

export const mentorWorkspacePermissions = [
  { method: 'GET', path: base, rule: 'meeting.access' },
  { method: 'GET', path: profile, rule: 'meeting.access' },
] as const;

function mentor(c: Context<Env>): string {
  const user = c.get('user');
  if (user?.role !== 'mentor') throw new AppError('permission_denied', '导师工作台仅对导师开放。');
  c.header('Cache-Control', 'private, no-store');
  return user.id;
}

export function registerMentorWorkspaceRoutes(app: Hono<Env>, db: Db, clock = () => new Date()) {
  app.get(base, async c => c.json((await mentorWorkspace(db, mentor(c), clock()))));
  app.get(profile, async c => c.json((await mentorMemberProfile(db, mentor(c), c.req.param('group'), c.req.param('owner'), clock()))));
}
