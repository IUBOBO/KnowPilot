import { cursorColumn } from '../db/dialect.ts';
import { randomUUID } from 'node:crypto';
import {
  canManageGrowthArchive,
  hasPermission,
  SUBMISSION_STATUS_LABELS,
  type SubmissionStatus,
  type AuthUser,
  type GrowthConditions,
  type GrowthEntry,
  type GrowthPerson,
  type GrowthProgram,
  type GrowthWork,
  type ProgramRule,
  type ThesisDirection,
} from '@knowpilot/shared';
import { type Db, withWriteTransaction } from '../db/index.ts';
import { scopePredicate, submissionScope } from '../auth/scope.ts';
import { absent, conflict, denied, field, invalid, personFor } from './access.ts';
import { fileUrl, readEntries, saveFile, type Upload } from './records.ts';

export async function worksFor(db: Db, u: AuthUser, id: string, search?: string): Promise<GrowthWork[]> {
  const scope = scopePredicate('s.user_id', submissionScope(u));
  // A contributor can differ from the ledger submitter/applicant. A manually
  // linked co-author needs a stable person ID and an accessible proof of credit.
  const linked = (
    kind: string,
    alias: string,
  ) => `EXISTS(SELECT 1 FROM growth_work_proofs a JOIN growth_files f ON f.id=a.file_id
    WHERE a.person_id=? AND a.kind='${kind}' AND a.work_id=${alias}.id AND f.withdrawn=0)`;
  const paper =
    search === undefined
      ? `(s.submitter_person_id=p.id OR (s.submitter_person_id IS NULL AND s.submitter_user_id=p.user_id) OR ${linked('论文', 's')})`
      : 'instr(s.title,?)>0';
  const patent =
    search === undefined ? `(k.applicant_person_id=? OR ${linked('专利', 'k')})` : 'instr(k.name,?)>0';
  const rows = (await db
    .prepare(
      `SELECT s.id,'论文' AS kind,s.title,s.status,NULL AS patent_no,NULL AS substantive_exam_on
    FROM submissions s JOIN people p ON p.id=?
    WHERE s.deleted_at IS NULL AND ${paper} AND ${scope.sql}
    UNION ALL SELECT k.id,'专利',k.name, CASE WHEN k.granted_on IS NOT NULL THEN '已授权' WHEN k.substantive_exam_on IS NOT NULL THEN '实审中'
      WHEN k.published_on IS NOT NULL THEN '已公开' WHEN k.first_submitted_on IS NOT NULL THEN '已提交' ELSE '待核实' END,
      k.patent_no, k.substantive_exam_on
    FROM patents k WHERE ${patent} AND k.deleted_at IS NULL AND (? OR k.owner_user_id IS NOT DISTINCT FROM ?) ORDER BY title,id ${search === undefined ? '' : 'LIMIT 50'}`,
    )
    .all(
      id,
      search ?? id,
      ...scope.params,
      ...(search === undefined ? [id, id] : [search]),
      Number(hasPermission(u.role, 'patent.read.all')),
      u.id,
    ));
  return (await Promise.all(rows.map(async (r) => {
    const kind = r.kind as GrowthWork['kind'],
      key = String(r.id);
    const proof = (await db
      .prepare(
        `SELECT a.rank,f.id,f.name FROM growth_work_proofs a LEFT JOIN growth_files f ON f.id=a.file_id AND f.withdrawn=0
      WHERE a.person_id=? AND a.kind=? AND a.work_id=?`,
      )
      .get(id, kind, key));
    return {
      id: key,
      kind,
      title: String(r.title),
      status:
        r.status === 'accepted_pending'
          ? '已录用'
          : (SUBMISSION_STATUS_LABELS[r.status as SubmissionStatus] ?? String(r.status)),
      href: (kind === '论文' ? '/submissions' : '/patents') + '?focus=' + encodeURIComponent(key),
      ...(kind === '专利' ? {patent: {
        patentNo: r.patent_no === null ? null : String(r.patent_no),
        substantiveExamOn: r.substantive_exam_on === null ? null : String(r.substantive_exam_on),
      }} : {}),
      rank: proof?.rank == null ? null : Number(proof.rank),
      proof: proof?.id
        ? { id: String(proof.id), name: String(proof.name), href: fileUrl(id, String(proof.id)) }
        : null,
    };
  })));
}
const stages = { 录用: ['已录用', '已发表'], 发表: ['已发表'], 实审: ['实审中', '已授权'], 授权: ['已授权'] };
export function evaluate(rule: ProgramRule, all: GrowthWork[]) {
  const works = all.filter(
    (w) => w.kind === (rule.stage === '录用' || rule.stage === '发表' ? '论文' : '专利'),
  );
  let count = 0,
    unknown = 0;
  for (const w of works) {
    if (!stages[rule.stage].includes(w.status)) {
      if (w.status === '待核实') unknown++;
      continue;
    }
    if (rule.maxRank !== null && w.rank !== null && w.rank > rule.maxRank) continue;
    if ((rule.maxRank !== null && w.rank === null) || (rule.proof && !w.proof)) {
      unknown++;
      continue;
    }
    count++;
  }
  const state =
    count >= rule.count ? '已满足' : !works.length || count + unknown >= rule.count ? '材料不足' : '未满足';
  return { rule, state, count, works } as const;
}
async function programs(db: Db): Promise<GrowthProgram[]> {
  return (await db
    .prepare(`SELECT * FROM growth_programs ORDER BY ${cursorColumn(db)} DESC`)
    .all())
    .map((r) => ({
      id: String(r.id),
      institution: String(r.institution),
      degree: String(r.degree),
      cohort: String(r.cohort),
      edition: String(r.edition),
      reference: String(r.reference),
      rules: JSON.parse(String(r.rules)) as ProgramRule[],
    }));
}
export async function setProgram(db: Db, u: AuthUser, id: string, b: Record<string, unknown>) {
  return (await withWriteTransaction(db, async () => {
    if (!canManageGrowthArchive((await personFor(db, u, id)))) denied();
    let key = b.id;
    if (key === undefined) {
      const fields = ['institution', 'degree', 'cohort', 'edition', 'reference'].map((k) =>
        field(b[k], k === 'reference' ? '正式方案出处' : '适用方案', k === 'reference' ? 600 : 100),
      );
      if (!Array.isArray(b.rules) || !b.rules.length || b.rules.length > 20)
        invalid('请填写 1 至 20 项正式条件。');
      const rules: ProgramRule[] = b.rules.map((r) => {
        if (
          !r ||
          !Object.hasOwn(stages, r.stage) ||
          !Number.isSafeInteger(r.count) ||
          r.count < 1 ||
          r.count > 100 ||
          !(r.maxRank === null || (Number.isInteger(r.maxRank) && r.maxRank > 0 && r.maxRank <= 100)) ||
          typeof r.proof !== 'boolean'
        )
          invalid('条件中的数量、顺位或阶段无效。');
        return { stage: r.stage, count: r.count, maxRank: r.maxRank, proof: r.proof };
      });
      if (
        (await db
          .prepare(
            'SELECT id FROM growth_programs WHERE institution=? AND degree=? AND cohort=? AND edition=?',
          )
          .get(...fields.slice(0, 4)))
      )
        conflict('该培养方案版本已经存在，可直接选用或登记新版本。');
      key = randomUUID();
      (await db.prepare('INSERT INTO growth_programs VALUES(?,?,?,?,?,?,?)').run(
        String(key),
        ...fields,
        JSON.stringify(rules),
      ));
    } else if (
      key !== null &&
      (typeof key !== 'string' || !(await db.prepare('SELECT 1 FROM growth_programs WHERE id=?').get(key)))
    )
      invalid('方案版本不存在。');
    (await db.prepare(
      'INSERT INTO growth_archives(person_id,program_id) VALUES(?,?) ON CONFLICT(person_id) DO UPDATE SET program_id=excluded.program_id',
    ).run(id, key === null ? null : String(key)));
  }));
}
export async function setProof(
  db: Db,
  u: AuthUser,
  id: string,
  kind: string,
  work: string,
  rank: string,
  file: Upload | null,
  linkTitle?: string,
) {
  return (await withWriteTransaction(db, async () => {
    const p = (await personFor(db, u, id));
    if (!canManageGrowthArchive(p) && p.access !== 'self') denied();
    if (!(await worksFor(db, u, id)).some((w) => w.id === work && w.kind === kind)) {
      if (
        !linkTitle ||
        !rank ||
        !file ||
        !(await worksFor(db, u, id, linkTitle)).some((w) => w.id === work && w.kind === kind)
      )
        absent();
    }
    if (rank !== '' && (!/^\d{1,2}$/.test(rank) || Number(rank) < 1)) invalid('请填写 1 至 99 的实际顺位。');
    const previous = (await db
      .prepare('SELECT file_id FROM growth_work_proofs WHERE person_id=? AND kind=? AND work_id=?')
      .get(id, kind, work));
    const fileId = file ? (await saveFile(db, id, null, file)) : (previous?.file_id ?? null);
    if (file && previous?.file_id)
      (await db.prepare('UPDATE growth_files SET withdrawn=1 WHERE id=?').run(previous.file_id));
    (await db.prepare(
      `INSERT INTO growth_work_proofs VALUES(?,?,?,?,?) ON CONFLICT(person_id,kind,work_id)
      DO UPDATE SET rank=excluded.rank,file_id=excluded.file_id`,
    ).run(id, kind, work, rank === '' ? null : Number(rank), fileId));
  }));
}
async function synthesize(db: Db, p: GrowthPerson, works: GrowthWork[], entries: GrowthEntry[]): Promise<ThesisDirection> {
  const thesis = (await db
    .prepare(
      'SELECT * FROM theses WHERE person_id=? AND deleted_at IS NULL ORDER BY updated_at DESC,id LIMIT 1',
    )
    .get(p.id));
  const latest = entries.find((e) => !e.versions[0]!.withdrawn);
  const source = latest?.versions[0],
    response = latest?.responses.at(-1);
  const direction = thesis?.direction ?? p.direction;
  const title = String(
    thesis?.title ??
      direction ??
      (works[0] ? '围绕《' + works[0].title + '》提炼研究问题' : '待补充研究方向'),
  );
  const sources = works.map((w) => ({ title: w.title, href: w.href }));
  if (thesis)
    sources.unshift({
      title: String(thesis.title ?? thesis.direction ?? '大论文登记'),
      href: '/theses?focus=' + encodeURIComponent(String(thesis.id)),
    });
  if (latest)
    sources.push({
      title: latest.date + ' 组会意见',
      href:
        '/research-history?person=' +
        encodeURIComponent(p.id) +
        '&entry=' +
        encodeURIComponent(latest.id) +
        '&rev=' +
        latest.versions[0]!.revision,
    });
  if (response) for (const f of response.files) sources.push({ title: f.name, href: f.href });
  return {
    title,
    chapters: [
      direction ? '研究问题与方法 · ' + direction : '研究问题 · 待师生明确',
      ...works.map((w) => w.kind + '成果 · ' + w.title),
      source ? '验证与讨论 · ' + source.quote : '验证与讨论 · 待补组会意见',
    ].join('\n'),
    reusable:
      [
        ...works.map((w) => w.title + '（' + w.status + '）'),
        ...(response ? [response.text, ...response.files.map((f) => f.name)] : []),
      ]
        .filter(Boolean)
        .join('\n') || '暂无已登记成果或实验材料。',
    gaps:
      [
        ...works.filter((w) => !w.proof).map((w) => w.title + ' · 待补成果证明'),
        ...(!response?.files.length ? ['待补支持研究结论的实验材料。'] : []),
        ...(source ? ['对照本次意见核对验证结果：' + source.quote] : []),
      ].join('\n') || '请师生结合原始材料核对。',
    sources,
  };
}
export async function conditions(db: Db, u: AuthUser, p: GrowthPerson, entries: GrowthEntry[]): Promise<GrowthConditions> {
  const works = (await worksFor(db, u, p.id)),
    all = (await programs(db)),
    selected = (await db.prepare('SELECT program_id FROM growth_archives WHERE person_id=?').get(p.id))?.program_id;
  const chosen = all.find((a) => a.id === selected),
    base = (await synthesize(db, p, works, entries));
  const allowed = new Set([
    ...base.sources.map((s) => s.href),
    ...entries
      .filter((e) => !e.versions[0]!.withdrawn)
      .flatMap((e) => [
        ...e.versions.map(
          (v) =>
            '/research-history?person=' +
            encodeURIComponent(p.id) +
            '&entry=' +
            encodeURIComponent(e.id) +
            '&rev=' +
            v.revision,
        ),
        ...e.responses.flatMap((r) => r.files.map((f) => f.href)),
      ]),
  ]);
  const edits = (await db
    .prepare(
      'SELECT d.revision,d.content,d.at,u.display_name AS author FROM growth_directions d JOIN users u ON u.id=d.actor WHERE person_id=? ORDER BY revision DESC',
    )
    .all(p.id))
    .flatMap((r) => {
      const c = JSON.parse(String(r.content)) as ThesisDirection;
      return c.sources.every((s) => allowed.has(s.href))
        ? [{ ...c, revision: Number(r.revision), author: String(r.author), at: String(r.at) }]
        : [];
    });
  return {
    programs: all,
    selected: chosen?.id ?? null,
    works,
    results: (chosen?.rules ?? []).map((r) => evaluate(r, works)),
    direction: edits[0] ?? base,
    edits,
  };
}
export async function saveDirection(db: Db, u: AuthUser, id: string, b: Record<string, unknown>) {
  return (await withWriteTransaction(db, async () => {
    const p = (await personFor(db, u, id)),
      c = (await conditions(db, u, p, (await readEntries(db, id))));
    const revision = Number(
      (await db.prepare('SELECT max(revision) AS n FROM growth_directions WHERE person_id=?').get(id))?.n ?? 0,
    );
    if ((c.edits[0]?.revision ?? 0) !== b.revision) conflict('大论文建议已更新，请重新读取。');
    const base = (await synthesize(db, p, c.works, (await readEntries(db, id))));
    const content: ThesisDirection = {
      title: field(b.title, '论文方向', 250),
      chapters: field(b.chapters, '章节', 4000),
      reusable: field(b.reusable, '可复用成果', 3000),
      gaps: field(b.gaps, '待补证据', 3000),
      sources: base.sources,
    };
    (await db.prepare('INSERT INTO growth_directions VALUES(?,?,?,?,?)').run(
      id,
      revision + 1,
      JSON.stringify(content),
      u.id,
      new Date().toISOString(),
    ));
  }));
}
