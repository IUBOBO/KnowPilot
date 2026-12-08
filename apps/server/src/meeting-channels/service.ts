import { cursorColumn } from '../db/dialect.ts';
import { createHash, randomUUID } from 'node:crypto';
import { AppError, type ScheduleCandidate } from '@knowpilot/shared';
import { withWriteTransaction, type Db } from '../db/index.ts';
import { assertSeriesManager } from '../meetings/domain.ts';
import { changeOccurrenceInTransaction } from '../meetings/schedule/service.ts';

type Input = Record<string, unknown>;
const fields = "id, occurrence_id AS \"occurrenceId\", occurrence_revision AS \"occurrenceRevision\", revision,\n  source_ref AS \"sourceRef\", action, date, local_time AS \"localTime\", status, submitted_by AS \"submittedBy\",\n  confirmed_by AS \"confirmedBy\", created_at AS \"createdAt\"";
function invalid(message: string): never { throw new AppError('invalid_argument', message); }
function conflict(message: string): never { throw new AppError('invalid_argument', message, { httpStatus: 409 }); }
function missing(): never { throw new AppError('not_found', '找不到可管理的场次或安排候选。'); }
async function byId(db: Db, series: string, id: string): Promise<ScheduleCandidate> {
  return (await db.prepare('SELECT ' + fields + ' FROM meeting_channel_candidates WHERE series_id=? AND id=?')
    .get(series, id)) as unknown as ScheduleCandidate ?? missing();
}
async function audit(db: Db, id: string, kind: string, actor: string, revision: number, details: object) {
  (await db.prepare('INSERT INTO meeting_channel_audit(candidate_id,kind,actor,revision,details_json,at) VALUES(?,?,?,?,?,?)')
    .run(id, kind, actor, revision, JSON.stringify(details), new Date().toISOString()));
}
export async function listCandidates(db: Db, group: string, series: string, actor: string) {
  (await assertSeriesManager(db, group, series, actor));
  return (await db.prepare('SELECT ' + fields + ` FROM meeting_channel_candidates c WHERE series_id=? AND EXISTS (
    SELECT 1 FROM meeting_series_managers mgr JOIN meeting_memberships m USING(group_id,user_id)
    JOIN users u ON u.id=m.user_id WHERE mgr.series_id=c.series_id AND mgr.group_id=? AND mgr.user_id=?
    AND m.active=1 AND u.status='active') ORDER BY created_at DESC,${cursorColumn(db)} DESC`)
    .all(series, group, actor)) as unknown as ScheduleCandidate[];
}
export async function forwardScheduleMessage(db: Db, group: string, series: string, actor: string, body: Input, source: 'manual' | 'feishu' = 'manual') {
  return (await withWriteTransaction(db, async () => {
    (await assertSeriesManager(db, group, series, actor));
    if (typeof body.text !== 'string' || !body.text.trim() || body.text.length > 2000) invalid('请转发 1–2000 字的组会安排。');
    if (typeof body.occurrenceId !== 'string') invalid('请选择目标场次。');
    const text = body.text.trim();
    const hash = createHash('sha256').update(text).digest('hex');
    const ref = body.sourceRef || ('forward-' + createHash('sha256').update(body.occurrenceId + '|' + hash).digest('hex').slice(0, 24));
    if (typeof ref !== 'string' || !/^[A-Za-z0-9_.:-]{1,160}$/.test(ref)) invalid('消息编号仅支持字母、数字、点、冒号、横线及下划线。');
    if (source === 'manual' && ref.startsWith('feishu:')) invalid('请使用转发消息编号。');
    const existing = (await db.prepare('SELECT id,content_hash,occurrence_id,status,revision FROM meeting_channel_candidates WHERE series_id=? AND source_ref=?').get(series, ref));
    if (existing) {
      if (existing.content_hash === hash && existing.occurrence_id === body.occurrenceId) return (await byId(db, series, String(existing.id)));
      if (source === 'feishu') {
        if (existing.status === 'pending') {
          const next = Number(existing.revision) + 1;
          (await db.prepare("UPDATE meeting_channel_candidates SET status='withdrawn',revision=? WHERE id=?").run(next, existing.id!));
          (await audit(db, String(existing.id), 'source_changed', actor, next, { sourceRef: ref }));
        }
        return (await byId(db, series, String(existing.id)));
      }
      conflict('该来源已有不同内容，请先撤回旧候选，再使用新的修订编号转发。');
    }
    const occurrence = (await db.prepare('SELECT revision,status FROM meeting_occurrences WHERE series_id=? AND id=?').get(series, body.occurrenceId));
    if (!occurrence) missing();
    if (!['planned', 'rescheduled'].includes(String(occurrence.status))) conflict('场次已经结束或取消。');
    const recent = (await db.prepare('SELECT count(*) AS n FROM meeting_channel_candidates WHERE submitted_by=? AND created_at>?').get(actor, new Date(Date.now() - 60000).toISOString()));
    if (Number(recent?.n) >= 30) throw new AppError('rate_limited', '安排消息过多，请稍后重试。');
    // Extract only unambiguous literals. Never save unredacted group text or guess a date.
    const dates = [...text.matchAll(/\b(\d{4}-\d{2}-\d{2})\b/g)];
    const times = [...text.matchAll(/\b([01]\d|2[0-3]):([0-5]\d)\b/g)];
    const date = dates.length === 1 ? dates[0]![1]! : null;
    const time = times.length === 1 ? times[0]![0] : null;
    const cancel = /取消/.test(text), move = /延期|改期|推迟|提前|改为|改到/.test(text);
    const action = cancel === move || /不取消|暂不|不再|是否|[?？]/.test(text) ? 'unclear' : cancel ? 'cancel' : 'reschedule';
    const id = randomUUID();
    (await db.prepare(`INSERT INTO meeting_channel_candidates(id,series_id,occurrence_id,occurrence_revision,source_ref,content_hash,
      action,date,local_time,status,submitted_by,created_at) VALUES(?,?,?,?,?,?,?,?,?,'pending',?,?)`)
      .run(id, series, body.occurrenceId, occurrence.revision!, ref, hash, action, date, time, actor, new Date().toISOString()));
    (await audit(db, id, 'forward', actor, 1, { source, sourceRef: ref }));
    return (await byId(db, series, id));
  }));
}
export async function decideCandidate(db: Db, group: string, series: string, actor: string, id: string, body: Input) {
  return (await withWriteTransaction(db, async () => {
    (await assertSeriesManager(db, group, series, actor));
    const candidate = (await byId(db, series, id));
    if (body.expectedRevision !== candidate.revision || candidate.status !== 'pending') conflict('候选状态已变化，请刷新。');
    const revision = candidate.revision + 1;
    if (body.decision === 'withdraw') {
      (await db.prepare("UPDATE meeting_channel_candidates SET status='withdrawn',revision=? WHERE id=?").run(revision, id));
      (await audit(db, id, 'withdraw', actor, revision, {}));
    } else {
      if (body.decision !== 'confirm' || body.confirmed !== true || !['reschedule', 'cancel'].includes(String(body.action))) invalid('请明确确认本次场次的调整。');
      if (body.action === 'reschedule') {
        const rule = (await db.prepare(`SELECT r.time_zone FROM meeting_schedule_rules r JOIN meeting_series s
          ON s.id=r.series_id AND s.revision=r.revision WHERE s.id=?`).get(series));
        if (rule?.time_zone !== body.timeZone) conflict('系列时区已变化，请重新核对安排。');
      }
      const result = (await changeOccurrenceInTransaction(db, group, series, candidate.occurrenceId, actor, { ...body, expectedRevision: candidate.occurrenceRevision }));
      (await db.prepare("UPDATE meeting_channel_candidates SET status='confirmed',revision=?,confirmed_by=? WHERE id=?").run(revision, actor, id));
      (await audit(db, id, 'confirm', actor, revision, { action: body.action, startsAt: result.startsAt, occurrenceRevision: result.revision }));
    }
    return (await byId(db, series, id));
  }));
}
