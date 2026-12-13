import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { setTimeout as pause } from 'node:timers/promises';
import { test } from 'node:test';
import { QQBot } from '@tencent-connect/qqbot-nodejs';
import { WebSocketServer } from 'ws';
import { storeQqCredentials } from './credentials.ts';
import { startQqGateways, getQqGatewayStatus } from './gateway.ts';

async function until(predicate) {
  for (let attempt = 0; attempt < 1000; attempt++) {
    if (predicate()) return;
    await pause(10);
  }
  assert.fail('等待模拟 QQ 网关超时');
}

test('official WebSocket consumes only group mentions, resumes, and drains on shutdown', async () => {
  const cfg = { repoRoot: await mkdtemp(join(tmpdir(), 'qq-gateway-')) };
  const channel = { id: 'test-channel', app_id: '123456789', revision: 1 };
  const local = createServer((request, response) => {
    if (request.url === '/app/getAppAccessToken') {
      response.end(JSON.stringify({ access_token: 'test-token', expires_in: 7200 }));
    } else if (request.url === '/gateway') {
      response.end(JSON.stringify({ url: 'ws://127.0.0.1:' + local.address().port }));
    } else {
      response.writeHead(404).end();
    }
  });
  const gateway = new WebSocketServer({server: local});
  let identifies = 0, resumes = 0;
  let currentSocket;
  let sequence = 0;
  gateway.on('connection', socket => {
    currentSocket = socket;
    socket.send(JSON.stringify({ op: 10, d: { heartbeat_interval: 15000 } }));
    socket.on('message', chunk => {
      const frame = JSON.parse(chunk);
      if (frame.op === 2) {
        assert.equal(frame.d.intents, 1 << 25);
        identifies++;
        socket.send(JSON.stringify({ op: 0, s: ++sequence, t: 'READY', d: { session_id: 'local-session' } }));
      } else if (frame.op === 6) {
        assert.equal(frame.d.session_id, 'local-session');
        resumes++;
        socket.send(JSON.stringify({ op: 0, s: ++sequence, t: 'RESUMED', d: {} }));
      } else if (frame.op === 1) {
        socket.send(JSON.stringify({ op: 11, d: null }));
      }
    });
  });
  const message = { id: 'platform-msg-A', group_openid: 'allowed-group', author: { member_openid: 'member' },
    timestamp: new Date().toISOString(), content: '请问怎么预约？' };
  const send = (type, data) => currentSocket.send(JSON.stringify({op: 0, s: ++sequence, t: type, d: data}));
  const inserts = [];
  let firstWrite = true;
  let channels = [channel];
  const db = { async query(sql, args) {
    if (sql.includes('qq_gateway_channels()')) return channels;
    assert.match(sql, /accept_qq_gateway_event/);
    inserts.push(args);
    if (firstWrite) {
      firstWrite = false;
      throw new Error('simulated connection loss during acknowledgement');
    }
    return [];
  } };
  let stop = async () => {};
  try {
    local.listen(0, '127.0.0.1');
    await once(local, 'listening');
    const baseUrl = 'http://127.0.0.1:' + local.address().port;
    await storeQqCredentials(cfg, channel.id, { appId: channel.app_id, secret: 'local-test-only' });
    stop = startQqGateways(db, cfg, options => new QQBot({...options, baseUrl, tokenBaseUrl: baseUrl,
      reconnect: { delays: [20] } }));
    await until(() => getQqGatewayStatus(channel.id) === 'connected');
    send('GROUP_MESSAGE_CREATE', message);
    send('C2C_MESSAGE_CREATE', { ...message, author: { user_openid: 'member' } });
    send('GROUP_AT_MESSAGE_CREATE', { ...message, author: { member_openid: 'bot', bot: true } });
    send('GROUP_AT_MESSAGE_CREATE', { ...message, group_openid: '' });
    send('GROUP_AT_MESSAGE_CREATE', message);
    await until(() => inserts.length === 2);
    assert.deepEqual(inserts[0], [channel.id, message.id, message.id, 'group',
      'member', 'allowed-group', message.content, message.timestamp]);
    assert.deepEqual(inserts[1], inserts[0], 'an uncertain database write must retry the same event');
    currentSocket.close(4009, 'resume test');
    await until(() => resumes === 1 && getQqGatewayStatus(channel.id) === 'connected');
    send('GROUP_AT_MESSAGE_CREATE', message);
    await until(() => inserts.length === 3);
    assert.deepEqual(inserts[2], inserts[0], 'resume replay must hit the same PostgreSQL dedup keys');
    assert.equal(identifies, 1);
    channels = [];
    await until(() => getQqGatewayStatus(channel.id) === 'stopped' && !gateway.clients.size);
  } finally {
    await stop();
    for (const socket of gateway.clients) socket.terminate();
    await new Promise(resolve => gateway.close(resolve));
    await new Promise(resolve => local.close(resolve));
    await rm(cfg.repoRoot, { recursive: true, force: true });
  }
});
