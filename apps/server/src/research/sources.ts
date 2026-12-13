import { filterAsync } from '../db/async-collections.ts';
import { recordContentFingerprint } from "../retrieval/records.ts";
import {
  AppError,
  hasPermission,
  type AuthUser,
  type AskDocumentScopeV1,
  type SourceRefV2,
} from "@knowpilot/shared";
import type { Db } from "../db/index.ts";
import { findUserById, toAuthUser } from "../auth/users.ts";
import { PgDatabase } from '../db/pg-database.ts';
import { PgWorkspaceAccessStore } from '../workspaces/postgres-store.ts';
import { revalidateWorkspaceContext } from '../workspaces/context.ts';
import { submissionScope } from "../auth/scope.ts";
import { requireAskScopeDocuments } from "../agent/document-scope.ts";
import { chunkSourceReadable,getChunkContext } from "../documents/repo.ts";
import { resolveRecordEvidence } from "../agent/evidence-restore.ts";
import type { Evidence } from "../agent/evidence.ts";
import type { CheckpointRecordRef } from "../agent/task-store.ts";
import { readResearchSource } from '../agent/knowledge-sources.ts';
import { restoreRagBundle } from '../agent/rag-knowledge.ts';
import { snapshotBundle } from '../retrieval/run-state.ts';
import type { AppConfig } from '../config.ts';
export type SourceDependency =
  | { kind: 'memory'; topicId: string; memoryId: string; revision: number }
  | { kind: 'knowledge'; source: SourceRefV2; sourceVersion: string }
  | {
      kind: "document";
      documentId: string;
      chunkId: string;
      sourceVersion: string;
    }
  | {
      kind: "record";
      recordType: CheckpointRecordRef["recordType"];
      fingerprint?: string;
      recordId: string;
      sourceVersion: string;
    };
export async function currentUser(db: Db, owner: string): Promise<AuthUser> {
  const row = (await findUserById(db, owner));
  if (!row || row.status !== "active")
    throw new AppError("permission_denied", "账号状态变化，请重新登录。");
  let user = toAuthUser(row);
  if(db instanceof PgDatabase){
    const context=db.postgres.identity();
    if(!context||context.userId!==owner)throw new AppError('permission_denied','科研任务缺少有效课题组身份。');
    await revalidateWorkspaceContext(context,new PgWorkspaceAccessStore(db.postgres));
    user={...user,role:context.role};
  }
  if (!hasPermission(user.role, "chat.use"))
    throw new AppError("permission_denied", "当前账号没有智能问答权限。");
  return user;
}
export function dependencyOf(e: Evidence): SourceDependency {
  if (e.kind === 'knowledge') return { kind: 'knowledge', source: e.source, sourceVersion: e.sourceVersion };
  return e.kind === "document"
    ? {
        kind: "document",
        documentId: e.documentId,
        chunkId: e.chunkId,
        sourceVersion: e.sourceVersion,
      }
    : {
        kind: "record",
        recordType: e.recordType,
        fingerprint: recordContentFingerprint(e.recordTitle, e.fields),
        recordId: e.recordId,
        sourceVersion: e.sourceVersion,
      };
}
export async function sourceValid(
  db: Db,
  user: AuthUser,
  dep: SourceDependency,
  codeRoots: readonly string[] = [],
): Promise<boolean> {
  if (dep.kind === 'memory') {
    return !!await db.prepare(
      'SELECT 1 FROM research_memories WHERE id=? AND topic_id=? AND owner_id=? AND revision=? AND disabled=0',
    ).get(dep.memoryId, dep.topicId, user.id, dep.revision);
  }
  if (dep.kind === 'knowledge') {
    if (!(db instanceof PgDatabase) || !hasPermission(user.role, 'knowledge.read') || dep.sourceVersion !== dep.source.revision) return false;
    try { await readResearchSource(db, dep.source); return true; } catch { return false; }
  }
  if (dep.kind === "document") {
    if (!hasPermission(user.role, "knowledge.read")) return false;
    const row = (await db
      .prepare(
        "SELECT d.id,d.index_version,c.doc_id FROM documents d JOIN doc_chunks c ON c.doc_id=d.id WHERE c.id=? AND d.id=? AND d.status='ready'",
      )
      .get(dep.chunkId, dep.documentId)) as
      { index_version: number } | undefined;
    return !!row && String(row.index_version) === dep.sourceVersion && await chunkSourceReadable(db,dep.documentId);
  }
  const restored = (await resolveRecordEvidence({
    db,
    user,
    scope: submissionScope(user),
    codeRoots,
    refs: [dep],
    queryTime: new Date().toISOString(),
  })).records[0];
  return (
    restored !== undefined &&
    (dep.fingerprint === undefined ||
      recordContentFingerprint(restored.recordTitle, restored.fields) ===
        dep.fingerprint)
  );
}
export async function validEvidence(
  db: Db,
  user: AuthUser,
  entries: readonly Evidence[],
  scope?: AskDocumentScopeV1,
  config?: AppConfig,
): Promise<Evidence[]> {
  const codeRoots=config?.codeRoots??[];
  const allowed = scope ? (await requireAskScopeDocuments(db, user, scope)) : undefined;
  return (await Promise.all((await filterAsync(entries, async (e) =>
        sourceInDocumentScope(dependencyOf(e), allowed) &&
        (await sourceValid(db, user, dependencyOf(e), codeRoots)),
    ))
    .map(async (e) => {
      // Read source again rather than trusting retained tool output or a checkpoint's text.
      if (e.kind === 'knowledge' && db instanceof PgDatabase) {
        if (e.bundle) {
          if (!config) throw new Error('Missing configuration for restoring evidence ranges');
          const bundle=await restoreRagBundle({db,config},snapshotBundle(e.bundle));
          return {...e,bundle,title:bundle.title,text:bundle.text,originalChars:bundle.text.length};
        }
        const read = await readResearchSource(db, e.source);
        const { material: _oldMaterial, ...stored } = e;
        return { ...stored, title: read.title, text: read.text, originalChars: read.text.length, ...(read.material ? { material: read.material } : {}) };
      }
      if (e.kind === "document")
        return { ...e, text: (await getChunkContext(db, e.chunkId))!.chunk.text };
      const restored = (await resolveRecordEvidence({
        db,
        user,
        scope: submissionScope(user),
        codeRoots,
        refs: [
          dependencyOf(e) as Extract<SourceDependency, { kind: "record" }>,
        ],
        queryTime: new Date().toISOString(),
      })).records[0]!;
      return { ...e, fields: restored.fields };
    })));
}

export function sourceInDocumentScope(dep: SourceDependency, allowed: ReadonlySet<string> | undefined): boolean {
  return allowed === undefined || dep.kind === 'memory' || (dep.kind === 'document' ? allowed.has(dep.documentId)
    : dep.kind === 'knowledge' && dep.source.kind === 'document' && allowed.has(dep.source.sourceId));
}
