import { createHash } from 'node:crypto';
import type { ModelTarget } from '@knowpilot/shared';
import type { KnowledgeDeps } from '../knowledge/generate.ts';
import { resolveModelSettings } from '../agent/model-config.ts';
export async function modelTarget(d: KnowledgeDeps): Promise<ModelTarget> {
  const m = (await resolveModelSettings(d.db, d.config));
  const endpointKey = createHash('sha256').update(m.baseUrl).digest('hex');
  try {
    return {
      model: m.reasonerModel,
      destination: new URL(m.baseUrl).origin,
      endpointKey,
      available: m.available,
    };
  } catch {
    return { model: m.reasonerModel, destination: '模型地址无效', endpointKey, available: false };
  }
}
