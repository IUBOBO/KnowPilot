import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { validateToolArguments, type ToolCall } from '@earendil-works/pi-ai';
import { EvidencePool } from '../../agent/evidence.ts';
import { quoteMatchesEvidence } from '../../agent/citations.ts';
import { createReadPaperTool, createRetrieveTool } from '../../agent/tools.ts';
import { openDb } from '../../db/index.ts';
import { documentFactAnchor, distinctDocumentFacts } from '../../knowledge/document-facts.ts';
import { scoreCase } from '../scorer.ts';
import { MATERIALS, PI_FIXTURES, PI_EVAL_CASES, PI_FIXTURE_VERSION, GOLD_REVIEW } from './fixtures.ts';
import { RECOVERY_SCENARIOS } from './recovery-scenarios.ts';
import { RESEARCH_STATE_FIXTURE } from './state-fixture.ts';
import { offlineConfig, seedMaterials } from './setup.ts';
import { checkLegacyDeletion } from './legacy-deletion.ts';

const repoRoot = fileURLToPath(new URL('../../../../../', import.meta.url));
const root = mkdtempSync(join(tmpdir(), 'knowpilot-pi-01-'));
const originalFetch = globalThis.fetch;
let attemptedNetworkCalls = 0;
globalThis.fetch = async () => { attemptedNetworkCalls += 1; throw new Error('PI-01 forbids network/model requests'); };

try {
  assert.equal(PI_FIXTURES.length, 24);
  assert.equal(new Set(PI_FIXTURES.map((c) => c.id)).size, 24);
  assert.equal(GOLD_REVIEW, 'proposed');
  const groups = new Map<string, number>();
  for (const fixture of PI_FIXTURES) {
    groups.set(fixture.group, (groups.get(fixture.group) ?? 0) + 1);
    assert.ok(fixture.question && fixture.expected.reason && fixture.expected.action);
    for (const id of fixture.documentIds) assert.ok(MATERIALS.some((doc) => doc.id === id));
    if (fixture.evidence && fixture.expected.quoteMatches !== null) {
      const material = MATERIALS.find((doc) => doc.id === fixture.evidence!.documentId)!;
      assert.ok(material);
      assert.equal(quoteMatchesEvidence(fixture.evidence.quote, material.text), fixture.expected.quoteMatches, fixture.id);
    }
  }
  assert.equal(groups.size, 6);
  for (const count of groups.values()) assert.equal(count, 4);

  const evaluation = PI_EVAL_CASES.map((c) => scoreCase(c, {}));
  assert.equal(new Set(PI_EVAL_CASES.map((c) => c.category)).size, 5);
  assert.ok(evaluation.every((r) => r.verdict === 'INCOMPLETE' && !r.complete));
  assert.ok(evaluation.every((r) => r.checks.every((ch) => ch.status === 'NOT_RUN')));
  assert.equal(RECOVERY_SCENARIOS.length, 8);
  assert.equal(new Set(RECOVERY_SCENARIOS.map((s) => s.id)).size, 8);
  for (const scenario of RECOVERY_SCENARIOS) {
    assert.equal(scenario.status, 'NOT_IMPLEMENTED');
    assert.ok(scenario.boundary && scenario.actions.length && scenario.expected.length && scenario.issues.length);
  }

  const cfg = offlineConfig(root);
  const { db } = openDb(cfg.dbPath);
  let toolDemo;
  try {
    (await seedMaterials(db));
    const pool = new EvidencePool();
    const deps = { db, config: cfg, pool, documentId: 'D1', validateScope: () => new Set(['D1']) };
    const retrieve = createRetrieveTool(deps);
    const validCall: ToolCall = { type: 'toolCall', id: 'valid', name: retrieve.name, arguments: { query: 'SYNTH202601' } };
    validateToolArguments(retrieve, validCall);
    assert.throws(() => validateToolArguments(retrieve, { ...validCall, arguments: { query: 'SYNTH202601', mode: 'invalid' } }));
    assert.throws(() => validateToolArguments(retrieve, { ...validCall, arguments: {} }));
    const found = await retrieve.execute('retrieve-demo', { query: 'SYNTH202601' });
    const anchor = pool.all().find((e) => e.kind === 'document' && e.documentId === 'D1');
    assert.ok(anchor?.kind === 'document');
    assert.ok(found.details?.evidenceIds.includes(anchor.id));
    const readPaper = createReadPaperTool(deps);
    const read = await readPaper.execute('read-demo', { evidence_id: anchor.id, scope: 'full' });
    const text = read.content.filter((c) => c.type === 'text').map((c) => c.text).join('\n');
    assert.ok(text.includes('SYNTH202601') && text.includes('SYNTH202602'));
    assert.equal(anchor.sourceVersion, '1');
    assert.equal(anchor.page, 1);
    assert.ok(pool.all().every((e) => e.kind === 'document' && e.documentId === 'D1'));
    const a = documentFactAnchor('基金项目：示例专项（SYNTH202601）。');
    const b = documentFactAnchor('基金项目：示例青年项目（SYNTH202602）。');
    assert.ok(a?.kind === 'funding' && b?.kind === 'funding');
    assert.equal(distinctDocumentFacts(
      { documentId: 'D1', sourceVersion: '1', key: `funding:${a.value}` },
      { documentId: 'D1', sourceVersion: '1', key: `funding:${b.value}` },
    ), true);
    assert.equal(documentFactAnchor('仅受基金项目（SYNTH202601）资助。'), undefined);
    (await db.prepare('UPDATE documents SET index_version=2 WHERE id=?').run('D1'));
    await assert.rejects(readPaper.execute('stale-demo', { evidence_id: anchor.id, scope: 'full' }), /版本已更新/u);
    const denied = createReadPaperTool({ ...deps, validateScope: () => new Set<string>() });
    await assert.rejects(denied.execute('scope-demo', { evidence_id: anchor.id, scope: 'full' }), /不在当前选定资料/u);
    toolDemo = { status: 'PASS', tools: [retrieve.name, readPaper.name], documentId: 'D1', sourceVersion: '1', page: 1, grantIds: [a.value, b.value], staleVersionRejected: true, scopeMismatchRejected: true };
  } finally { (await db.close()); }

  const statePath = join(root, 'state-fixture.sqlite');
  const stateDb = new DatabaseSync(statePath);
  try {
    (await stateDb.exec('CREATE TABLE pi_fixture_snapshots(owner_id TEXT, research_thread TEXT, state_json TEXT, PRIMARY KEY(owner_id,research_thread))'));
    (await stateDb.prepare('INSERT INTO pi_fixture_snapshots VALUES(?,?,?)')
      .run(RESEARCH_STATE_FIXTURE.ownerId, RESEARCH_STATE_FIXTURE.researchThread, JSON.stringify(RESEARCH_STATE_FIXTURE)));
  } finally { (await stateDb.close()); }
  const worker = fileURLToPath(new URL('./state-worker.ts', import.meta.url));
  const readSnapshot = (owner: string, thread: string) => {
    const child = spawnSync(process.execPath, ['--import', 'tsx', worker, statePath, owner, thread], { cwd: repoRoot, encoding: 'utf8', timeout: 20_000 });
    assert.equal(child.status, 0, child.error?.message ?? child.stderr);
    const result = JSON.parse(child.stdout) as { pid: number; state: unknown; fixtureOnly: boolean };
    assert.notEqual(result.pid, process.pid);
    assert.equal(result.fixtureOnly, true);
    return result.state;
  };
  assert.deepEqual(readSnapshot('user-a', 'T1'), RESEARCH_STATE_FIXTURE);
  assert.equal(readSnapshot('user-b', 'T1'), null);
  assert.equal(readSnapshot('user-a', 'T2'), null);
  const deletion = await checkLegacyDeletion(join(root, 'deletion'));

  const manifest = JSON.parse(readFileSync(join(repoRoot, 'apps/server/src/eval/pi-iteration/fixtures/frozen-baseline.json'), 'utf8')) as { commit: string; files: Record<string, string> };
  const changedFrozenPaths = Object.entries(manifest.files).flatMap(([path, hash]) =>
    createHash('sha256').update(readFileSync(join(repoRoot, path))).digest('hex') === hash ? [] : [path]);
  if (process.argv.includes('--require-frozen')) assert.deepEqual(changedFrozenPaths, [], 'Frozen production baseline changed');
  assert.equal(attemptedNetworkCalls, 0);
  const report = {
    fixtureVersion: PI_FIXTURE_VERSION, baseline: manifest.commit,
    dataSnapshot: createHash('sha256').update(JSON.stringify({ materials: MATERIALS, cases: PI_FIXTURES, recovery: RECOVERY_SCENARIOS, state: RESEARCH_STATE_FIXTURE })).digest('hex'),
    environment: { node: process.version, platform: process.platform, arch: process.arch },
    fixtureValidation: { status: 'PASS', cases: 24, groups: Object.fromEntries(groups) },
    toolDemo,
    stateSerialization: { status: 'PASS', closedDbAndNewProcess: true, fixtureOnly: true, productRecovery: 'NOT_IMPLEMENTED' },
    legacyDeletion: deletion,
    networkGuard: { transport: 'global fetch during this fixture run', attemptedCalls: attemptedNetworkCalls },
    changedFrozenPaths,
    humanGold: { status: 'NOT_RUN', labels: GOLD_REVIEW },
    semanticEvaluation: evaluation,
    recoveryScenarios: RECOVERY_SCENARIOS.map((s) => ({ id: s.id, status: s.status, issues: s.issues })),
    realModel: 'NOT_RUN', windowsDevice: 'NOT_RUN',
  };
  const outputIndex = process.argv.indexOf('--report');
  if (outputIndex >= 0) {
    const target = process.argv[outputIndex + 1];
    if (!target || target.startsWith('--')) throw new Error('--report requires a path');
    const output = resolve(target);
    mkdirSync(dirname(output), { recursive: true });
    writeFileSync(output, JSON.stringify(report, null, 2) + '\n');
  }
  console.log(JSON.stringify({ ...report, semanticEvaluation: '24 cases NOT_RUN/INCOMPLETE; proposed labels await human review' }, null, 2));
} finally {
  globalThis.fetch = originalFetch;
  rmSync(root, { recursive: true, force: true });
}
