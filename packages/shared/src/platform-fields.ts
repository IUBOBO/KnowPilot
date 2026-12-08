import { Type } from 'typebox';

export const PlatformIdSchema = Type.String({
  // Unlike $, the final assertion also rejects a trailing newline.
  minLength: 1, maxLength: 128, pattern: '^[A-Za-z0-9][A-Za-z0-9._:-]*(?![\\s\\S])',
});
export const PlatformRevisionSchema = Type.Integer({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER });
export const SourceRevisionSchema = Type.String({ minLength: 1, maxLength: 128, pattern: '^\\S+(?![\\s\\S])' });
