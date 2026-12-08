import { readFileSync } from 'node:fs';
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai';
import { createLabModels } from '../../../apps/server/src/agent/models.ts';
import { insertUser } from '../../../apps/server/src/auth/users.ts';
import { loadConfig } from '../../../apps/server/src/config.ts';
import { join } from 'node:path';
import { actorUser } from '../../../apps/server/src/growth/access.ts';
import {
  previewImport,
  confirmImport,
  readEntries,
  respond,
} from '../../../apps/server/src/growth/records.ts';
import { setProgram, setProof } from '../../../apps/server/src/growth/conditions.ts';
import { adviceView, authorize, runNextGrowthJob, mark } from '../../../apps/server/src/growth/advice.ts';

export const quote = '补充分季节验证，并解释冬季误差。';
export const dataFile = (name) => readFileSync(new URL(encodeURIComponent(name), import.meta.url));
export function fixtureDeps(db, root, onCall) {
  const config = {
    ...loadConfig(),
    repoRoot: root,
    dbPath: join(root, 'growth.sqlite'),
    uploadDir: join(root, 'uploads'),
    dataRoot: join(root, 'datasets'),
    hfHome: join(root, 'hf'),
    embedModelDir: join(root, 'no-model'),
    deepseekApiKey: 'synthetic-local-only',
    modelBaseUrl: 'http://127.0.0.1:1',
    modelReasoner: '本地演示模型',
    codeRoots: [],
    rerankEnabled: false,
    ocrEnabled: false,
    cookieSecure: false,
  };
  // The test transport has no network implementation. Only the growth tool is available.
  const models = createLabModels();
  models.completeSimple = async () => {
    throw Error('演示环境仅提供科研成长样例。');
  };
  models.streamSimple = (model, ctx) => {
    if (!ctx.messages.some((m) => m.toolsAdded?.some((t) => t.name === 'propose_growth_steps')))
      throw Error('当前功能未配置演示模型。');
    const message = ctx.messages.findLast((m) => m.role === 'user');
    const payload =
      typeof message?.content === 'string'
        ? message.content
        : message?.content.find((c) => c.type === 'text')?.text;
    const sources = JSON.parse(payload);
    const items = sources
      .flatMap((s) =>
        s.text === quote
          ? [
              {
                title: '汇总四季误差指标',
                steps: ['按季节拆分验证集', '沿用相同指标计算误差', '汇总四季结果并标注样本量'],
                output: '分季节误差表',
                supplement: '检查冬季样本量是否充足，以判断误差估计的稳定性。',
                sourceId: s.id,
                excerpt: '补充分季节验证',
              },
              {
                title: '对照冬季异常样本',
                steps: ['定位误差较大的冬季样本', '回到原始记录核对采样条件', '记录可复核的误差来源'],
                output: '冬季误差分析段落',
                supplement: '',
                sourceId: s.id,
                excerpt: '解释冬季误差',
              },
            ]
          : [
              {
                title: '落实本次意见',
                steps: [s.text, '整理用于复核的材料，并记录未解决的问题。'],
                output: '本次组会要求的落实记录',
                supplement: '',
                sourceId: s.id,
                excerpt: s.text.slice(0, 100),
              },
            ],
      )
      .slice(0, 6);
    onCall?.(items, sources);
    const stream = createAssistantMessageEventStream();
    const msg = {
      role: 'assistant',
      api: model.api,
      provider: model.provider,
      model: model.id,
      timestamp: Date.now(),
      stopReason: 'toolUse',
      content: [
        { type: 'toolCall', name: 'propose_growth_steps', id: 'growth-fixture', arguments: { items } },
      ],
      usage: {
        input: 20,
        output: 10,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: 30,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
      },
    };
    queueMicrotask(() => stream.push({ type: 'done', reason: 'toolUse', message: msg }));
    return stream;
  };
  return { db, config, models };
}
export async function seedGrowth(d, password) {
  const { db } = d,
    now = new Date(),
    stamp = now.toISOString(),
    ids = {};
  for (const [username, role, name, lab] of [
    ['mentor', 'mentor', '周老师', null],
    ['lin', 'member', '林澄', null],
    ['chen24', 'member', '陈宁', null],
    ['chen25', 'member', '陈宁', null],
    ['recorder', 'member', '许记录', null],
    ['external', 'mentor', '其他组导师', '第二实验室'],
    ['admin', 'admin', '验收管理员', null],
  ]) {
    ids[username] = await insertUser(db, username, { password, role, displayName: name, groupId: lab }, now);
  }
  for (const [key, name, no] of [
    ['lin', '林澄', '2024017'],
    ['chen24', '陈宁', '2024018'],
    ['chen25', '陈宁', '2025032'],
  ]) {
    db.prepare(
      'INSERT INTO people(id,name,student_no,user_id,created_at,updated_at) VALUES(?,?,?,?,?,?)',
    ).run(key, name, no, ids[key], stamp, stamp);
  }
  db.prepare("INSERT INTO growth_recorders VALUES('lin',?)").run(ids.recorder);
  db.prepare(
    "INSERT INTO submissions(id,user_id,title,status,submitter_person_id,created_at,updated_at) VALUES('demo-paper',?,'多季节遥感反演的误差表征','accepted_pending','lin',?,?)",
  ).run(ids.lin, stamp, stamp);
  db.prepare(
    "INSERT INTO patents(id,name,applicant_person_id,owner_user_id,substantive_exam_on,created_at,updated_at) VALUES('demo-patent','遥感反演样本分层标定方法','lin',?,'2026-10-06',?,?)",
  ).run(ids.lin, stamp, stamp);
  db.prepare(
    "INSERT INTO theses(id,person_id,author_name,direction,title,created_at,updated_at) VALUES('demo-thesis','lin','林澄','遥感反演','多季节遥感反演与误差分析',?,?)",
  ).run(stamp, stamp);
  const teacher = await actorUser(db, ids.mentor),
    student = await actorUser(db, ids.lin);
  await setProgram(db, teacher, 'lin', {
    institution: '示例培养方案',
    degree: '硕士',
    cohort: '2024',
    edition: '演示版 V1',
    reference: '合成验收样例第 3 条，仅限演示',
    rules: [
      { stage: '发表', count: 1, maxRank: 1, proof: true },
      { stage: '授权', count: 1, maxRank: null, proof: false },
    ],
  });
  await setProof(db, teacher, 'lin', '论文', 'demo-paper', '1', {
    name: '合成录用说明.txt',
    bytes: Buffer.from('仅供演示：稿件已录用，尚未发表。'),
  });
  for (const [day, opinion, reply] of [
    ['2026-11-12', '确定分季节验证方案。', '已确定验证方案'],
    ['2026-11-26', quote, '已完成分季节统计'],
  ]) {
    const b = { mode: 'personal', person: 'lin', date: day, text: opinion },
      p = await previewImport(d, teacher, b);
    await confirmImport(d, teacher, { ...b, choices: ['lin'], digest: p.digest }, () => {});
    const e = (await readEntries(db, 'lin'))[0];
    const file = day.endsWith('26')
      ? { name: '分季节误差表.csv', bytes: dataFile('分季节误差表.csv') }
      : null;
    const r = await respond(db, student, 'lin', e.id, reply, file);
    await authorize(d, student, 'lin', r.version, (await adviceView(d, student, 'lin')).digest);
    await runNextGrowthJob(d);
    if ((await adviceView(d, student, 'lin')).versions[0]?.state !== 'ready')
      throw Error('合成建议未通过真实 Agent 校验。');
    await mark(d, student, 'lin', r.version, { shared: true });
  }
  return ids;
}
