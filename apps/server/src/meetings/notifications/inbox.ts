import { AppError } from '@knowpilot/shared';
import { withWriteTransaction, type Db } from '../../db/index.ts';
import type { MeetingNotification, MeetingNotificationInbox, MeetingReminderKind } from '@knowpilot/shared';

const scope = "FROM meeting_notification_outbox o JOIN meeting_notification_jobs j ON j.id=o.job_id " +
  "JOIN meeting_series_scopes s ON s.id=j.series_id " +
  "JOIN meeting_memberships m ON m.group_id=s.group_id AND m.user_id=j.recipient AND m.active=1 " +
  "JOIN users u ON u.id=j.recipient AND u.status='active' AND u.role='member' " +
  "WHERE j.recipient=? AND o.state='delivered' AND (j.occurrence_id IS NULL OR EXISTS (" +
  "SELECT 1 FROM meeting_participants p WHERE p.occurrence_id=j.occurrence_id AND p.user_id=j.recipient AND p.included=1))";
const pageSize=30;

function decodeCursor(raw: string | undefined): [number,string] {
  if(raw===undefined) return [Number.MAX_SAFE_INTEGER,''];
  try {
    if(!/^[A-Za-z0-9_-]{1,1000}$/.test(raw)) throw Error();
    const decoded:unknown=JSON.parse(Buffer.from(raw,'base64url').toString('utf8'));
    if(!Array.isArray(decoded)||decoded.length!==2||!Number.isSafeInteger(decoded[0])||decoded[0]<0||typeof decoded[1]!=='string'||decoded[1].length>400) throw Error();
    return [decoded[0],decoded[1]];
  } catch {
    throw new AppError('invalid_argument','通知分页位置无效。');
  }
}

export async function readInbox(db: Db, actor: string, cursor?: string): Promise<MeetingNotificationInbox> {
  const [before,id]=decodeCursor(cursor);
  return await withWriteTransaction(db, async () => {
    const unread=(await countUnread(db,actor));
    const rows=(await db.prepare("SELECT j.id,j.kind,j.series_id,j.sequence_no,j.occurrence_id,o.delivered_at,o.read_at "+scope+
      " AND (o.delivered_at<? OR (o.delivered_at=? AND j.id<?)) ORDER BY o.delivered_at DESC,j.id DESC LIMIT ?")
      .all(actor,before,before,id,pageSize+1));
    const page=rows.slice(0,pageSize);
    const items=page.map((r):MeetingNotification=>({
      id:String(r['id']),kind:r['kind'] as MeetingReminderKind,seriesId:String(r['series_id']),sequence:Number(r['sequence_no']),
      occurrenceId:r['occurrence_id']===null?null:String(r['occurrence_id']),
      receivedAt:new Date(Number(r['delivered_at'])).toISOString(),
      readAt:r['read_at']===null?null:new Date(Number(r['read_at'])).toISOString(),
    }));
    const last=page.at(-1);
    const next=rows.length>pageSize&&last?Buffer.from(JSON.stringify([last['delivered_at'],last['id']])).toString('base64url'):null;

    return {items,unread,next};
  });
}

export async function countUnread(db: Db, actor: string): Promise<number> {
  return Number((await db.prepare("SELECT COUNT(*) AS count "+scope+" AND o.read_at IS NULL").get(actor))?.['count']??0);
}

export async function markNotificationRead(db: Db, actor: string, id: string, now: number): Promise<{readAt:string}> {
  return (await withWriteTransaction(db,async ()=>{
    const row=(await db.prepare('SELECT o.read_at '+scope+' AND j.id=?').get(actor,id));
    if(!row) throw new AppError('not_found','找不到这条组会提醒。');
    const readAt=row['read_at']===null?now:Number(row['read_at']);
    if (row['read_at']===null) (await db.prepare('UPDATE meeting_notification_outbox SET read_at=? WHERE job_id=?').run(readAt,id));
    return {readAt:new Date(readAt).toISOString()};
  }));
}
