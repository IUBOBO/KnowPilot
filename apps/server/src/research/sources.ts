import { recordContentFingerprint } from "../retrieval/records.ts";
import {
  AppError,
  hasPermission,
  type AuthUser,
  type AskDocumentScopeV1,
} from "@knowpilot/shared";
import type { Db } from "../db/index.ts";
import { findUserById, toAuthUser } from "../auth/users.ts";
import { submissionScope } from "../auth/scope.ts";
import { requireAskScopeDocuments } from "../agent/document-scope.ts";
import { getChunkContext } from "../documents/repo.ts";
import { resolveRecordEvidence } from "../agent/evidence-restore.ts";
import type { Evidence } from "../agent/evidence.ts";
import type { CheckpointRecordRef } from "../agent/task-store.ts";
export type SourceDependency =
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
export function currentUser(db: Db, owner: string): AuthUser {
  const row = findUserById(db, owner);
  if (!row || row.status !== "active")
    throw new AppError("permission_denied", "账号状态变化，请重新登录。");
  const user = toAuthUser(row);
  if (!hasPermission(user.role, "chat.use"))
    throw new AppError("permission_denied", "当前账号没有智能问答权限。");
  return user;
}
export function dependencyOf(e: Evidence): SourceDependency {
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
export function sourceValid(
  db: Db,
  user: AuthUser,
  dep: SourceDependency,
  codeRoots: readonly string[] = [],
): boolean {
  if (dep.kind === "document") {
    if (!hasPermission(user.role, "knowledge.read")) return false;
    const row = db
      .prepare(
        "SELECT d.id,d.index_version,c.doc_id FROM documents d JOIN doc_chunks c ON c.doc_id=d.id WHERE c.id=? AND d.id=? AND d.status='ready'",
      )
      .get(dep.chunkId, dep.documentId) as
      { index_version: number } | undefined;
    return !!row && String(row.index_version) === dep.sourceVersion;
  }
  const restored = resolveRecordEvidence({
    db,
    user,
    scope: submissionScope(user),
    codeRoots,
    refs: [dep],
    queryTime: new Date().toISOString(),
  }).records[0];
  return (
    restored !== undefined &&
    (dep.fingerprint === undefined ||
      recordContentFingerprint(restored.recordTitle, restored.fields) ===
        dep.fingerprint)
  );
}
export function validEvidence(
  db: Db,
  user: AuthUser,
  entries: readonly Evidence[],
  scope?: AskDocumentScopeV1,
  codeRoots: readonly string[] = [],
): Evidence[] {
  const allowed = scope ? requireAskScopeDocuments(db, user, scope) : undefined;
  return entries
    .filter(
      (e) =>
        (e.kind !== "document" || !allowed || allowed.has(e.documentId)) &&
        sourceValid(db, user, dependencyOf(e), codeRoots),
    )
    .map((e) => {
      // Read source again rather than trusting retained tool output or a checkpoint's text.
      if (e.kind === "document")
        return { ...e, text: getChunkContext(db, e.chunkId)!.chunk.text };
      const restored = resolveRecordEvidence({
        db,
        user,
        scope: submissionScope(user),
        codeRoots,
        refs: [
          dependencyOf(e) as Extract<SourceDependency, { kind: "record" }>,
        ],
        queryTime: new Date().toISOString(),
      }).records[0]!;
      return { ...e, fields: restored.fields };
    });
}
