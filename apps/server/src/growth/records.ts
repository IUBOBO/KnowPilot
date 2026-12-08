import { cursorColumn } from '../db/dialect.ts';
import { randomUUID } from 'node:crypto';
import { canManageGrowthArchive, canActForGrowthStudent } from '@knowpilot/shared';
import type {
  AuthUser,
  GrowthCitation,
  GrowthEntry,
  GrowthEntrySide,
  GrowthMatch,
  GrowthPerson,
  GrowthPreview,
  GrowthRevision,
  GrowthSource,
} from '@knowpilot/shared';
import { type Db, withWriteTransaction } from '../db/index.ts';
import type { KnowledgeDeps } from '../knowledge/generate.ts';
import { digest } from '../meetings/advice/sources.ts';
import { absent, conflict, denied, field, invalid, peopleFor, personFor } from './access.ts';
import { modelTarget } from './target.ts';

type Body = Record<string, unknown>;
export async function readEntries(db: Db, id: string, viewer?: { user: AuthUser; access: GrowthPerson['access'] }): Promise<GrowthEntry[]> {
  const rows = (await db
    .prepare(
      `SELECT id,meeting_date AS date FROM growth_entries WHERE person_id=? ORDER BY meeting_date DESC,${cursorColumn(db)} DESC`,
    )
    .all(id));
  return (await Promise.all(rows.map(async (row) => {
    const entry = String(row.id);
    const versions = (await db
      .prepare(
        `SELECT v.revision,v.raw,v.quote,v.source,u.display_name AS by,v.at,v.withdrawn FROM growth_versions v
      JOIN users u ON u.id=v.actor WHERE entry_id=? ORDER BY revision DESC`,
      )
      .all(entry))
      .map((v) => ({ ...v, withdrawn: !!v.withdrawn })) as unknown as GrowthRevision[];
    const withdrawn = versions[0]!.withdrawn;
    return {
      id: entry,
      date: String(row.date),
      versions: withdrawn ? versions.map((v) => ({ ...v, raw: '', quote: '' })) : versions,
      responses: withdrawn
        ? []
        : (await Promise.all((await db
            .prepare(
              `SELECT r.id,r.text,r.at,r.actor,u.display_name AS by FROM growth_responses r JOIN users u ON u.id=r.actor WHERE entry_id=? AND NOT EXISTS(SELECT 1 FROM growth_response_withdrawals w WHERE w.response_id=r.id) ORDER BY r.at,${cursorColumn(db, "r")}`,
            )
            .all(entry))
            .map(async (r) => ({
              id: String(r.id),
              text: String(r.text),
              at: String(r.at),
              by: String(r.by),
              canWithdraw: viewer?.access === 'self' || (viewer?.access === 'admin' && viewer.user.id === r.actor),
              files: (await db
                .prepare('SELECT id,name FROM growth_files WHERE response_id=? AND withdrawn=0')
                .all(r.id!))
                .map((f) => ({ id: String(f.id), name: String(f.name), href: fileUrl(id, String(f.id)) })),
            })))),
    };
  })));
}
export const fileUrl = (id: string, f: string) =>
  '/api/v1/growth/people/' + encodeURIComponent(id) + '/files/' + encodeURIComponent(f);
export async function currentVersion(db: Db, id: string) {
  return Number((await db.prepare('SELECT version FROM growth_archives WHERE person_id=?').get(id))?.version ?? 0);
}
export async function citations(db: Db, id: string, entries: string[]): Promise<GrowthCitation[]> {
  const query =
    db.prepare(`SELECT e.id AS entry,v.revision,e.meeting_date AS date,u.display_name AS by,v.source,v.quote AS text,v.withdrawn
    FROM growth_entries e JOIN growth_versions v ON e.id=v.entry_id JOIN users u ON u.id=v.actor
    WHERE e.person_id=? AND e.id=? ORDER BY v.revision DESC LIMIT 1`);
  return (await Promise.all(entries.map(async (entry) => {
    const r = (await query.get(id, entry));
    return r && !r.withdrawn
      ? [
          {
            id: 'H' + entry,
            entry,
            revision: Number(r.revision),
            date: String(r.date),
            by: String(r.by),
            source: r.source as GrowthSource,
            text: String(r.text),
          },
        ]
      : [];
  }))).flat();
}
export async function bump(db: Db, id: string, entries: string[], responseId?: string) {
  const version = Number(
    (await db
      .prepare(
        'INSERT INTO growth_archives(person_id,version) VALUES(?,1) ON CONFLICT(person_id) DO UPDATE SET version=version+1 RETURNING version',
      )
      .get(id))!.version,
  );
  (await db.prepare(
    "UPDATE growth_advice SET state='outdated',lease=NULL,detail='已有更新的档案版本。' WHERE person_id=? AND state IN ('awaiting','running','queued','failed')",
  ).run(id));
  const refs = (await citations(db, id, entries)).map((s) => ({ entry: s.entry, revision: s.revision, responseId }));
  (await db.prepare('INSERT INTO growth_advice(person_id,version,state,refs,detail) VALUES(?,?,?,?,?)').run(
    id,
    version,
    refs.length ? 'awaiting' : 'outdated',
    JSON.stringify(refs),
    refs.length ? '等待本次材料的发送授权。' : '来源已撤回。',
  ));
  return version;
}
function adminEntrySide(actor: AuthUser, value: unknown): GrowthEntrySide | null {
  if (actor.role !== 'admin') {
    if (value !== undefined) denied();
    return null;
  }
  if (value === undefined) return 'mentor';
  if (value !== 'student' && value !== 'mentor') invalid('请选择代录导师意见或学生转述。');
  return value;
}
async function importData(deps: KnowledgeDeps, actor: AuthUser, b: Body) {
  const entrySide = adminEntrySide(actor, b.entrySide);
  const text = field(b.text, '组会原文', 32000),
    date = field(b.date, '组会日期', 10);
  if (
    !/^\d{4}-\d\d-\d\d$/.test(date) ||
    !Number.isFinite(Date.parse(date)) ||
    new Date(date).toISOString().slice(0, 10) !== date
  )
    invalid('请输入有效的组会日期。');
  const individual = b.mode === 'personal';
  if (!individual && b.mode !== 'batch') invalid('请选择导入方式。');
  const people = individual
    ? [(await personFor(deps.db, actor, field(b.person, '学生', 150), true))]
    : (await peopleFor(deps.db, actor));
  if (!individual && actor.role === 'member' && !people.some((p) => p.access === 'recorder')) denied();
  const blocks = individual
    ? [text]
    : text
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean);
  if (!blocks.length || blocks.length > 60 || blocks.some((t) => t.length > 4000))
    invalid('每批最多 60 条，每条最多 4000 字。');
  const rows: GrowthMatch[] = blocks.map((raw) => {
    if (individual) return { raw, quote: raw, name: people[0]!.name, candidates: [people[0]!.id] };
    const match = /^(.*?)(?:\s*[—–]{1,2}\s*|\s+-\s*|\s*[｜|]\s*|\s+)([^\s—–｜|]{1,50})$/u.exec(raw);
    if (!match || !match[1]!.trim()) return { raw, quote: raw, name: '', candidates: [] };
    const name = match[2]!.trim();
    return {
      raw,
      quote: match[1]!.trim(),
      name,
      candidates: people.filter((p) => p.name === name).map((p) => p.id),
    };
  });
  return {
    date,
    entrySide,
    people,
    rows,
    target: (await modelTarget(deps)),
    inputDigest: digest([actor.id, date, b.mode, individual ? b.person : null, text, ...(entrySide ? [entrySide] : [])]),
  };
}
export async function previewImport(d: KnowledgeDeps, u: AuthUser, b: Body): Promise<GrowthPreview> {
  const x = (await importData(d, u, b));
  return { rows: x.rows, digest: digest([x.inputDigest, x.rows]), target: x.target };
}
function sourceOf(p: GrowthPerson, side: GrowthEntrySide | null): GrowthSource {
  if (side) return side === 'mentor' ? '管理员代录导师意见' : '管理员代录学生转述';
  return p.access === 'mentor' ? '导师亲录' : p.access === 'self' ? '学生转述' : '他人代记';
}
export async function confirmImport(
  d: KnowledgeDeps,
  u: AuthUser,
  b: Body,
  authorize: (p: string, v: number) => void | Promise<void>,
) {
  return (await withWriteTransaction(d.db, async () => {
    const x = (await importData(d, u, b)),
      choices = b.choices;
    if (!Array.isArray(choices) || choices.length !== x.rows.length || !choices.some(Boolean))
      invalid('请选择归档学生，未匹配的行须明确排除。');
    if (b.digest !== digest([x.inputDigest, x.rows])) conflict('姓名或权限已变化，请重新预览。');
    const selected = x.rows.map((r, i) => {
      if (choices[i] === null) return null;
      if (typeof choices[i] !== 'string' || !r.candidates.includes(choices[i])) invalid('学生与预览不匹配。');
      return x.people.find((p) => p.id === choices[i])!;
    });
    const key = digest([x.inputDigest, choices]);
    const previous = (await d.db
      .prepare('SELECT result FROM growth_batches WHERE actor=? AND digest=?')
      .get(u.id, key));
    if (previous)
      return { versions: JSON.parse(String(previous.result)) as Record<string, number>, replayed: true };
    const send =
      b.consent === true &&
      x.target.available &&
      b.model === x.target.model &&
      b.destination === x.target.destination &&
      b.endpointKey === x.target.endpointKey;
    const affected = new Map<string, string[]>(),
      now = new Date().toISOString();
    for (const [i, p] of selected.entries()) {
      if (!p) continue;
      const row = x.rows[i]!,
        entry = randomUUID();
      (await d.db.prepare('INSERT INTO growth_entries VALUES(?,?,?)').run(entry, p.id, x.date));
      (await d.db
        .prepare('INSERT INTO growth_versions VALUES(?,1,?,?,?,?,?,0)')
        .run(entry, row.raw, row.quote, sourceOf(p, x.entrySide), u.id, now));
      const ids = affected.get(p.id) ?? [];
      ids.push(entry);
      affected.set(p.id, ids);
    }
    const versions: Record<string, number> = {};
    for (const [id, ids] of affected) {
      const v = (await bump(d.db, id, ids));
      versions[id] = v;
      if (send && selected.some((p) => p?.id === id && p.access !== 'recorder'))
        await authorize(id, v);
    }
    (await d.db.prepare('INSERT INTO growth_batches VALUES(?,?,?)').run(u.id, key, JSON.stringify(versions)));
    return { versions, replayed: false };
  }));
}
export async function changeEntry(db: Db, u: AuthUser, id: string, entry: string, b: Body) {
  return (await withWriteTransaction(db, async () => {
    const p = (await personFor(db, u, id));
    if (!canManageGrowthArchive(p)) denied();
    const v = (await db
      .prepare(
        'SELECT v.* FROM growth_versions v JOIN growth_entries e ON e.id=v.entry_id WHERE e.person_id=? AND e.id=? ORDER BY revision DESC LIMIT 1',
      )
      .get(id, entry));
    if (!v) absent();
    if (v.revision !== b.revision || v.withdrawn) conflict('意见已修订或撤回，请刷新。');
    if (!['withdraw', 'revise', 'confirm'].includes(String(b.action))) invalid('未知意见操作。');
    const quote = b.action === 'revise' ? field(b.quote, '修订意见', 4000) : String(v.quote);
    const source = b.action === 'withdraw' ? v.source : p.access === 'admin' ? '管理员复核' : '导师确认';
    (await db.prepare('INSERT INTO growth_versions VALUES(?,?,?,?,?,?,?,?)').run(
      entry,
      Number(v.revision) + 1,
      String(v.raw),
      quote,
      String(source),
      u.id,
      new Date().toISOString(),
      Number(b.action === 'withdraw'),
    ));
    return { version: (await bump(db, id, [entry])) };
  }));
}
export interface Upload {
  name: string;
  bytes: Uint8Array;
}
export async function smallFile(file: ReturnType<FormData['get']>): Promise<Upload | null> {
  if (!file) return null;
  if (typeof file === 'string' || !file.name || !file.size || file.size > 4 * 1024 * 1024)
    invalid('请选择 4 MB 以内的非空证明文件。');
  return {
    name: field(file.name.split(/[\\/]/).at(-1), '文件名', 180),
    bytes: new Uint8Array(await file.arrayBuffer()),
  };
}
export async function saveFile(db: Db, person: string, response: string | null, file: Upload) {
  const id = randomUUID();
  (await db.prepare('INSERT INTO growth_files VALUES(?,?,?,?,?,0)').run(id, person, response, file.name, file.bytes));
  return id;
}
export async function respond(db: Db, u: AuthUser, id: string, entry: string, text: unknown, file: Upload | null) {
  return (await withWriteTransaction(db, async () => {
    if (!canActForGrowthStudent((await personFor(db, u, id)))) denied();
    if (!(await citations(db, id, [entry])).length) absent();
    const note = typeof text === 'string' ? text.trim() : '';
    if ((!note && !file) || note.length > 4000) invalid('请填写进展或选择材料。');
    const key = randomUUID();
    (await db.prepare('INSERT INTO growth_responses VALUES(?,?,?,?,?)').run(
      key,
      entry,
      u.id,
      new Date().toISOString(),
      note,
    ));
    if (file) (await saveFile(db, id, key, file));
    return { id: key, version: (await bump(db, id, [entry], note ? key : undefined)) };
  }));
}
export async function withdrawResponse(db: Db, u: AuthUser, id: string, entry: string, key: string) {
  return (await withWriteTransaction(db, async () => {
    const p = (await personFor(db, u, id));
    if (!canActForGrowthStudent(p)) denied();
    const row = (await db.prepare('SELECT r.actor FROM growth_responses r JOIN growth_entries e ON e.id=r.entry_id WHERE r.id=? AND e.id=? AND e.person_id=?').get(key, entry, id));
    if (!row) absent();
    if (p.access !== 'self' && row.actor !== u.id) denied();
    const result = (await db.prepare("INSERT INTO growth_response_withdrawals VALUES(?,?,?) ON CONFLICT DO NOTHING").run(key, u.id, new Date().toISOString()));
    if (result.changes) {
      (await db.prepare('UPDATE growth_files SET withdrawn=1 WHERE response_id=?').run(key));
      (await bump(db, id, [entry]));
    }
  }));
}
export async function resolveFile(db: Db, u: AuthUser, id: string, file: string, withdraw = false) {
  const p = (await personFor(db, u, id));
  const f = (await db
    .prepare(
      `SELECT f.* FROM growth_files f WHERE f.person_id=? AND f.id=? AND f.withdrawn=0 AND
    (f.response_id IS NULL OR EXISTS(SELECT 1 FROM growth_responses r JOIN growth_versions v ON v.entry_id=r.entry_id WHERE r.id=f.response_id AND v.revision=(SELECT max(revision) FROM growth_versions WHERE entry_id=r.entry_id) AND v.withdrawn=0))`,
    )
    .get(id, file));
  if (!f) absent();
  if (withdraw) {
    if (!canActForGrowthStudent(p) && !canManageGrowthArchive(p)) denied();
    (await db.prepare('UPDATE growth_files SET withdrawn=1 WHERE id=?').run(file));
  }
  return f;
}
