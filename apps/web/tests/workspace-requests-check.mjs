import assert from 'node:assert/strict';
import test from 'node:test';
import { apiFile, apiGet, apiUploadForm } from '../src/api.ts';
import { rememberWorkspace, switchWorkspace } from '../src/workspace-selection.ts';

// Node 22 does not expose the browser's sessionStorage by default.
const values = new Map();
Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: {
  getItem: key => values.get(key) ?? null,
  setItem: (key, value) => values.set(key, value),
} });

test('file exports use the selected workspace and method', async t => {
  rememberWorkspace('second-lab');
  const fetch = t.mock.method(globalThis, 'fetch', () => Response.json({ ok: true }));
  await apiFile('/api/v1/research-notes/note/export/pdf');
  await apiFile('/api/v1/ledger-exports/data', { method: 'POST', body: '{"targets":[]}' });
  const [note, ledger] = fetch.mock.calls.map(call => call.arguments[1]);
  assert.equal(note.headers['x-knowpilot-workspace'], 'second-lab');
  assert.equal(ledger.headers['x-knowpilot-workspace'], 'second-lab');
  assert.equal(ledger.method, 'POST');
  assert.equal(ledger.body, '{"targets":[]}');
});

test('a malformed success response raises an error with its request ID', async t => {
  t.mock.method(globalThis, 'fetch', () => new Response('<html>proxy</html>', {
    headers: { 'x-request-id': 'mock-proxy' },
  }));
  await assert.rejects(apiGet('/api/v1/auth/me'), error => error.body.error.requestId === 'mock-proxy');
});

test('an unstructured 401 preserves its status and the complete login return URL', async t => {
  let destination;
  t.after(() => { delete globalThis.window; });
  globalThis.window = { location: {
    pathname: '/documents', search: '?id=synthetic', hash: '#page=8',
    assign(url) { destination = url; },
  } };
  t.mock.method(globalThis, 'fetch', () => new Response('Login required', { status: 401 }));
  await assert.rejects(apiGet('/api/v1/auth/me'), error => error.status === 401);
  assert.equal(new URL(destination, 'http://fixture.local').searchParams.get('next'), '/documents?id=synthetic#page=8');
});

test('starting a workspace switch cancels an in-flight upload', async t => {
  t.after(() => { delete globalThis.XMLHttpRequest; delete globalThis.window; });
  let sent = 0;
  class MockUpload {
    upload = {};
    open() {}
    setRequestHeader() {}
    send() { sent++; }
    abort() { this.onabort(); this.onloadend(); }
  }
  globalThis.XMLHttpRequest = MockUpload;
  globalThis.window = { location: { assign() {} } };
  rememberWorkspace('first-lab');
  const upload = () => apiUploadForm('/api/v1/documents', new FormData(), new AbortController().signal, () => {});
  const first = upload();
  switchWorkspace('second-lab');
  await assert.rejects(first, { name: 'AbortError' });
  await assert.rejects(upload(), { name: 'AbortError' });
  assert.equal(sent, 1);
});
