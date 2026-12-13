import {listQuestionWatches} from '../chat/question-watches.ts';
import {hasPermission, type AuthUser, type MaterialReviewItem} from '@knowpilot/shared';
import type {Db} from '../db/index.ts';
import {PgDatabase} from '../db/pg-database.ts';
import {historyDependenciesReadable} from '../retrieval/history-dependencies.ts';

import {listMaterialReviewEntries} from '../knowledge/repo.ts';
import {presentKnowledgeEntry} from '../knowledge/drafts.ts';

export async function materialReviews(db:Db, user:AuthUser):Promise<MaterialReviewItem[]> {
  const entries = await listMaterialReviewEntries(db,user.id,hasPermission(user.role,'knowledge.submit'),hasPermission(user.role,'knowledge.review'));
  const items:MaterialReviewItem[] = [];
  for (const entry of entries) {
    const {title} = await presentKnowledgeEntry(entry,user,db);
    items.push({kind:entry.status==='proposed'?'draft':'conflict',id:entry.id,title,createdAt:entry.observedAt});
  }
  if (db instanceof PgDatabase) {
    if(hasPermission(user.role,'chat.use')) {
      for(const watch of await listQuestionWatches(db,{unread:true})){
        items.push({kind:'watch',id:watch.id,turnId:watch.turnId,historyKind:watch.historyKind,title:watch.question,createdAt:watch.answeredAt!,
          description:'新依据 · '+watch.sourceTitle});
      }
    }
    const objections = await db.postgres.query<{id:string;sourceId:string;revision:number;currentRevision:number;title:string;createdAt:string;description:string}>(`
      SELECT o.id,o.source_id AS "sourceId",o.revision,s.current_revision AS "currentRevision",s.title,o.created_at AS "createdAt",o.reason AS description
      FROM source_objections o JOIN platform_sources s ON s.id=o.source_id
      WHERE o.resolved_at IS NULL AND s.state='published' AND s.owner_id=$1`,[user.id]);
    for (const {revision,currentRevision,...item} of objections) {
      if (revision!==currentRevision && !await historyDependenciesReadable(db,item.sourceId,String(currentRevision))) continue;
      if (await historyDependenciesReadable(db,item.sourceId,String(revision))) items.push({kind:'objection',...item});
    }
    if (hasPermission(user.role,'material.upload')) {
      const pending = await db.postgres.query<{id:string;sourceId:string;title:string;createdAt:string;state:string}>(`
        SELECT r.id,d.id AS "sourceId",d.title,r.updated_at AS "createdAt",r.progress->>'state' AS state
        FROM document_ingest_jobs j JOIN document_parse_requests r ON j.rag_request_id=r.id
          JOIN documents d ON d.id=r.document_id
        WHERE r.owner_id=$1 AND NOT r.cancel_requested AND j.status='COMPLETED'
          AND r.progress->>'state' IN ('preview_ready','needs_review')
          AND (d.uploaded_by=$1 OR knowpilot.can_edit_source(d.id))
          AND NOT EXISTS (SELECT 1 FROM document_deletion_requests del WHERE del.document_id=d.id)`,[user.id]);
      items.push(...pending.map(({state,...row})=>({kind:'parse' as const,...row,
        description:state==='preview_ready'?'解析预览已就绪，等待确认入库。':'解析结果需要核对。'})));
    }
  }
  return items.sort((a,b)=> b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id));
}
