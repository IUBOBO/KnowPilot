import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { AppError, type AuthUser, type GrowthRecordView } from '@knowpilot/shared';
import type { KnowledgeDeps } from '../knowledge/generate.ts';
import { withWriteTransaction } from '../db/index.ts';
import { listTaskSubjects } from '../meetings/tasks/service.ts';
import { researchHistory } from '../meetings/history/service.ts';
import { absent, invalid, peopleFor, personFor, recorderOptions, setRecorder } from './access.ts';
import {
  changeEntry,
  confirmImport,
  currentVersion,
  previewImport,
  readEntries,
  resolveFile,
  respond,
  withdrawResponse,
  smallFile,
} from './records.ts';
import { conditions, saveDirection, setProgram, setProof, worksFor } from './conditions.ts';
import { adviceView, authorize, mark } from './advice.ts';

type Env = { Variables: { user: AuthUser | null; requestId: string } };
const root = '/api/v1/growth',
  people = root + '/people',
  p = people + '/:person',
  rec = p + '/entries/:entry',
  file = p + '/files/:file';
const get = [people, p, p + '/recorders', p + '/advice', p + '/works', file];
const post = [
  root + '/preview',
  root + '/import',
  rec,
  rec + '/responses',
  rec + '/responses/:response/withdraw',
  file + '/withdraw',
  p + '/program',
  p + '/proof',
  p + '/direction',
  p + '/recorders',
  p + '/advice/:version/generate',
  p + '/advice/:version/decision',
];
export const growthPermissions = [
  ...get.map((path) => ({ method: 'GET' as const, path, rule: 'meeting.access' as const })),
  ...post.map((path) => ({ method: 'POST' as const, path, rule: 'meeting.access' as const })),
];
export function registerGrowthRoutes(
  app: Hono<Env>,
  d: KnowledgeDeps,
  body: (c: Context<Env>) => Promise<Record<string, unknown>>,
) {
  const { db } = d;
  const user = (c: Context<Env>) => c.get('user')!;
  const person = (c: Context<Env>) => c.req.param('person')!;
  const version = (c: Context<Env>) => Number(c.req.param('version'));
  const limit = bodyLimit({
    maxSize: 4 * 1024 * 1024 + 16000,
    onError: () => {
      throw new AppError('invalid_argument', '材料超过 4 MB。');
    },
  });
  app.use(root + '/*', async (c, next) => {
    c.header('Cache-Control', 'private, no-store');
    await next();
  });
  app.get(people, async (c) => c.json((await peopleFor(db, user(c)))));
  app.post(root + '/preview', async (c) => c.json((await previewImport(d, user(c), await body(c)))));
  app.post(root + '/import', async (c) => {
    const u = user(c);
    return c.json((await confirmImport(d, u, await body(c), async (id, v) => (await authorize(d, u, id, v)))));
  });
  app.get(p, async (c) => {
    const u = user(c),
      subject = (await personFor(db, u, person(c))),
      entries = (await readEntries(db, subject.id, { user: u, access: subject.access }));
    const owner = (await db.prepare('SELECT user_id FROM people WHERE id=?').get(subject.id))?.user_id;
    // Admin access is confined to the archive projection. Older workspaces retain
    // their own access rules, so their action URLs aren't offered through this view.
    const adminArchive = subject.access === 'admin';
    const historyViewer = adminArchive && typeof owner === 'string' ? owner : u.id;
    const legacy = owner ? (await listTaskSubjects(db, historyViewer)).filter((s) => s.owner === owner) : [];
    const past = (await Promise.all(legacy
      .map(async (s) => {
        const h = (await researchHistory(db, s.groupId, s.owner, historyViewer));
        const events = new Map(h.sources.map((e) => [e.id, e]));
        return h.timeline.flatMap((key) => {
          const e = events.get(key);
          if (!e || !['feedback', 'record', 'progress'].includes(e.kind)) return [];
          return [adminArchive ? { ...e, href: null } : e];
        });
      }))).flat()
      .sort((a, b) => b.at.localeCompare(a.at));
    return c.json({
      person: subject,
      version: (await currentVersion(db, subject.id)),
      entries,
      conditions: (await conditions(db, u, subject, entries)),
      legacy,
      past,
    } satisfies GrowthRecordView);
  });
  app.get(p + '/recorders', async (c) => c.json((await recorderOptions(db, user(c), person(c)))));
  app.post(p + '/recorders', async (c) => {
    (await setRecorder(db, user(c), person(c), await body(c)));
    return c.json({ ok: true });
  });
  app.post(rec, async (c) =>
    c.json((await changeEntry(db, user(c), person(c), c.req.param('entry')!, await body(c)))),
  );
  app.post(rec + '/responses', limit, async (c) => {
    const data = await c.req.formData();
    return c.json(
      (await respond(
        db,
        user(c),
        person(c),
        c.req.param('entry')!,
        data.get('text'),
        await smallFile(data.get('file')),
      )),
    );
  });
  app.post(rec + '/responses/:response/withdraw', async (c) => {
    (await withdrawResponse(db, user(c), person(c), c.req.param('entry')!, c.req.param('response')!));
    return c.json({ ok: true });
  });
  async function accessibleFile(c: Context<Env>, withdraw: boolean) {
    const u = user(c),
      id = person(c),
      key = c.req.param('file')!;
    const f = (await resolveFile(db, u, id, key));
    if (f.response_id === null && !(await worksFor(db, u, id)).some((w) => w.proof?.id === key)) absent();
    return withdraw ? (await resolveFile(db, u, id, key, true)) : f;
  }
  app.get(file, async (c) => {
    const f = (await accessibleFile(c, false));
    c.header('Content-Type', 'application/octet-stream');
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('Content-Disposition', "attachment; filename*=UTF-8''" + encodeURIComponent(String(f.name)));
    return c.body(new Uint8Array(f.body as Uint8Array));
  });
  app.post(file + '/withdraw', async (c) => {
    (await withWriteTransaction(db, async () => (await accessibleFile(c, true))));
    return c.json({ ok: true });
  });
  app.get(p + '/works', async (c) => {
    const u = user(c),
      id = person(c);
    (await personFor(db, u, id));
    const term = c.req.query('q')?.trim();
    if (!term || term.length > 300) invalid('请填写成果标题关键词。');
    return c.json((await worksFor(db, u, id, term)));
  });
  app.post(p + '/proof', limit, async (c) => {
    const data = await c.req.formData();
    (await setProof(
      db,
      user(c),
      person(c),
      String(data.get('kind')),
      String(data.get('work')),
      String(data.get('rank') ?? ''),
      await smallFile(data.get('file')),
      String(data.get('linkTitle') ?? ''),
    ));
    return c.json({ ok: true });
  });
  app.post(p + '/program', async (c) => {
    (await setProgram(db, user(c), person(c), await body(c)));
    return c.json({ ok: true });
  });
  app.post(p + '/direction', async (c) => {
    (await saveDirection(db, user(c), person(c), await body(c)));
    return c.json({ ok: true });
  });
  app.get(p + '/advice', async (c) => c.json((await adviceView(d, user(c), person(c)))));
  app.post(p + '/advice/:version/generate', async (c) => {
    const b = await body(c);
    if (b.consent !== true || typeof b.digest !== 'string') invalid('请先核对并授权本次材料。');
    const key = b.digest;
    (await withWriteTransaction(db, async () => (await authorize(d, user(c), person(c), version(c), key))));
    return c.json({ ok: true });
  });
  app.post(p + '/advice/:version/decision', async (c) => {
    (await mark(d, user(c), person(c), version(c), await body(c)));
    return c.json({ ok: true });
  });
}
