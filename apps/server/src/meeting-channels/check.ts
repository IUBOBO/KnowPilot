import assert from 'node:assert/strict';
import { createCipheriv, createHash, randomBytes } from 'node:crypto';
import { DatabaseSync, backup } from 'node:sqlite';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MIGRATIONS } from '../db/migrations.ts';
import { openDb } from '../db/index.ts';
import { changeMeetingAccess, createMeetingGroup } from '../meetings/domain.ts';
import { createMeetingSeries, readSchedule } from '../meetings/schedule/service.ts';
import { decideCandidate, forwardScheduleMessage, listCandidates } from './service.ts';
import { receiveFeishu, type FeishuSettings } from './feishu.ts';

const dir = mkdtempSync(join(tmpdir(), 'knowpilot-channel-'));
const path = join(dir, 'fixture.sqlite');
let db = new DatabaseSync(path);
(await db.exec('PRAGMA foreign_keys=ON; CREATE TABLE schema_migrations(version INTEGER PRIMARY KEY,name TEXT NOT NULL,checksum TEXT NOT NULL,applied_at TEXT NOT NULL)'));
for (const migration of MIGRATIONS.filter(m => m.version <= 43)) {
  (await db.exec(migration.sql));
  const checksum = createHash('sha256').update(migration.sql.replace(/\s+/g, ' ').trim()).digest('hex');
  (await db.prepare('INSERT INTO schema_migrations VALUES(?,?,?,?)').run(migration.version, migration.name, checksum, 'fixture'));
}
for (const [id, role] of [['manager', 'member'], ['admin', 'admin'], ['stranger', 'member']] as const)
  (await db.prepare("INSERT INTO users(id,username,display_name,role,password_hash,created_at,updated_at) VALUES(?,?,?,?,'fixture','2026','2026')").run(id, id, id, role));
const group = (await createMeetingGroup(db, 'admin', '合成课题组')).id;
(await changeMeetingAccess(db, 'admin', group, { kind: 'membership', userId: 'manager', enabled: true }));
(await changeMeetingAccess(db, 'admin', group, { kind: 'series-creator', userId: 'manager', enabled: true }));
const series = (await createMeetingSeries(db, group, 'manager', { title: '模拟组会', anchorDate: '2039-01-01', localTime: '09:00', timeZone: 'Asia/Shanghai' })).id;
const read = async () => (await readSchedule(db, group, series, 'manager'));
const legacy = (await read());
await backup(db, join(dir, 'before-v44.sqlite'));
(await db.close());
({ db } = openDb(path));
assert.deepEqual((await read()), legacy);
assert((await db.prepare("SELECT 1 FROM sqlite_schema WHERE name='meeting_channel_candidates'").get()));
const restored = new DatabaseSync(join(dir, 'before-v44.sqlite'), {readOnly:true});
assert.equal((await restored.prepare('SELECT max(version) AS version FROM schema_migrations').get())?.version, 43);
assert.deepEqual((await restored.prepare('SELECT count(*) AS n FROM meeting_occurrences WHERE series_id=?').get(series))?.n, legacy.occurrences.length);
assert.equal((await restored.prepare('PRAGMA integrity_check').get())?.integrity_check, 'ok');
(await restored.close());
console.log('PASS existing v43 schedules and users survive migration; restored v43 backup integrity');
const first = (await read()).occurrences[0]!;
const forward = async (text: string, sourceRef: string) => (await forwardScheduleMessage(db, group, series, 'manager', { text, sourceRef, occurrenceId: first.id }));
const decide = async (id: string, body: object) => (await decideCandidate(db, group, series, 'manager', id, { expectedRevision: 1, ...body }));
await assert.rejects(async () => (await listCandidates(db, group, series, 'stranger')));
const x = (await forward('组会改期到 2039-01-03 10:45', 'source-a'));
assert.equal(x.date, '2039-01-03'); assert.equal(x.localTime, '10:45');
assert.equal((await forward('组会改期到 2039-01-03 10:45', 'source-a')).id, x.id);
await assert.rejects(async () => (await forward('组会改到下周', 'source-a')), /不同内容/);
const y = (await forward('组会是否取消？', 'source-b'));
assert.equal(y.action, 'unclear'); assert.equal(y.date, null);
assert.deepEqual((await read()).occurrences[0], first);
await assert.rejects(async () => (await decide(x.id, { decision: 'confirm', action: 'cancel' })), /明确确认/);
const confirm = { decision: 'confirm', confirmed: true, action: 'reschedule', date: x.date, localTime: x.localTime, timeZone: 'Asia/Shanghai' };
const other = (await forward('取消本次组会', 'source-c'));
assert.equal((await decide(other.id, { decision: 'withdraw' })).status, 'withdrawn');
await assert.rejects(async () => (await decide(other.id, confirm)), /状态已变化/);
// A failed audit write must also roll back the underlying occurrence change.
(await db.exec("CREATE TRIGGER simulate_interrupt BEFORE INSERT ON meeting_channel_audit WHEN new.kind='confirm' BEGIN SELECT RAISE(ABORT,'simulated'); END"));
await assert.rejects(async () => (await decide(x.id, confirm)), /simulated/); assert.deepEqual((await read()).occurrences[0], first);
(await db.exec('DROP TRIGGER simulate_interrupt'));
assert.equal((await decide(x.id, confirm)).confirmedBy, 'manager');
assert.equal((await read()).occurrences[0]!.startsAt, '2039-01-03T02:45:00.000Z');
assert.equal((await read()).series.revision, 1);
await assert.rejects(async () => (await decide(y.id, { decision: 'confirm', confirmed: true, action: 'cancel' })), /已更新/);
console.log('PASS manual-forward dedup, ambiguity, conflicts, scoping, revision, withdrawal and atomic manager confirmation');
const binding = { tenant: 'tenant-fixture', chat: 'chat-fixture', senderOpenId: 'sender-fixture', group, series, manager: 'manager' };
const settings: FeishuSettings = { appId: 'app-fixture', botOpenId: 'bot-fixture', token: 'fixture-token', key: 'fixture-key', bindings: [binding] };
const second = (await read()).occurrences[1]!;
function request(payload: object, invalid = false) {
  const iv = randomBytes(16), cipher = createCipheriv('aes-256-cbc', createHash('sha256').update(settings.key).digest(), iv);
  const encrypt = Buffer.concat([iv, cipher.update(JSON.stringify(payload)), cipher.final()]).toString('base64');
  const body = JSON.stringify({ encrypt }), timestamp = String(Math.floor(Date.now() / 1000)), nonce = randomBytes(10).toString('hex');
  const sig = createHash('sha256').update(timestamp + nonce + settings.key + body).digest('hex');
  return new Request('http://local.test/events', {
    method: 'POST', body, headers: {
      'x-lark-request-timestamp': timestamp,
      'x-lark-request-nonce': nonce,
      'x-lark-signature': invalid ? '0'.repeat(64) : sig
    }
  });
}
const message = {
  message_id: 'om_1', message_type: 'text', chat_type: 'group', chat_id: binding.chat, mentions: [{ id: { open_id: settings.botOpenId } }],
  content: JSON.stringify({ text: '组会推迟到下周。场次：' + second.id })
};
function envelope(chat = message.chat_id, senderId = binding.senderOpenId) {
  return {
    header: { token: settings.token, app_id: settings.appId, tenant_key: binding.tenant, event_type: 'im.message.receive_v1' },
    event: { sender: { sender_type: 'user', sender_id: { open_id: senderId } }, message: { ...message, chat_id: chat } }
  };
}
await assert.rejects(receiveFeishu(db, undefined, request(envelope())), /未配置/);
await assert.rejects(receiveFeishu(db, settings, request(envelope(), true)), /绑定无效/);
await assert.rejects(receiveFeishu(db, settings, request(envelope('other'))), /绑定无效/);
await assert.rejects(receiveFeishu(db, settings, request(envelope(message.chat_id, 'unknown'))), /绑定无效/);
assert.deepEqual(await receiveFeishu(db, settings, request(envelope())), { accepted: true });
await receiveFeishu(db, settings, request(envelope()));
assert.equal((await listCandidates(db, group, series, 'manager')).filter(i => i.sourceRef.endsWith(':om_1')).length, 1);
assert.deepEqual((await read()).occurrences[1], second);
const modified = envelope();
modified.event.message = { ...modified.event.message, message_id: 'om_edit' };
await receiveFeishu(db, settings, request(modified));
modified.event.message.content = JSON.stringify({ text: '组会取消 场次：' + second.id });
await receiveFeishu(db, settings, request(modified));
assert.equal((await listCandidates(db, group, series, 'manager')).find(i => i.sourceRef.endsWith(':om_edit'))?.status, 'withdrawn');
assert.deepEqual((await read()).occurrences[1], second);
const feishu = (await listCandidates(db, group, series, 'manager')).find(i => i.sourceRef.endsWith(':om_1'))!;
(await decide(feishu.id, { decision: 'confirm', confirmed: true, action: 'cancel' }));
assert.deepEqual(await receiveFeishu(db, settings, request(envelope())), { accepted: true });
const unsigned = (event: object) => new Request('http://local.test/events', { method: 'POST', body: request(event).body, duplex: 'half' } as RequestInit);
assert.deepEqual(await receiveFeishu(db, settings, unsigned({ type: 'url_verification', token: settings.token, challenge: 'fixture' })), { challenge: 'fixture' });
await assert.rejects(receiveFeishu(db, settings, unsigned(envelope())), /绑定无效/);
for (let i = 0; i < 35; i++) {
  try { (await forward('组会调整 ' + i, 'limit-' + i)); }
  catch (error) { assert.match(String(error), /过多/); break; }
  assert(i < 34, 'Expected input rate limit');
}
assert(!JSON.stringify((await db.prepare('SELECT * FROM meeting_channel_candidates').all())).includes('组会是否取消'));
assert(!JSON.stringify((await db.prepare('SELECT * FROM meeting_channel_audit').all())).includes('组会是否取消'));
assert.deepEqual((await db.prepare('PRAGMA foreign_key_check').all()), []);
console.log('PASS signed encrypted synthetic Feishu event, disabled binding, bad signature, unknown group/sender, idempotence, no schedule write');
(await db.close());
