import assert from 'node:assert/strict';
import test from 'node:test';
import { apiFile, apiGet, apiUploadForm } from '../src/api.ts';
import { rememberWorkspace } from '../src/workspace-selection.ts';

test('exports use the default library and preserve the HTTP method', async t => {
  rememberWorkspace('second-lab');
  const fetch = t.mock.method(globalThis, 'fetch', () => Response.json({ ok: true }));
  await apiFile('/api/v1/research-notes/note/export/pdf');
  await apiFile('/api/v1/ledger-exports/data', { method: 'POST', body: '{"targets":[]}' });
  const [note, ledger] = fetch.mock.calls.map(call => call.arguments[1]);
  assert.equal(note.headers['x-knowpilot-workspace'], undefined);
  assert.equal(ledger.headers['x-knowpilot-workspace'], undefined);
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

test('aborting an upload cancels the in-flight request', async t => {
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
  const controller = new AbortController();
  const upload = () => apiUploadForm('/api/v1/documents', new FormData(), controller.signal, () => {});
  const first = upload();
  controller.abort();
  await assert.rejects(first, { name: 'AbortError' });
  await assert.rejects(upload(), { name: 'AbortError' });
  assert.equal(sent, 1);
});
