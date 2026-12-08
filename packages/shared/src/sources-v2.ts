import { Type, type Static } from 'typebox';
import { AppError } from './errors.ts';
import { PlatformIdSchema, SourceRevisionSchema } from './platform-fields.ts';
import { RETRIEVAL_RECORD_TYPES } from './search.ts';

export const PLATFORM_PROTOCOL_HEADER = 'X-KnowPilot-Protocol';
export type PlatformProtocolVersion = 1 | 2;

export function negotiatePlatformProtocol(value: unknown): PlatformProtocolVersion {
  if (value === undefined || value === null) return 1;
  if (typeof value === 'string' && (value.trim() === '1' || value.trim() === '2')) {
    return value.trim() === '2' ? 2 : 1;
  }
  throw new AppError('invalid_argument', '不支持的知识来源协议版本。');
}

export const SourceKindV2Schema = Type.Union([
  Type.Literal('document'), Type.Literal('wiki'), Type.Literal('faq'), Type.Literal('record'),
]);
export type SourceKindV2 = Static<typeof SourceKindV2Schema>;

const source = {
  sourceId: PlatformIdSchema,
  workspaceId: PlatformIdSchema,
  revision: SourceRevisionSchema,
  contentHash: Type.String({ minLength: 64, maxLength: 64, pattern: '^[a-f0-9]{64}$' }),
};

// A locator identifies a source; the server still reloads its permission, version and metadata.
export const SourceRefV2Schema = Type.Union([
  Type.Object({
    ...source, kind: Type.Literal('document'),
    locator: Type.Object({
      chunkId: PlatformIdSchema,
      page: Type.Union([Type.Integer({ minimum: 1 }), Type.Null()]),
      sectionPath: Type.Array(Type.String({ minLength: 1, maxLength: 240 }), { maxItems: 32 }),
    }, { additionalProperties: false }),
  }, { additionalProperties: false }),
  Type.Object({
    ...source, kind: Type.Literal('wiki'),
    locator: Type.Object({ sectionId: PlatformIdSchema }, { additionalProperties: false }),
  }, { additionalProperties: false }),
  Type.Object({
    ...source, kind: Type.Literal('faq'),
    locator: Type.Object({ answerPartId: PlatformIdSchema }, { additionalProperties: false }),
  }, { additionalProperties: false }),
  Type.Object({
    ...source, kind: Type.Literal('record'),
    locator: Type.Object({
      recordType: Type.Enum(RETRIEVAL_RECORD_TYPES),
    }, { additionalProperties: false }),
  }, { additionalProperties: false }),
]);
export type SourceRefV2 = Static<typeof SourceRefV2Schema>;

export function sourceRefKey(ref: SourceRefV2): string {
  const part = ref.kind === 'document' ? ref.locator.chunkId : ref.kind === 'wiki'
    ? ref.locator.sectionId : ref.kind === 'faq' ? ref.locator.answerPartId : ref.locator.recordType;
  return JSON.stringify([ref.workspaceId, ref.kind, ref.sourceId, ref.revision, ref.contentHash, part]);
}
