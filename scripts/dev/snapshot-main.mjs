import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const git = (...args) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8' }).trim();
const stamp = date => new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
}).format(date).replaceAll('-', '').replace(' ', '-').replaceAll(':', '');

if (process.argv.includes('--self-test')) {
  assert.equal(stamp(new Date('2026-12-05T00:00:01Z')), '20261205-080001');
  assert.match(stamp(new Date()), /^\d{8}-\d{6}$/);
  console.log('PASS: Shanghai snapshot timestamp format');
} else if (process.argv.includes('--help')) {
  console.log('Fetch origin/main and copy it to tmp/versions/main-YYYYMMDD-HHMMSS-SHA/main. Leaves the active tree, branch and user data unchanged.');
} else {
  assert.equal(resolve(git('rev-parse', '--show-toplevel')), root, 'Run inside the independent new repository');
  git('fetch', '--no-tags', 'origin', 'main');
  const sha = git('rev-parse', 'FETCH_HEAD^{commit}');
  const version = `main-${stamp(new Date())}-${sha.slice(0, 8)}`;
  const folder = join(root, 'tmp', 'versions', version);
  const target = join(folder, 'main');
  mkdirSync(folder, { recursive: true });
  mkdirSync(target, { recursive: false });
  const archive = join(folder, 'main.tar');
  git('archive', '--format=tar', `--output=${archive}`, sha);
  execFileSync('tar', ['-xf', archive, '-C', target], { stdio: 'inherit' });
  writeFileSync(join(folder, 'version.json'), JSON.stringify({
    version, sha, createdAt: new Date().toISOString(), timezone: 'Asia/Shanghai',
    remote: git('remote', 'get-url', 'origin'), localChangesNotIncluded: git('status', '--porcelain').length > 0,
    activeTreeModified: false, userDataIncluded: false,
  }, null, 2) + '\n');
  console.log(JSON.stringify({ version, sha, snapshot: target, activeTreeModified: false }));
}
