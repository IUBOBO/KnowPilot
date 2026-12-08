import { createDecipheriv, createHash, timingSafeEqual } from 'node:crypto';
import { AppError } from '@knowpilot/shared';
import type { Db } from '../db/index.ts';
import { forwardScheduleMessage } from './service.ts';

export interface FeishuBinding {
  tenant: string; chat: string; group: string; series: string;
  /** The operator verifies this mapping with the series manager before binding. */
  senderOpenId: string; manager: string;
}
export interface FeishuSettings {
  appId: string; botOpenId: string; token: string; key: string; bindings: FeishuBinding[];
}
export function feishuSettings(): FeishuSettings | undefined {
  const { KP_FEISHU_APP_ID: appId, KP_FEISHU_BOT_ID: botOpenId, KP_FEISHU_VERIFY_TOKEN: token,
    KP_FEISHU_ENCRYPT_KEY: key, KP_FEISHU_MEETING_BINDINGS: raw } = process.env;
  if (!appId || !botOpenId || !token || !key || !raw) return undefined;
  try {
    const bindings: unknown = JSON.parse(raw);
    if (!Array.isArray(bindings) || !bindings.length || !bindings.every(b => b && ['tenant', 'chat', 'group', 'series', 'senderOpenId', 'manager'].every(k => typeof b[k] === 'string' && b[k].length > 0))) return undefined;
    // One sender in one external group must resolve to exactly one local series.
    if (new Set(bindings.map(b => JSON.stringify([b.tenant, b.chat, b.senderOpenId]))).size !== bindings.length) return undefined;
    return { appId, botOpenId, token, key, bindings };
  } catch { return undefined; }
}
function denied(): never { throw new AppError('permission_denied', '事件来源或绑定无效。'); }
export async function receiveFeishu(db: Db, settings: FeishuSettings | undefined, request: Request, now = new Date()) {
  if (!settings) throw new AppError('not_found', '群聊接入未配置，请由负责人手动转发安排。');
  const stamp = request.headers.get('x-lark-request-timestamp') ?? '';
  const nonce = request.headers.get('x-lark-request-nonce') ?? '';
  const signature = request.headers.get('x-lark-signature') ?? '';
  const handshakeOnly = !stamp && !nonce && !signature;
  if (!handshakeOnly && (!/^\d{10}$/.test(stamp) || Math.abs(now.getTime() / 1000 - Number(stamp)) > 300 ||
    !nonce || nonce.length > 128 || !/^[0-9a-f]{64}$/i.test(signature))) denied();
  const reader = request.body?.getReader(); if (!reader) denied();
  const chunks: Uint8Array[] = []; let bytes = 0;
  while (true) {
    const chunk = await reader.read(); if (chunk.done) break;
    bytes += chunk.value.byteLength;
    if (bytes > 65536) { await reader.cancel(); throw new AppError('invalid_argument', '事件超出大小限制。'); }
    chunks.push(chunk.value);
  }
  const raw = Buffer.concat(chunks);
  const digest = createHash('sha256').update(stamp + nonce + settings.key).update(raw).digest();
  if (!handshakeOnly && !timingSafeEqual(digest, Buffer.from(signature, 'hex'))) denied();
  let envelope;
  try {
    const encrypted = Buffer.from(JSON.parse(raw.toString('utf8')).encrypt, 'base64');
    const decipher = createDecipheriv('aes-256-cbc', createHash('sha256').update(settings.key).digest(), encrypted.subarray(0, 16));
    envelope = JSON.parse(Buffer.concat([decipher.update(encrypted.subarray(16)), decipher.final()]).toString('utf8'));
  } catch { denied(); }
  if (envelope?.type === 'url_verification' && envelope.token === settings.token && typeof envelope.challenge === 'string') return { challenge: envelope.challenge };
  if (handshakeOnly) denied();
  const header = envelope?.header;
  if (header?.token !== settings.token || header.app_id !== settings.appId) denied();
  if (header.event_type !== 'im.message.receive_v1') return { ignored: true };
  const message = envelope.event?.message, sender = envelope.event?.sender;
  if (!message || message.chat_type !== 'group' || message.message_type !== 'text' || sender?.sender_type !== 'user') return { ignored: true };
  const binding = settings.bindings.find(b => b.tenant === header.tenant_key && b.chat === message.chat_id && b.senderOpenId === sender.sender_id?.open_id);
  if (!binding) denied();
  if (!Array.isArray(message.mentions) || !message.mentions.some((m: { id?: { open_id?: string } }) => m?.id?.open_id === settings.botOpenId)) return { ignored: true };
  let text: unknown;
  try { text = JSON.parse(message.content).text; } catch { return { ignored: true }; }
  if (typeof text !== 'string' || !text.includes('组会') || typeof message.message_id !== 'string' || !/^[a-zA-Z0-9_-]{1,100}$/.test(message.message_id)) return { ignored: true };
  // An edited event may no longer contain a usable target. The manager can retract it manually.
  // For new proposals, require an explicit occurrence rather than inferring the next calendar slot.
  const target = text.match(/场次[：:]\s*([a-f\d-]{36})/i)?.[1];
  if (!target) return { ignored: true };
  (await forwardScheduleMessage(db, binding.group, binding.series, binding.manager, { occurrenceId: target, sourceRef: 'feishu:' + createHash('sha256').update(binding.tenant + '|' + binding.chat).digest('hex').slice(0, 16) + ':' + message.message_id, text }, 'feishu'));
  return { accepted: true };
}
