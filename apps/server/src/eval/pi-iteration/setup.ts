import { join } from 'node:path';
import { loadConfig, type AppConfig } from '../../config.ts';
import type { Db } from '../../db/index.ts';
import { segmentForIndex } from '@knowpilot/shared';
import { MATERIALS } from './fixtures.ts';

export function offlineConfig(root: string): AppConfig {
  return {
    ...loadConfig(), repoRoot: root, dbPath: join(root, 'fixture.sqlite'),
    uploadDir: join(root, 'uploads'), dataRoot: join(root, 'datasets'),
    codeRoots: [], hfHome: join(root, 'hf'), embedModelDir: join(root, 'missing-model'),
    deepseekApiKey: undefined, modelBaseUrl: undefined, modelChat: undefined, modelReasoner: undefined,
    ocrEnabled: false, rerankEnabled: false, rewriteEnabled: false,
  };
}

export async function seedMaterials(db: Db): Promise<void> {
  for (const doc of MATERIALS) {
    (await db.prepare(`INSERT INTO documents(id,title,material,status,content_hash,created_at,index_version)
      VALUES(?,?,'paper','ready',?,'2026-12-04T00:00:00Z',?)`).run(doc.id, doc.title, doc.id, Number(doc.version)));
    (await db.prepare(`INSERT INTO doc_chunks(id,doc_id,ordinal,text,text_seg,page,section_path,token_count)
      VALUES(?,?,0,?,?,?,?,?)`).run(doc.id + ':0', doc.id, doc.text, segmentForIndex(doc.text), doc.page, JSON.stringify([doc.section]), doc.text.length));
  }
}
