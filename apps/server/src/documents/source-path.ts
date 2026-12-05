import { resolve } from 'node:path';
import type { AppConfig } from '../config.ts';

/** Keep stored original paths stable when the code checkout moves. Upload boundaries are checked by callers. */
export function resolveDocumentSource(cfg: AppConfig, source: string): string {
  return resolve(cfg.documentSourceRoot ?? cfg.repoRoot, source);
}
