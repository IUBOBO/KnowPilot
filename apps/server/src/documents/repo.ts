/**
 * documents 表的读写。数据库列名是 snake_case，对外契约是 camelCase，
 * 转换只在这一个文件里发生 —— 散落各处的话，改一列名就要满仓库找。
 */
import type {
  ChunkContextResponse,
  ChunkView,
  DocumentStatus,
  DocumentSummary,
  Material,
} from '@knowpilot/shared';
import type { Db } from '../db/index.ts';
import {PgDatabase} from '../db/pg-database.ts';
import {distinctDocumentRows} from '../knowledge/distinct-file-sources.ts';
import {historyDependenciesReadable} from '../retrieval/history-dependencies.ts';

/** A legacy chunk can be a projection of a version that quotes another user's document. */
export async function chunkSourceReadable(db:Db,id:string,archived?:{id:string;text:string}):Promise<boolean>{
  if(!(db instanceof PgDatabase))return true;
  const versions=await db.postgres.query<{revision:string}>(`SELECT v.revision::text AS revision FROM source_versions v
    JOIN platform_sources s ON s.id=v.source_id WHERE s.id=$1 AND coalesce((v.metadata->>'dependencyCount')::integer,0)>0
    AND (CASE WHEN $2::text IS NULL THEN v.revision=s.current_revision ELSE EXISTS(
      SELECT 1 FROM source_parts p WHERE p.source_id=v.source_id AND p.revision=v.revision AND p.id=$2 AND p.body=$3) END)`,
    [id,archived?.id??null,archived?.text??null]);
  for(const version of versions)if(!await historyDependenciesReadable(db,id,version.revision))return false;
  return true;
}

export interface DocRow {
  in_management_scope?: boolean;
  id: string;
  material: string;
  title: string;
  file_name: string | null;
  byte_size: number | null;
  content_hash: string;
  status: string;
  created_at: string;
  ingest_note: string | null;
  chunk_count: number;
  embedded_chunk_count: number;
  first_chunk_id: string | null;
  index_version: number;
  /** 上传者显示名；`uploaded_by` 为 NULL（阶段 1–3 历史数据）时是 null */
  uploaded_by_name: string | null;
  /** 由知识沉淀确认生成的文档所对应的知识条目 id；用户直接上传的材料为 null */
  knowledge_entry_id: string | null;
  /** 原件相对仓库根的路径。只在服务端内部使用，不进 DocumentSummary。 */
  source_path: string | null;
}

/**
 * 选择列。chunk_count 与 embedded_chunk_count 都用相关子查询现算，不落成
 * documents 的列：落列就要在"插入块 / 删除块 / 重跑索引 / 建向量"四处同步维护，
 * 漏一处就长期不一致；而单实验室的库只有几百份文档、几千个块，现算的开销可忽略。
 *
 * ⚠️ 注意：这里有一个占位符 `?`（向量模型标识），它在 SELECT 列表里，
 * 位置排在 WHERE、ORDER BY、LIMIT 的参数【之前】。调用方拼参数数组时
 * 必须把 model 放第一个，否则参数会整体错位 —— 这类错位不会报错，
 * 只会返回看似正常但完全不对的数据。
 */
const COLUMNS = `d.id, d.material, d.title, d.file_name, d.byte_size, d.content_hash,
  d.status, d.created_at, d.ingest_note, d.source_path, d.index_version,
  (SELECT COUNT(*) FROM doc_chunks c WHERE c.doc_id = d.id) AS chunk_count,
  (SELECT COUNT(*) FROM doc_chunks c2 JOIN chunk_embeddings e ON e.chunk_id = c2.id
    WHERE c2.doc_id = d.id AND e.model = ?) AS embedded_chunk_count,
  (SELECT c3.id FROM doc_chunks c3 WHERE c3.doc_id = d.id ORDER BY c3.ordinal LIMIT 1) AS first_chunk_id,
  (SELECT u.display_name FROM users u WHERE u.id = d.uploaded_by) AS uploaded_by_name,
  (SELECT ke.id FROM knowledge_entries ke WHERE ke.document_id = d.id LIMIT 1) AS knowledge_entry_id`;

export function toSummary(row: DocRow): DocumentSummary {
  return {
    id: row.id,
    material: row.material as Material,
    title: row.title,
    ...(row.in_management_scope !== undefined && {inManagementScope: row.in_management_scope}),
    fileName: row.file_name,
    byteSize: row.byte_size,
    contentHash: row.content_hash,
    status: row.status as DocumentStatus,
    chunkCount: row.chunk_count,
    embeddedChunkCount: row.embedded_chunk_count,
    ingestNote: row.ingest_note,
    createdAt: row.created_at,
    firstChunkId: row.first_chunk_id,
    indexVersion: row.index_version,
    uploadedByName: row.uploaded_by_name,
    knowledgeEntryId: row.knowledge_entry_id,
  };
}

function summaryColumns(db: Db): string {
  return db instanceof PgDatabase
    ? COLUMNS + ', d.workspace_id=knowpilot.current_workspace_id() AS in_management_scope'
    : COLUMNS;
}

export async function getDocumentSummary(db: Db, id: string, model: string): Promise<DocumentSummary | null> {
  const row = (await db
    .prepare(`SELECT ${summaryColumns(db)} FROM documents d WHERE d.id = ?`)
    .get(model, id)) as unknown as DocRow | undefined;
  return row === undefined ? null : toSummary(row);
}

export async function listDocuments(
  db: Db,
  limit: number,
  model: string,
  material?: Material,
  failedOnly = false,
  offset = 0,
): Promise<DocumentSummary[]> {
  // 材料过滤放在 SQL 里而不是取回来再筛：筛在前端就意味着"先取最近 limit 条再过滤"，
  // 当某个类型的文档恰好都不在最近 limit 条里时，那个页面会显示成空的 ——
  // 明明有数据却看不到，且没有任何迹象提示是被截断了。
  const filters = [...(material ? ['d.material = ?'] : []), ...(failedOnly ? ["d.status = 'failed'"] : [])];
  const where = filters.length ? 'WHERE ' + filters.join(' AND ') : '';
  // 参数顺序 = SQL 里占位符出现的顺序：SELECT 里的 model → WHERE 的 material → LIMIT
  const params: (string | number)[] =
    material !== undefined ? [model, material, limit] : [model, limit];
  const matching = `SELECT d.* FROM documents d ${where}`;
  const available = db instanceof PgDatabase ? distinctDocumentRows(matching) : matching;
  const rows = (await db
    .prepare(`SELECT ${summaryColumns(db)} FROM (${available}) d ORDER BY d.created_at DESC,d.id LIMIT ? OFFSET ?`)
    .all(...params, offset)) as unknown as DocRow[];
  return rows.map(toSummary);
}

/**
 * 按标题 / 原文件名给命令面板找文档（O10）。
 *
 * 【为什么是独立的一条轻量查询，而不是 `listDocuments` 后再筛】
 *   面板每敲几个字就要问一次。`listDocuments` 的 SELECT 里带着两个
 *   `COUNT(*)` 相关子查询（块数、向量数），把全库算一遍只为取前 5 行标题
 *   是不必要的；这里只取面板要显示的几列。
 *
 * 【为什么标题与外文件名都匹配】用户记住的可能是解析后的标题，也可能是
 *   上传时那个 `xxx-终稿.pdf`。只匹配一处会漏掉另一半人的记忆。
 */
export interface DocumentTitleHit {
  id: string;
  material: Material;
  title: string;
  firstChunkId: string | null;
}

export async function searchDocumentTitles(
  db: Db,
  keyword: string,
  limit: number,
  material?: Material,
  documentId?: string,
): Promise<DocumentTitleHit[]> {
  // 转义规则与 submissions/repo.ts 同源：`%` / `_` / `\` 不转义就会把
  // "100%_实验" 变成通配符。
  const like = `%${keyword.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
  const filters = [
    material === undefined ? '' : 'AND d.material = ?',
    documentId === undefined ? '' : 'AND d.id = ?',
  ].join(' ');
  const params = [material, documentId].filter((value) => value !== undefined);
  const matching = `SELECT d.* FROM documents d WHERE (d.title LIKE ? ESCAPE '\\' OR d.file_name LIKE ? ESCAPE '\\') ${filters}`;
  const available = db instanceof PgDatabase ? distinctDocumentRows(matching) : matching;
  const rows = (await db
    .prepare(
      `SELECT d.id, d.material, d.title,
        (SELECT c.id FROM doc_chunks c WHERE c.doc_id = d.id ORDER BY c.ordinal LIMIT 1) AS first_chunk_id
        FROM (${available}) d
        ORDER BY d.created_at DESC LIMIT ?`,
    )
    .all(like, like, ...params, limit)) as unknown as {
    id: string;
    material: string;
    title: string;
    first_chunk_id: string | null;
  }[];
  return rows.map((row) => ({
    id: row.id,
    material: row.material as Material,
    title: row.title,
    firstChunkId: row.first_chunk_id,
  }));
}

/**
 * 某个人上传的资料（首页「我的动态」用）。
 *
 * 【为什么不用 scopePredicate】文档的**读**是共享的：`listDocuments` 刻意不按归属
 *   过滤，因为大家都要找得到同一批资料。这里问的是另一个问题 ——
 *   "我做过什么"，所以是严格的 `uploaded_by = 我`，不含公共历史数据（那些是 NULL）。
 *   两个问题不能共用一个谓词，否则首页会把"大家的历史资料"算成"我的动态"。
 */
export async function listDocumentsByUploader(
  db: Db,
  userId: string,
  limit: number,
  model: string,
): Promise<DocumentSummary[]> {
  const rows = (await db
    .prepare(
      `SELECT ${COLUMNS} FROM documents d
        WHERE d.uploaded_by = ? ORDER BY d.created_at DESC LIMIT ?`,
    )
    .all(model, userId, limit)) as unknown as DocRow[];
  return rows.map(toSummary);
}

export async function findByContentHash(db: Db, hash: string, model: string): Promise<DocRow | undefined> {
  // Shared/granted files can be readable here even when the caller cannot maintain them.
  const ownerScope = db instanceof PgDatabase ? `AND d.workspace_id=knowpilot.current_workspace_id()
    AND d.uploaded_by=knowpilot.current_user_id()
    AND (NOT knowpilot.can_edit_source(d.id) OR EXISTS (
      SELECT 1 FROM platform_sources s WHERE s.id=d.id AND s.state IN ('draft','published')
    ))
    AND (d.source_path IS NOT NULL OR d.status<>'ready' OR NOT EXISTS (
      SELECT 1 FROM source_versions v WHERE v.source_id=d.id AND v.metadata->>'origin' IN ('saved-method','converted-knowledge')
    ))` : '';
  return (await db
    .prepare(`SELECT ${COLUMNS} FROM documents d WHERE d.content_hash = ? ${ownerScope}
      ORDER BY CASE d.status WHEN 'ready' THEN 0 WHEN 'uploaded' THEN 1 ELSE 2 END, d.created_at, d.id LIMIT 1`)
    .get(model, hash)) as unknown as DocRow | undefined;
}

export async function findById(db: Db, id: string, model: string): Promise<DocRow | undefined> {
  return (await db
    .prepare(`SELECT ${COLUMNS} FROM documents d WHERE d.id = ?`)
    .get(model, id)) as unknown as DocRow | undefined;
}

/** 恢复检查点时要用的块+文档元数据（不包含任何回答正文）。 */
export interface ChunkEvidenceRow {
  chunkId: string;
  documentId: string;
  documentTitle: string;
  material: Material;
  page: number | null;
  sectionPath: string[];
  text: string;
  indexVersion: number;
}

/**
 * 按块 id 读回"重建证据所需的全部元数据"。
 * 检查点只存 chunkId+版本；恢复时用这个函数从库里重读原文与标题/页码/章节。
 */
export async function loadChunkEvidenceRows(db: Db, ids: readonly string[]): Promise<Map<string, ChunkEvidenceRow>> {
  if (ids.length === 0) return new Map();
  const unique = [...new Set(ids)];
  const placeholders = unique.map(() => '?').join(', ');
  const rows = (await db
    .prepare(
      `SELECT c.id AS chunk_id, c.doc_id, c.text, c.page, c.section_path,
              d.title, d.material, d.index_version
         FROM doc_chunks c JOIN documents d ON d.id = c.doc_id
        WHERE c.id IN (${placeholders})`,
    )
    .all(...unique)) as unknown as {
    chunk_id: string;
    doc_id: string;
    text: string;
    page: number | null;
    section_path: string | null;
    title: string;
    material: string;
    index_version: number;
  }[];
  const out = new Map<string, ChunkEvidenceRow>();
  const access=new Map<string,boolean>();
  for (const row of rows) {
    if(!access.has(row.doc_id))access.set(row.doc_id,await chunkSourceReadable(db,row.doc_id));
    if(!access.get(row.doc_id))continue;
    out.set(row.chunk_id, {
      chunkId: row.chunk_id,
      documentId: row.doc_id,
      documentTitle: row.title,
      material: row.material as Material,
      page: row.page,
      sectionPath: parseSectionPath(row.section_path),
      text: row.text,
      indexVersion: row.index_version,
    });
  }
  return out;
}

/**
 * 解析 `section_path` 列（JSON 数组字符串）。
 *
 * 放在这里而不是各调用处各写一份：它是**列的表示法**，和 snake_case → camelCase
 * 的转换属于同一类事，都该止步于本文件。
 *
 * 坏数据返回空数组而不是抛错：章节路径只是锦上添花，历史数据或人工改库
 * 可能留下坏 JSON，不值得为它让整个请求失败。
 */
export function parseSectionPath(raw: string | null): string[] {
  if (raw === null || raw === '') return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((x): x is string => typeof x === 'string');
  } catch {
    return [];
  }
}

interface ChunkContextRow {
  id: string;
  doc_id: string;
  ordinal: number;
  text: string;
  page: number | null;
  section_path: string | null;
  title: string;
  material: string;
  file_name: string | null;
  index_version: number;
}

interface SiblingRow {
  id: string;
  ordinal: number;
  text: string;
  page: number | null;
  section_path: string | null;
}

/**
 * 取一个块 + 它所在文档 + 同页的邻居块。问答的「查看原文」用它。
 *
 * 为什么必须带同页邻居：只给被引的那一块，用户看到的是一个孤立片段，
 * 没法确认"它的上下文是不是这个意思"——而核对上下文正是点进原文的全部目的。
 * 无页码按本节扩展，长节限25块且包含命中块。历史只读当时留存片段，不混入新版本。
 */
export async function getChunkContext(db: Db, chunkId: string): Promise<ChunkContextResponse | null> {
  const current = (await db
    .prepare(
      `SELECT c.id, c.doc_id, c.ordinal, c.text, c.page, c.section_path,
              d.title, d.material, d.file_name, d.index_version
       FROM doc_chunks c JOIN documents d ON d.id = c.doc_id
       WHERE c.id = ?`,
    )
    .get(chunkId)) as unknown as ChunkContextRow | undefined;
  const archive = current === undefined
    ? (await db.prepare(
        `SELECT id, doc_id, ordinal, text, page, section_path,
                doc_title AS title, material, file_name, index_version
           FROM archived_doc_chunks WHERE id = ?`,
      ).get(chunkId)) as ChunkContextRow | undefined
    : undefined;
  const row = current ?? archive;
  if (row === undefined || !await chunkSourceReadable(db,row.doc_id,archive)) return null;

  const toView = (r: SiblingRow | ChunkContextRow): ChunkView => ({
    id: r.id,
    ordinal: r.ordinal,
    text: r.text,
    page: r.page,
    sectionPath: parseSectionPath(r.section_path),
  });

  let siblings:SiblingRow[];let readingContext:NonNullable<ChunkContextResponse['readingContext']>;
  if(archive!==undefined){siblings=[row];readingContext={scope:'archived',complete:false,totalChunks:1};}
  else if(row.page!==null){
    siblings=(await db.prepare(
          `SELECT id, ordinal, text, page, section_path FROM doc_chunks
           WHERE doc_id = ? AND page = ? ORDER BY ordinal`,
        ).all(row.doc_id, row.page)) as unknown as SiblingRow[];
    readingContext={scope:'page',complete:true,totalChunks:siblings.length};
  }else{
    const path=row.section_path??'[]';
    const total=await db.prepare("SELECT count(*) AS n FROM doc_chunks WHERE doc_id=? AND coalesce(section_path,'[]')=?").get(row.doc_id,path) as {n:number};
    siblings=(await db.prepare("SELECT id,ordinal,text,page,section_path FROM doc_chunks WHERE doc_id=? AND coalesce(section_path,'[]')=? ORDER BY abs(ordinal-?),ordinal LIMIT 25").all(row.doc_id,path,row.ordinal)) as unknown as SiblingRow[];
    siblings.sort((a,b)=>a.ordinal-b.ordinal);readingContext={scope:path==='[]'?'nearby':'section',complete:siblings.length===total.n,totalChunks:total.n};
  }

  return {
    sourceVersion: String(row.index_version),
    ...(archive !== undefined ? { archivedIndexVersion: archive.index_version } : {}),
    document: {
      id: row.doc_id,
      title: row.title,
      material: row.material as Material,
      fileName: row.file_name,
    },
    chunk: toView(row),
    readingContext,
    siblings: siblings.map(toView),
  };
}

/** 下载原件需要的字段。`sourcePath` 只在服务端内部使用，不进 HTTP 响应体。 */
export interface DocumentFileRow {
  id: string;
  indexVersion: number;
  title: string;
  fileName: string | null;
  material: string;
  sourcePath: string | null;
}

export async function getDocumentFile(db: Db, id: string): Promise<DocumentFileRow | null> {
  const row = (await db
    .prepare('SELECT id, title, file_name, material, source_path, index_version FROM documents WHERE id = ?')
    .get(id)) as unknown as
    | { id: string; title: string; file_name: string | null; material: string; source_path: string | null; index_version: number }
    | undefined;
  if (row === undefined) return null;
  return {
    id: row.id,
    indexVersion: row.index_version,
    title: row.title,
    fileName: row.file_name,
    material: row.material,
    sourcePath: row.source_path,
  };
}
