import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { backup, DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { openDb } from '../apps/server/src/db/index.ts';
import { MIGRATIONS } from '../apps/server/src/db/migrations.ts';
import { createApp } from '../apps/server/src/app.ts';
import { createSession, SESSION_COOKIE } from '../apps/server/src/auth/session.ts';
import { runNextGrowthJob } from '../apps/server/src/growth/advice.ts';
import { fixtureDeps, seedGrowth, quote } from './fixtures/growth/fixture.mjs';

test('v55 升级至当前版本，备份可恢复，旧资料保留', async () => {
  const root = mkdtempSync(join(tmpdir(), 'kp-growth-upgrade-')),
    file = join(root, 'old.sqlite'),
    prior = new DatabaseSync(file);
  prior.exec(
    'CREATE TABLE schema_migrations(version INTEGER PRIMARY KEY,name TEXT NOT NULL,checksum TEXT NOT NULL,applied_at TEXT NOT NULL)',
  );
  for (const m of MIGRATIONS.filter((m) => m.version <= 55)) {
    prior.exec(m.sql);
    prior
      .prepare('INSERT INTO schema_migrations VALUES(?,?,?,?)')
      .run(
        m.version,
        m.name,
        createHash('sha256').update(m.sql.replace(/\s+/g, ' ').trim()).digest('hex'),
        'fixture',
      );
  }
  prior
    .prepare(
      "INSERT INTO documents(id,material,title,content_hash,created_at) VALUES('retained','paper','原有测试论文','test','2026')",
    )
    .run();
  const copy = join(root, 'restore.sqlite');
  await backup(prior, copy);
  prior.close();
  for (const path of [file, copy]) {
    const { db, migration } = openDb(path);
    assert.equal(migration.fromVersion, 55);
    assert.equal(migration.toVersion, MIGRATIONS.at(-1).version);
    assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
    assert.equal(db.prepare('SELECT title FROM documents').get().title, '原有测试论文');
    db.close();
  }
});
test('科研成长 Hono、SQLite 与 Pi Agent', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'kp-growth-api-')),
    { db, migration } = openDb(join(root, 'test.sqlite'));
  t.after(() => db.close());
  let transform = () => {};
  const d = fixtureDeps(db, root, (items, sources) => transform(items, sources)),
    ids = await seedGrowth(d, 'Synthetic-Test-Only-2026');
  const app = await createApp({ ...d, schemaVersion: migration.toVersion, startedAt: Date.now() });
  const tokens = {};
  for (const [key, userId] of Object.entries(ids)) {
    const session = await createSession(db, { userId, now: new Date(), idleDays: 1, maxDays: 1, ip: null, userAgent: null });
    tokens[key] = session.token;
  }
  async function outcomes(user, person) {
    const response = await app.request('/api/v1/people/'+person+'/outcomes', {
      headers: {cookie: SESSION_COOKIE+'='+tokens[user]},
    });
    assert.equal(response.status, 200);
    return (await response.json()).items;
  }
  async function req(user, path, body) {
    const headers = new Headers();
    if (user) headers.set('cookie', SESSION_COOKIE + '=' + tokens[user]);
    if (body !== undefined && !(body instanceof FormData)) headers.set('content-type', 'application/json');
    const res = await app.request('/api/v1/growth' + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers,
      body: body instanceof FormData ? body : JSON.stringify(body),
    });
    return {
      res,
      status: res.status,
      data: res.headers.get('content-type')?.includes('json') ? await res.json() : await res.text(),
    };
  }
  const p = '/people/lin',
    av = async () => (await req('lin', p + '/advice')).data;
  async function imp(user, payload, choices, consent = false) {
    const preview = await req(user, '/preview', payload);
    assert.equal(preview.status, 200);
    return req(user, '/import', {
      ...payload,
      choices,
      digest: preview.data.digest,
      ...preview.data.target,
      consent,
    });
  }
  await t.test('身份、未建小组、代记范围与重名', async () => {
    assert.equal((await req(null, '/people')).status, 401);
    assert.equal((await req('mentor', '/people')).data.length, 3);
    assert.deepEqual(
      (await req('lin', '/people')).data.map((p) => p.id),
      ['lin'],
    );
    assert.equal((await req('external', p)).status, 404);
    assert.equal((await req('admin', p)).data.person.access, 'admin');
    assert.equal((await req('admin', p + '/advice')).status, 200);
    assert.equal((await req('recorder', p)).status, 404);
    assert.equal((await req('recorder', p + '/recorders')).status, 404);
    assert.equal(
      (await req('lin', '/preview', { mode: 'batch', date: '2026-12-01', text: '意见——陈宁' })).status,
      403,
    );
    const form = {
      mode: 'batch',
      date: '2026-12-01',
      text: '补正文献表。——林澄\n对照参数表。——陈宁\n请复核。——无此人',
    };
    const { data: v } = await req('mentor', '/preview', form);
    assert.deepEqual(
      v.rows.map((x) => x.candidates.length),
      [1, 2, 0],
    );
    assert.equal(
      (await req('mentor', '/import', { ...form, digest: v.digest, choices: ['lin', 'lin', null] })).status,
      400,
    );
    const before = (await req('mentor', p)).data.version;
    assert.equal(
      (await req('mentor', '/import', { ...form, digest: 'expired', choices: ['lin', 'chen24', null] }))
        .status,
      409,
    );
    assert.equal((await req('mentor', p)).data.version, before);
    const answers = await Promise.all(
      [0, 1].map(() =>
        req('mentor', '/import', { ...form, digest: v.digest, choices: ['lin', 'chen24', null] }),
      ),
    );
    assert(answers.every((a) => a.status === 200));
    assert.equal(answers.filter((a) => a.data.replayed).length, 1);
    assert.equal((await req('mentor', p)).data.version, before + 1);
    assert.equal((await req('mentor', '/people/chen25')).data.version, 0);
    assert.equal(
      (
        await imp(
          'recorder',
          { mode: 'personal', person: 'lin', date: '2026-12-02', text: '代为记录导师意见。' },
          ['lin'],
        )
      ).status,
      200,
    );
    const entry = (await req('lin', p)).data.entries[0];
    assert.equal(entry.versions[0].source, '他人代记');
    await req('mentor', p + '/recorders', { userId: ids.recorder, enabled: false });
    assert.equal(
      (
        await req('recorder', '/preview', {
          mode: 'personal',
          person: 'lin',
          date: '2026-12-02',
          text: '不可再代记',
        })
      ).status,
      404,
    );
    assert.equal(
      (await req('mentor', p + '/entries/' + entry.id, { action: 'confirm', revision: 1 })).status,
      200,
    );
    assert.equal(
      (await req('mentor', p + '/entries/' + entry.id, { action: 'revise', revision: 1, quote: '过期修改' }))
        .status,
      409,
    );
    assert.equal((await req('lin', p)).data.entries[0].versions[0].source, '导师确认');
  });
  await t.test('管理员跨组代录两侧意见与进展，真实署名、私有建议和普通角色隔离', async () => {
    const stamp = new Date().toISOString();
    const putPerson = db.prepare('INSERT INTO people(id,name,group_id,user_id,created_at,updated_at) VALUES(?,?,?,?,?,?)');
    putPerson.run('unbound', '外组未绑账号学生', '第二实验室', null, stamp, stamp);
    putPerson.run('staff', '导师主档', null, ids.mentor, stamp, stamp);
    db.prepare("INSERT INTO users(id,username,display_name,role,password_hash,status,created_at,updated_at) VALUES('retired-test','disabled-member','毕业学生','member','fixture-disabled','disabled',?,?)")
      .run(stamp, stamp);
    putPerson.run('graduate', '毕业学生', '第二实验室', 'retired-test', stamp, stamp);
    const externalStudent = '/people/unbound';
    assert.equal((await req('admin', externalStudent)).data.person.access, 'admin');
    assert.equal((await req('mentor', externalStudent)).status, 404);
    assert.equal((await req('lin', externalStudent)).status, 404);
    const roster = (await req('admin', '/people')).data;
    assert(roster.some((s) => s.id === 'unbound'));
    assert(roster.some((s) => s.id === 'graduate'));
    assert(!roster.some((s) => s.id === 'staff'));
    assert.equal((await req('external', '/people/graduate')).status, 404);

    const form = { mode: 'personal', person: 'unbound', date: '2026-12-02', text: '记录对照实验的误差。' };
    const teacherSide = { ...form, entrySide: 'mentor' };
    const studentSide = { ...form, entrySide: 'student' };
    const left = (await req('admin', '/preview', teacherSide)).data;
    const right = (await req('admin', '/preview', studentSide)).data;
    assert.notEqual(left.digest, right.digest);
    assert.equal((await req('admin', '/import', { ...studentSide, choices: ['unbound'], digest: left.digest })).status, 409);
    assert([400, 403].includes((await req('external', '/preview', teacherSide)).status));
    assert.equal((await imp('admin', teacherSide, ['unbound'])).status, 200);
    assert.equal((await imp('admin', studentSide, ['unbound'], true)).status, 200);
    const profile = (await req('admin', externalStudent)).data;
    assert.deepEqual(profile.entries.map((e) => e.versions[0].source).sort(),
      ['管理员代录导师意见', '管理员代录学生转述'].sort());
    assert(profile.entries.every((e) => e.versions[0].by === '验收管理员'));
    assert.equal(await runNextGrowthJob(d), true);
    const latest = (await req('admin', externalStudent + '/advice')).data.versions[0];
    assert.equal(latest.state, 'ready');
    const decision = externalStudent + '/advice/' + latest.version + '/decision';
    assert.equal((await req('admin', decision, { shared: false })).status, 200);
    const privateAdvice = (await req('admin', externalStudent + '/advice')).data.versions[0];
    assert.equal(privateAdvice.shared, false);
    assert(privateAdvice.items.length > 0);
    assert.deepEqual((await req('external', externalStudent + '/advice')).data.versions[0].items, []);
    assert.equal((await req('external', decision, { index: 0, adopted: true })).status, 403);
    assert.equal((await req('admin', decision, { index: 0, adopted: true })).status, 200);
    assert.deepEqual((await req('admin', externalStudent + '/advice')).data.versions[0].adopted, [0]);

    const entry = profile.entries.find((e) => e.versions[0].source === '管理员代录学生转述');
    const target = externalStudent + '/entries/' + entry.id;
    const response = new FormData();
    response.set('text', '已复核两份实验记录。');
    response.set('file', new File(['隔离测试证据'], '实验记录.txt'));
    assert.equal((await req('external', target + '/responses', response)).status, 403);
    assert.equal((await req('admin', target + '/responses', response)).status, 200);
    assert.equal((await req('admin', target, { revision: 1, action: 'confirm' })).status, 200);
    const changed = (await req('admin', externalStudent)).data.entries.find((e) => e.id === entry.id);
    assert.equal(changed.versions[0].source, '管理员复核');
    assert.equal(changed.versions[0].by, '验收管理员');
    assert.equal(changed.responses[0].by, '验收管理员');
    const file = externalStudent + '/files/' + changed.responses[0].files[0].id;
    assert.equal((await req('admin', file)).data, '隔离测试证据');
    assert.equal((await req('lin', file)).status, 404);
    const original = { ...form, text: '导师记下的另一组实验数据。' };
    assert.equal((await imp('external', original, ['unbound'])).status, 200);
    const originalEntry = (await req('admin', externalStudent)).data.entries.find(
      (e) => e.versions[0].quote === original.text,
    );
    const reviewed = await req('admin', externalStudent + '/entries/' + originalEntry.id, { revision: 1, action: 'confirm' });
    assert.equal(reviewed.status, 200);
    const reviewedAdvice = (await req('admin', externalStudent + '/advice')).data;
    assert.equal(reviewedAdvice.mayAuthorize, false, '复核他人录入的原文不赋予对外发送权');
    assert.equal((await req('admin', externalStudent + '/advice/' + reviewed.data.version + '/generate',
      { digest: reviewedAdvice.digest, consent: true })).status, 403);
    assert.equal(await runNextGrowthJob(d), false);
  });
  await t.test('成果阶段、顺位、证据、同名及方案切换', async () => {
    const read = async () => (await req('lin', p)).data.conditions,
      first = await read();
    assert.equal(first.works.length, 2);
    const registeredPatent = first.works.find(w => w.kind === '专利');
    assert.equal(registeredPatent.href,'/patents?focus=demo-patent');
    assert.deepEqual(registeredPatent.patent,{patentNo:null,substantiveExamOn:'2026-10-06'});
    assert.equal(first.works.find(w => w.kind === '论文').patent,undefined);
    const samePaper = (await outcomes('mentor','lin')).filter(w=>w.id==='demo-paper');
    assert.equal(samePaper.length,1);
    assert.equal(samePaper[0].role,'投稿人、作者（第 1 位）');
    assert.equal((await outcomes('chen25','lin')).find(w=>w.id==='demo-paper').role,'投稿人');
    assert.deepEqual(
      first.results.map((r) => r.state),
      ['未满足', '未满足'],
    );
    assert.equal((await req('mentor', '/people/chen24')).data.conditions.works.length, 0);
    const version = {
      institution: '测试方案',
      cohort: '2024',
      degree: '硕士',
      edition: '2',
      reference: '合成条款',
      rules: [
        { stage: '录用', count: 1, maxRank: 1, proof: true },
        { stage: '实审', count: 1, maxRank: null, proof: true },
      ],
    };
    assert.equal((await req('lin', p + '/program', version)).status, 403);
    assert.equal((await req('mentor', p + '/program', version)).status, 200);
    assert.deepEqual(
      (await read()).results.map((r) => r.state),
      ['已满足', '材料不足'],
    );
    const f = new FormData();
    f.set('kind', '专利');
    f.set('work', 'demo-patent');
    f.set('rank', '2');
    f.set('file', new File(['合成证明'], '证明.txt'));
    assert.equal((await req('lin', p + '/proof', f)).status, 200);
    const result = await read();
    assert.equal(result.results[1].state, '已满足');
    const proof = result.works.find((w) => w.kind === '专利').proof;
    assert.equal((await req('chen25', p + '/files/' + proof.id)).status, 404);
    assert.equal((await req('lin', p + '/files/' + proof.id)).data, '合成证明');
    assert.equal((await req('lin', p + '/files/' + proof.id + '/withdraw', {})).status, 200);
    assert.equal((await read()).results[1].state, '材料不足');
    assert.equal((await req('mentor', p + '/program', { id: first.selected })).status, 200);
    const direction = (await read()).direction;
    assert.equal(
      (await req('lin', p + '/direction', { ...direction, title: '师生修订的论文主线', revision: 0 })).status,
      200,
    );
    assert.equal((await req('mentor', p + '/direction', { ...direction, revision: 0 })).status, 409);
    assert.equal((await read()).edits.length, 1);
  });
  await t.test('有效授权、真实引文、采纳、共享撤销与原文修订', async () => {
    const form = { mode: 'personal', person: 'lin', date: '2026-12-03', text: quote };
    const result = await imp('mentor', form, ['lin'], true);
    assert.equal(result.status, 200);
    const version = result.data.versions.lin,
      job = p + '/advice/' + version;
    assert.equal((await av()).versions[0].state, 'queued');
    assert.equal(await runNextGrowthJob(d), true);
    const advice = (await av()).versions[0];
    assert.equal(advice.items.length, 2);
    assert(
      advice.items.every((i) =>
        advice.sources.some((s) => s.id === i.sourceId && s.text.includes(i.excerpt)),
      ),
    );
    assert.equal((await req('lin', job + '/decision', { index: 0, adopted: true })).status, 200);
    assert.deepEqual((await av()).versions[0].adopted, [0]);
    await req('lin', job + '/decision', { shared: false });
    assert.equal((await req('mentor', p + '/advice')).data.versions[0].items.length, 0);
    const adminView = (await req('admin', p + '/advice')).data;
    assert.equal(adminView.versions[0].items.length, advice.items.length);
    assert.equal(adminView.mayAuthorize, false, '读取其他人私有材料不授予向外部模型发送材料的权限');
    assert.equal((await req('chen25', p + '/advice')).status, 404);
    const id = advice.sources[0].entry;
    await req('mentor', p + '/entries/' + id, { revision: 1, action: 'revise', quote: '重新核对冬季误差。' });
    assert.equal((await av()).versions.find((x) => x.version === version).items.length, 0);
    const latest = (await req('lin', p)).data.entries.find((e) => e.id === id);
    assert.equal(latest.versions.length, 2);
    assert.equal(latest.versions[0].raw, quote);
    const v = await av();
    assert.equal(
      (
        await req('lin', p + '/advice/' + v.versions[0].version + '/generate', {
          digest: v.digest,
          consent: false,
        })
      ).status,
      400,
    );
    assert.equal(
      (
        await req('lin', p + '/advice/' + v.versions[0].version + '/generate', {
          digest: 'stale',
          consent: true,
        })
      ).status,
      409,
    );
    await req('mentor', p + '/entries/' + id, { revision: 2, action: 'withdraw' });
    assert(
      (await req('lin', p)).data.entries
        .find((e) => e.id === id)
        .versions.every((x) => x.raw === '' && x.quote === ''),
    );
  });
  await t.test('六条、七条与多学生分别生成，任一批失败不发布半份结果', async () => {
    for (const count of [6, 7]) {
      const lines = Array.from({length: count}, (_, i) => '测试阶段' + count + '核对实验记录' + i + '——林澄');
      const mixed = count === 7;
      if (mixed) lines.push('核对本人的材料——陈宁');
      const ids = Array(count).fill('lin');
      if (mixed) ids.push('chen24');
      const r = await imp('mentor', { mode: 'batch', date: '2026-12-08', text: lines.join('\n') }, ids, true);
      assert.equal(r.status, 200);
      const packets = [];
      transform = (items, sources) => {
        packets.push(sources);
        if (mixed && packets.length === 2) items[0].excerpt = '虚构摘录';
      };
      await runNextGrowthJob(d);
      let v = await av();
      assert.equal(v.batches, mixed ? 2 : 1);
      assert.deepEqual(packets.map(a => a.length), mixed ? [6,1] : [6]);
      if (mixed) {
        assert.equal(v.versions[0].state, 'failed');
        assert.deepEqual(v.versions[0].items, []);
        transform = () => {};
        await runNextGrowthJob(d); // 另一位学生仍可生成
        assert.equal((await req('chen24', '/people/chen24/advice')).data.versions[0].items.length, 1);
        assert.equal((await req('lin', p + '/advice/' + v.versions[0].version + '/generate', { consent: true, digest: v.digest })).status, 200);
        await runNextGrowthJob(d);
        v = await av();
      }
      assert.equal(v.versions[0].state, 'ready');
      assert.equal(new Set(v.versions[0].items.map(i => i.sourceId)).size, count);
    }
    transform = () => {};
  });
  await t.test('回应须授权才能作为独立于导师原话的上下文，撤回立即撤销可见性', async () => {
    const entry = (await av()).versions[0].sources[0].entry;
    const base = p + '/entries/' + entry + '/responses';
    const data = new FormData();
    data.set('text', '已完成独立对照实验。');
    data.set('file', new Blob(['附件不发送到模型']), '保密数据.txt');
    const saved = await req('lin', base, data);
    assert.equal(saved.status, 200);
    const preview = await av(), version = preview.versions[0].version;
    assert.equal(preview.sources[0].response.text, '已完成独立对照实验。');
    assert.equal(preview.sources[0].response.source, '学生自述');
    assert.equal((await req('mentor', p + '/advice')).data.mayAuthorize, false);
    assert.equal(await runNextGrowthJob(d), false);
    const sent = [];
    transform = (_, packet) => sent.push(packet);
    await req('lin', p + '/advice/' + version + '/generate', { consent: true, digest: preview.digest });
    await runNextGrowthJob(d);
    assert.equal(sent[0][0].response.text, preview.sources[0].response.text);
    assert.equal(sent[0][0].text, preview.sources[0].text);
    assert(!JSON.stringify(sent).includes('保密数据'));
    assert(!JSON.stringify(sent).includes('附件不发送'));
    const withdraw = base + '/' + saved.data.id + '/withdraw';
    assert.equal((await req('admin', withdraw, {})).status, 403);
    assert.equal((await req('lin', withdraw, {})).status, 200);
    assert.equal((await av()).versions.find(x => x.version === version).state, 'outdated');
    assert.deepEqual((await av()).versions.find(x => x.version === version).items, []);
    assert.equal((await req('lin', p + '/advice/' + version + '/generate', { consent: true, digest: preview.digest })).status, 409);
    transform = () => {};
  });
  await t.test('预算、无法核验的输出、单次重试、过期任务与模型变更', async () => {
    const input = { mode: 'personal', person: 'lin', date: '2026-12-04', text: '对照原始季节误差。' };
    transform = (items) => {
      items[0].excerpt = '原文没有这句';
    };
    const r = await imp('lin', input, ['lin'], true);
    assert.equal(r.status, 200);
    await runNextGrowthJob(d);
    assert.equal((await av()).versions[0].state, 'failed');
    assert.equal((await av()).versions[0].items.length, 0);
    transform = () => {};
    const latest = await av(),
      v = latest.versions[0].version,
      generate = p + '/advice/' + v + '/generate';
    await req('lin', generate, { digest: latest.digest, consent: true });
    await req('lin', generate, { digest: latest.digest, consent: true });
    await runNextGrowthJob(d);
    assert.equal(await runNextGrowthJob(d), false);
    assert.equal((await av()).versions[0].state, 'ready');
    await imp('lin', { ...input, text: '对照样本数。' }, ['lin'], true);
    d.config.modelBaseUrl = 'http://127.0.0.1:1/changed';
    await runNextGrowthJob(d);
    assert.equal((await av()).versions[0].state, 'failed');
    d.config.modelBaseUrl = 'http://127.0.0.1:1';
    await imp('lin', { ...input, text: '请回看样本。' }, ['lin'], true);
    transform = () => {
      db.prepare("UPDATE growth_advice SET state='outdated',lease=NULL WHERE state='running'").run();
    };
    await runNextGrowthJob(d);
    assert.equal((await av()).versions[0].state, 'outdated');
    assert.equal((await av()).versions[0].items.length, 0);
    transform = () => {};
    await imp('lin', { ...input, text: '长'.repeat(3500) }, ['lin'], true);
    assert.equal((await av()).versions[0].state, 'failed');
    assert.match((await av()).versions[0].info, /预算/);
    d.config.deepseekApiKey = undefined;
    assert.equal((await imp('lin', { ...input, text: '没有模型也要保存。' }, ['lin'])).status, 200);
    assert.equal((await av()).target.available, false);
    assert.equal((await av()).versions[0].state, 'awaiting');
  });
  await t.test('共同署名须核实，撤回证明后取消关联', async () => {
    const id = '/people/chen24',
      query = await req('mentor', id + '/works?q=' + encodeURIComponent('多季节'));
    assert.equal(query.data[0].id, 'demo-paper');
    const credit = new FormData();
    credit.set('kind', '论文');
    credit.set('work', 'demo-paper');
    credit.set('rank', '2');
    credit.set('linkTitle', query.data[0].title);
    assert.equal((await req('mentor', id + '/proof', credit)).status, 404);
    credit.set('file', new File(['合成署名顺位'], '署名证明.txt'));
    assert.equal((await req('mentor', id + '/proof', credit)).status, 200);
    assert.equal((await req('mentor', id + '/proof', credit)).status, 200);
    const works = (await req('mentor', id)).data.conditions.works;
    assert.equal(works.length, 1);
    assert.equal(works[0].rank, 2);
    assert.equal((await outcomes('mentor','chen24')).find(w=>w.id==='demo-paper').role,'作者（第 2 位）');
    assert(!(await outcomes('chen25','chen24')).some(w=>w.id==='demo-paper'));
    assert.equal((await req('mentor', '/people/chen25')).data.conditions.works.length, 0);
    await req('mentor', id + '/files/' + works[0].proof.id + '/withdraw', {});
    assert.equal((await req('mentor', id)).data.conditions.works.length, 0);
    assert(!(await outcomes('mentor','chen24')).some(w=>w.id==='demo-paper'));
  });
  await t.test('批次中途出现写入错误时完整回滚，恢复后可重试', async () => {
    const input = { mode: 'batch', date: '2026-12-06', text: '请补齐图例。——林澄\n请核对图例。——陈宁' };
    const counts = () =>
      ['growth_entries', 'growth_versions', 'growth_batches', 'growth_advice'].map(
        (table) => db.prepare('SELECT count(*) AS n FROM ' + table).get().n,
      );
    const before = counts();
    db.exec(
      "CREATE TEMP TRIGGER fixture_interrupt BEFORE INSERT ON growth_entries WHEN NEW.person_id='chen25' BEGIN SELECT RAISE(ABORT,'fixture interruption'); END",
    );
    try {
      assert.equal((await imp('mentor', input, ['lin', 'chen25'])).status, 500);
      assert.deepEqual(counts(), before);
    } finally {
      db.exec('DROP TRIGGER fixture_interrupt');
    }
    const r = await imp('mentor', input, ['lin', 'chen25']);
    assert.equal(r.status, 200);
    assert.equal(r.data.replayed, false);
  });
  await t.test('服务重启领取超时任务，新进程提交后重复执行无效', async () => {
    d.config.deepseekApiKey = 'synthetic-local-only';
    const first = await imp(
      'lin',
      { mode: 'personal', person: 'lin', date: '2026-12-05', text: '请复核图表单位。' },
      ['lin'],
      true,
    );
    assert.equal(first.status, 200);
    db.prepare(
      "UPDATE growth_advice SET state='running',lease='abandoned',expires=0 WHERE state='queued'",
    ).run();
    const fresh = openDb(join(root, 'test.sqlite')).db;
    try {
      const restarted = fixtureDeps(fresh, root);
      assert.equal(await runNextGrowthJob(restarted), true);
      assert.equal(await runNextGrowthJob(d), false);
      assert.equal((await av()).versions[0].items.length, 1);
    } finally {
      fresh.close();
    }
  });
});
