import assert from 'node:assert/strict';
import type { MentorMemberProfile, MentorWorkspace } from '@knowpilot/shared';
import { createLabModels } from '../../agent/models.ts';
import { createApp } from '../../app.ts';
import { createSession, SESSION_COOKIE } from '../../auth/session.ts';
import { loadConfig } from '../../config.ts';
import { openDb } from '../../db/index.ts';
import { participants } from '../../eval/meeting/fixtures.ts';
import { changeMeetingAccess } from '../domain.ts';
import { saveSubmission } from '../submissions/service.ts';
import { seedMentorWorkspace } from './fixture.ts';

const { db, migration } = openDb(':memory:');
const now = new Date();
const config = { ...loadConfig(), dbPath: ':memory:', deepseekApiKey: undefined, modelBaseUrl: undefined };
const models = createLabModels();
models.streamSimple = () => { throw Error('External models disabled in mentor fixture'); };
models.completeSimple = async () => { throw Error('External models disabled in mentor fixture'); };
const app = (await createApp({ db, config, models, schemaVersion: migration.toVersion, startedAt: now.getTime() }));
const cookie = new Map<string, string>();
for (const [id, role] of participants) {
  (await db.prepare("INSERT INTO users(id,username,display_name,role,password_hash,created_at,updated_at) VALUES(?,?,?,?,'fixture',?,?)")
    .run(id, id, id, role, now.toISOString(), now.toISOString()));
  cookie.set(id, SESSION_COOKIE + '=' + (await createSession(db, { userId: id, now, idleDays: 1, maxDays: 1, ip: null, userAgent: null })).token);
}
const root = '/api/v1/mentor-workspace';
const call = (actor: string, path = root) => app.request(path, { headers: { cookie: cookie.get(actor) ?? '' } });
async function ok<T>(actor: string, path = root): Promise<T> {
  const response = await call(actor, path);
  assert.equal(response.status, 200);
  return response.json() as Promise<T>;
}
assert.deepEqual((await ok<MentorWorkspace>('mentor-a')).members, []);
const f = (await seedMentorWorkspace({ db, config, models }, now));
const profile = root + '/' + f.group + '/' + f.owner;
const record = '/api/v1/meetings/' + f.occurrences[0]!.id + '/feedback/' + f.owner + '/' + f.versions[0];
const history = '/api/v1/research-history/' + f.group + '/' + f.owner;

assert.equal((await call('')).status, 401);
for (const actor of ['admin', 'student-a', 'peer-a', 'unassigned']) {
  assert.equal((await call(actor)).status, 403);
  assert.equal((await call(actor, profile)).status, 403);
}
assert.equal((await call('mentor-b', profile)).status, 404);
assert.equal((await call('mentor-b', record)).status, 404);
assert.equal((await call('mentor-a', root + '/' + f.otherGroup + '/student-b')).status, 404);
const workspace = await ok<MentorWorkspace>('mentor-a');
assert.deepEqual(workspace.members.map(m => m.subject.owner), ['peer-a', f.owner]);
assert.deepEqual((await ok<MentorWorkspace>('mentor-b')).members.map(m => m.subject.owner), ['student-b']);
const peer = workspace.members[0]!;
assert.equal(peer.recent?.submittedAt, null);
assert.equal(peer.recent?.record, null);
assert.equal(peer.cycles[0]?.latest, null);
assert(!JSON.stringify(workspace).includes(f.privateText));
const empty = await ok<MentorMemberProfile>('mentor-b', root + '/' + f.otherGroup + '/student-b');
assert.deepEqual([empty.recent, empty.upcoming, empty.cycles, empty.awaitingReview, empty.pendingFeedback], [null, null, [], [], []]);

const member = await ok<MentorMemberProfile>('mentor-a', profile);
assert.equal(member.recent?.record?.id, f.versions[1]);
assert(member.upcoming && Date.parse(member.upcoming.startsAt) >= now.getTime());
assert.equal(member.cycles[0]?.latest?.id, f.progress.id);
assert.equal(member.cycles[0]?.latest?.sequence, f.cycle.sequence);
assert.equal(member.cycles[0]?.latest?.excerpt, f.currentText);
assert.equal(member.awaitingReview[0]?.id, f.task);
assert.equal(member.pendingFeedback.length, 1);
assert.equal(member.pendingFeedback[0]?.version, f.versions[0]);
assert.equal(member.pendingFeedback[0]?.count, 1);
assert(!JSON.stringify(member).includes(f.pendingText));
assert(!JSON.stringify(await ok('student-a', record)).includes(f.pendingText));
assert(JSON.stringify(await ok('mentor-a', record)).includes(f.pendingText));
assert(!JSON.stringify(await ok('mentor-a', history)).includes(f.pendingText));

(await changeMeetingAccess(db, 'admin', f.group, { kind: 'membership', userId: 'mentor-b', enabled: true }));
(await f.appoint(f.group, 'mentor-b', f.owner, true));
assert.deepEqual((await ok<MentorMemberProfile>('mentor-b', profile)).pendingFeedback, []);
assert(!JSON.stringify(await ok('mentor-b', record)).includes(f.pendingText));
(await f.appoint(f.group, 'mentor-a', f.owner, false));
for (const path of [profile, record, history]) assert.equal((await call('mentor-a', path)).status, 404);
assert.deepEqual((await ok<MentorWorkspace>('mentor-a')).members.map(m => m.subject.owner), ['peer-a']);
(await saveSubmission(db, f.occurrences[0]!.id, f.owner, { action: 'withdraw', revision: 1 }));
assert.equal((await call('mentor-b', record)).status, 404);
assert(!JSON.stringify(await ok('mentor-b', history)).includes('经修订的合成实验问题'));
(await changeMeetingAccess(db, 'admin', f.group, { kind: 'membership', userId: f.owner, enabled: false }));
for (const path of [profile, record, history]) assert.equal((await call('mentor-b', path)).status, 404);
assert.deepEqual((await db.prepare('PRAGMA foreign_key_check').all()), []);
(await db.close());
console.log('PASS mentor workspace: role and assignment isolation, empty and unsubmitted records, progress, pending author scope, reassignment and departure.');
