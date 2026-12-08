import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const git = (...args) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8' }).trim();
assert.equal(resolve(git('rev-parse', '--show-toplevel')), root, 'Independent repository required');
const branch = git('branch', '--show-current');
const uiCatalog = JSON.parse(readFileSync(join(root, 'docs/issues/ui-catalog.json'), 'utf8'));
assert.ok(branch === 'main' || branch === uiCatalog.branch, 'Use main or the approved UI work branch');
const c = JSON.parse(readFileSync(join(root, 'docs/issues/catalog.json'), 'utf8'));
const tasks = new Map(c.tasks.map(t => [t.id, t]));
assert.equal(tasks.size, 16);
assert(c.epic.issueNumber && c.epic.issueUrl);
const active = new Set(), complete = new Set(), order = [];
function visit(id) {
  assert(tasks.has(id), `Missing dependency ${id}`);
  assert(!active.has(id), `Dependency cycle at ${id}`);
  if (complete.has(id)) return;
  active.add(id);
  for (const dependency of tasks.get(id).dependsOn) visit(dependency);
  active.delete(id); complete.add(id); order.push(id);
}
for (const task of tasks.values()) {
  visit(task.id);
  assert(task.issueNumber && task.issueUrl.endsWith(`/issues/${task.issueNumber}`));
  assert(task.scope.length && task.acceptance.length && task.checks.length);
  assert(existsSync(join(root, `docs/issues/${task.id}.md`)));
}
const prd = readFileSync(join(root, 'docs/product/execution-prd.md'), 'utf8');
const acs = new Set([...prd.matchAll(/^\| (AC-\d{3}) \|/gm)].map(m => m[1]));
assert.equal(acs.size, 45);
for (const t of tasks.values()) for (const ac of t.acs) assert(acs.has(ac), `${t.id} has unknown AC ${ac}`);
const allACs = new Set(c.tasks.flatMap(t => t.acs));
for (const ac of acs) assert(allACs.has(ac), `Unassigned ${ac}`);
const frs = new Set([...prd.matchAll(/^\| (FR-\d{3}) \|/gm)].map(m => m[1]));
const assignedFRs = new Set(c.tasks.flatMap(t => t.frs));
for (const fr of frs) assert(assignedFRs.has(fr), `Unassigned ${fr}`);
for (const path of ['.env', 'data/knowpilot.db', 'tmp/example.log']) {
  assert(git('check-ignore', '--no-index', path), `Sensitive/generated path not ignored: ${path}`);
}
for (const path of ['AGENTS.md', 'PLANS.md', 'ROADMAP.md', 'docs/development/workflow.md',
  'docs/development/acceptance.md', 'docs/architecture/layout.md', 'docs/plans/ROUND-1.md',
  'docs/plans/PU-00.md', 'apps/server/src/eval/pi-iteration/fixtures/frozen-baseline.json']) {
  assert(existsSync(join(root, path)), `Missing ${path}`);
}
const source = readFileSync(join(root, 'apps/server/src/eval/pi-iteration/check.ts'), 'utf8');
assert(source.includes('apps/server/src/eval/pi-iteration/fixtures/frozen-baseline.json'));
console.log(JSON.stringify({ status: 'PASS', tasks: tasks.size, acs: acs.size, frs: frs.size,
  branch, order, sensitivePathsIgnored: true, businessTests: 'NOT_RUN' }));
