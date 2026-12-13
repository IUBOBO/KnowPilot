import { AppError, MATERIALS, type Material, type SourceRefV2 } from '@knowpilot/shared';
import type { PgDatabase } from '../db/pg-database.ts';
import { readSourceRef } from '../retrieval/unified.ts';

/** Reconstruct the original conditions when opening a citation saved before document migration. */
export async function readResearchSource(db: PgDatabase, source: SourceRefV2) {
  const read = await readSourceRef(db, source);
  if (source.kind === 'record') throw new AppError('invalid_argument', '业务记录请通过相应台账工具查询。');
  let text = read.body;
  const storedMaterial = source.kind === 'document'
    ? (await db.postgres.query<{material:string}>('SELECT material FROM documents WHERE id=$1', [source.sourceId]))[0]?.material : undefined;
  const material = MATERIALS.find(value => value === storedMaterial) as Material | undefined;
  if (source.kind === 'faq') {
    const list = (key: string) => Array.isArray(read.metadata[key])
      ? (read.metadata[key] as unknown[]).filter((v): v is string => typeof v === 'string').join('；') : '';
    text = [`标准问题：${String(read.metadata['question'] ?? read.title)}`,
      `适用条件：${list('conditions') || '未登记额外条件'}`,
      `反例（以下情形不适用）：${list('counterexamples') || '未登记'}`,
      `标准答案：${read.body}`].join('\n');
  }
  return { ...read, text, ...(material ? { material } : {}) };
}
