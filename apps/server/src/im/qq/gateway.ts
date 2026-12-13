import { GatewayError, GatewayErrorCode, QQBot, type QQBotInboundMessage, type QQBotOptions } from '@tencent-connect/qqbot-nodejs';
import { setTimeout as delay } from 'node:timers/promises';
import type { AppConfig } from '../../config.ts';
import type { Postgres } from '../../db/postgres.ts';
import { qqCredentials } from './credentials.ts';

type GatewayStatus = 'connecting' | 'connected' | 'retrying' | 'stopped';
const statuses = new Map<string, GatewayStatus>();

export function getQqGatewayStatus(channelId: string): GatewayStatus {
  return statuses.get(channelId) ?? 'stopped';
}

type Channel = { id: string; app_id: string; revision: number };
const openId = /^[a-zA-Z0-9_-]{1,128}(?![\s\S])/;

async function enqueueMention(db: Pick<Postgres, 'query'>, channelId: string, msg: QQBotInboundMessage) {
  if (msg.kind !== 'group' || msg.rawEventType !== 'GROUP_AT_MESSAGE_CREATE' || msg.author.isBot) return;
  if (typeof msg.author.id !== 'string' || !openId.test(msg.author.id) ||
      typeof msg.groupOpenid !== 'string' || !openId.test(msg.groupOpenid) ||
      typeof msg.messageId !== 'string' || !msg.messageId || msg.messageId.length > 512 ||
      typeof msg.content !== 'string' || msg.content.length > 4000 ||
      typeof msg.timestamp !== 'string' || !Number.isFinite(Date.parse(msg.timestamp))) return;

  // The gateway SDK exposes the platform message id, which is stable across RESUME replays.
  const write = () => db.query('SELECT knowpilot.accept_qq_gateway_event($1,$2,$3,$4,$5,$6,$7,$8::timestamptz)',
    [channelId, msg.messageId, msg.messageId, 'group', msg.author.id, msg.groupOpenid, msg.content, msg.timestamp]);
  try {
    await write();
  } catch {
    // A committed insert whose acknowledgement was lost is safe to repeat with the same key.
    await delay(250);
    await write();
  }
}

export function startQqGateways(db: Pick<Postgres, 'query'>, cfg: AppConfig,
  makeBot = (options: QQBotOptions) => new QQBot(options)) {
  const clients = new Map<string, { bot: QQBot; run: Promise<void> }>();
  const retries = new Map<string, { after: number; revision: number }>();
  const writes = new Set<Promise<void>>();
  let stopping = false;
  let timer: NodeJS.Timeout | undefined;

  async function connect(channel: Channel) {
    const credentials = await qqCredentials(cfg, channel.id);
    if (stopping) return;
    if (!credentials || credentials.appId !== channel.app_id) throw new Error('QQ 渠道凭据不可用。');
    const bot = makeBot({
      appId: credentials.appId,
      appSecret: credentials.secret,
      accountId: channel.id,
      transport: 'websocket',
      intents: 1 << 25, // GROUP_AND_C2C is the narrowest QQ intent containing group @ events.
      baseUrl: 'https://api.bot.qq.com',
      tokenBaseUrl: 'https://api.bot.qq.com',
    });
    statuses.set(channel.id, 'connecting');
    const connected = () => statuses.set(channel.id, 'connected');
    bot.on('ready', connected);
    bot.on('resumed', connected);
    bot.on('disconnected', () => statuses.set(channel.id, 'retrying'));
    bot.on('message', async (_ctx, msg) => {
      if (stopping || clients.get(channel.id)?.bot !== bot) return;
      const pending = enqueueMention(db, channel.id, msg);
      writes.add(pending);
      try {
        await pending;
      } catch {
        console.warn('QQ 群提问未能写入队列。');
      } finally {
        writes.delete(pending);
      }
    });
    const run = bot.start().catch((error: unknown) => {
      if (stopping || clients.get(channel.id)?.bot !== bot) return;
      if (error instanceof GatewayError && error.code === GatewayErrorCode.FATAL_CLOSE) {
        retries.set(channel.id, { after: Infinity, revision: channel.revision });
        statuses.set(channel.id, 'stopped');
        console.warn('QQ 拒绝网关连接，请检查机器人服务范围后重新启用渠道。');
      } else {
        retries.set(channel.id, { after: Date.now() + 30_000, revision: channel.revision });
        statuses.set(channel.id, 'retrying');
        console.warn('QQ 网关暂不可用，稍后重新连接。');
      }
    }).finally(() => {
      if (clients.get(channel.id)?.bot === bot) clients.delete(channel.id);
    });
    clients.set(channel.id, { bot, run });
  }

  async function reconcile() {
    try {
      const channels = await db.query<Channel>('SELECT id,app_id,revision FROM knowpilot.qq_gateway_channels()');
      if (stopping) return;
      const enabled = new Set(channels.map(channel => channel.id));
      for (const id of statuses.keys()) {
        if (enabled.has(id)) continue;
        const client = clients.get(id);
        clients.delete(id);
        client?.bot.stop();
        await client?.run;
        statuses.delete(id);
        retries.delete(id);
      }
      for (const channel of channels) {
        if (stopping || clients.has(channel.id)) continue;
        const retry = retries.get(channel.id);
        if (retry && retry.revision === channel.revision && retry.after > Date.now()) continue;
        try {
          await connect(channel);
        } catch {
          retries.set(channel.id, { after: Date.now() + 30_000, revision: channel.revision });
          statuses.set(channel.id, 'retrying');
          console.warn('QQ 渠道启动失败，请检查已保存的机器人凭据。');
        }
      }
    } catch {
      console.warn('QQ 网关渠道列表暂不可用。');
    } finally {
      if (!stopping) timer = setTimeout(() => { poll = reconcile(); }, 5_000).unref();
    }
  }
  let poll = reconcile();
  return async () => {
    stopping = true;
    clearTimeout(timer);
    await poll;
    const running = [...clients.values()];
    clients.clear();
    for (const { bot } of running) bot.stop();
    await Promise.allSettled([...running.map(client => client.run), ...writes]);
    statuses.clear();
  };
}
