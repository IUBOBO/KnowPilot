import { researchInputsCurrent, type RunInputs } from '../research/provenance.ts';
import { everyAsync } from '../db/async-collections.ts';
import { cursorColumn } from '../db/dialect.ts';
import { withWriteTransaction } from '../db/index.ts';
import { randomUUID } from 'node:crypto';
import {
  AppError, NOTE_RUN_LIMIT, RECORD_TYPES,
  type AuthUser, type CreateResearchNote, type EvidenceLocator, type NoteRunInput, type NoteRunMode,
  type ResearchNoteSummary, type TraceCitationRef, type TraceRecordEvidence, type UpdateResearchNote,
} from '@knowpilot/shared';
import type { Db } from '../db/index.ts';

interface NoteRow {
  id: string;
  title: string;
  body: string;
  tags_json: string;
  revision: number;
  created_at: string;
  updated_at: string;
}

export interface StoredNoteSource {
  citationId: string;
  locator: EvidenceLocator | null;
  recordFingerprint?: string;
}

export interface StoredNote extends ResearchNoteSummary {
  body: string;
  runs: readonly (NoteRunInput & { sources: readonly StoredNoteSource[] })[];
}

function summary(row: Omit<NoteRow, 'body'>): ResearchNoteSummary {
  return { id: row.id, title: row.title, tags: JSON.parse(row.tags_json) as string[],
    revision: row.revision, createdAt: row.created_at, updatedAt: row.updated_at };
}

export async function listResearchNotes(db: Db, user: AuthUser, query: string, limit: number, offset: number) {
  const rows = (await db.prepare(`
    SELECT id,title,tags_json,revision,created_at,updated_at FROM research_notes
     WHERE owner_id = ? AND (
      ? = '' OR instr(lower(title), lower(?)) > 0 OR instr(lower(body), lower(?)) > 0 OR
      EXISTS (SELECT 1 FROM json_each(tags_json) WHERE instr(lower(value), lower(?)) > 0)
     ) ORDER BY updated_at DESC, id LIMIT ? OFFSET ?`)
    .all(user.id, query, query, query, query, limit + 1, offset)) as Omit<NoteRow, 'body'>[];
  const page = rows.slice(0, limit);
  const links = await db.prepare(`
    SELECT n.note_id,r.id,r.owner_id,r.topic_id,r.updated_at,r.projection_json,r.evidence_json
    FROM research_note_runs n JOIN research_runs r ON r.id=n.run_id
    WHERE n.note_id IN (SELECT value FROM json_each(?))`)
    .all(JSON.stringify(page.map(row => row.id))) as unknown as (RunInputs & {note_id:string})[];
  const items = [];
  for (const row of page) {
    const current = await everyAsync(links.filter(link => link.note_id === row.id), run => researchInputsCurrent(db, user, run));
    if (current) items.push(summary(row));
    else if (!query) items.push({...summary(row), title: '研究笔记来源核对', tags: []});
  }
  return { items, nextOffset: rows.length > limit ? offset + limit : null };
}

async function requireOwned(db: Db, owner: string, id: string): Promise<NoteRow> {
  const row = (await db.prepare('SELECT * FROM research_notes WHERE id=? AND owner_id=?').get(id, owner)) as NoteRow | undefined;
  if (row === undefined) throw new AppError('not_found', '没有这条笔记。');
  return row;
}

export async function readResearchNote(db: Db, owner: string, id: string): Promise<StoredNote> {
  const row = (await requireOwned(db, owner, id));
  const runs = (await db.prepare(`SELECT run_id,mode FROM research_note_runs WHERE note_id=? ORDER BY ${cursorColumn(db)}`)
    .all(id)) as { run_id: string; mode: NoteRunMode }[];
  const sources = (await db.prepare(`SELECT run_id,citation_id,locator_json FROM research_note_sources WHERE note_id=? ORDER BY ${cursorColumn(db)}`)
    .all(id)) as { run_id: string; citation_id: string; locator_json: string | null }[];
  return { ...summary(row), body: row.body,
    runs: runs.map((run) => ({ runId: run.run_id, mode: run.mode, sources: sources
      .filter((source) => source.run_id === run.run_id)
      .map((source) => {
        if (source.locator_json === null) return { citationId: source.citation_id, locator: null };
        const { recordFingerprint, ...locator } = JSON.parse(source.locator_json) as EvidenceLocator & { recordFingerprint?: string };
        return { citationId: source.citation_id, locator,
          ...(recordFingerprint === undefined ? {} : { recordFingerprint }) };
      }) })) };
}

async function transaction<T>(db: Db, work: () => T): Promise<T> {
  return await withWriteTransaction(db, async () => {
    const value = work();

    return value;
  });
}

function locatorFor(citation: TraceCitationRef, records: readonly TraceRecordEvidence[]): EvidenceLocator | null {
  const version = citation.sourceVersion;
  if (typeof version !== 'string' || version === '') return null;
  if (citation.source) return { kind: 'knowledge', source: citation.source, sourceVersion: version };
  if (citation.chunkId && citation.documentId) {
    return { kind: 'document', chunkId: citation.chunkId, documentId: citation.documentId, sourceVersion: version };
  }
  if (!citation.recordId) return null;
  const matching = new Set(records.filter((record) => record.recordId === citation.recordId).map((record) => record.recordType));
  const type = citation.recordType ?? (matching.size === 1 ? [...matching][0] : undefined);
  const recordType = RECORD_TYPES.find((item) => item === type);
  return recordType === undefined ? null : { kind: 'record', recordId: citation.recordId, recordType, sourceVersion: version };
}

export async function readOwnedAskQuestion(db: Db, owner: string, runId: string): Promise<string | undefined> {
  return (await db.prepare('SELECT question FROM ask_records WHERE run_id = ? AND user_id = ?').get(runId, owner))?.question as string | undefined;
}

export async function readAskNoteSources(db: Db, owner: string, runId: string): Promise<StoredNoteSource[]> {
  const row = (await db.prepare('SELECT citation_map_json,record_evidence_json FROM ask_run_traces WHERE run_id=? AND user_id=?')
    .get(runId, owner)) as { citation_map_json: string; record_evidence_json: string } | undefined;
  if (row === undefined) return [];
  const citations = JSON.parse(row.citation_map_json) as TraceCitationRef[];
  const records = JSON.parse(row.record_evidence_json) as TraceRecordEvidence[];
  return citations.map((citation) => ({
    citationId: citation.id, locator: locatorFor(citation, records),
    ...(citation.recordFingerprint === undefined ? {} : { recordFingerprint: citation.recordFingerprint }),
  }));
}

async function appendRuns(db: Db, owner: string, noteId: string, runs: readonly NoteRunInput[]) {
  if (runs.length === 0) return;
  const stored = (await db.prepare('SELECT run_id FROM research_note_runs WHERE note_id=?').all(noteId));
  const existing = new Set(stored.map((row) => row.run_id));
  const requested = runs.filter((run) => !existing.has(run.runId));
  if (existing.size + requested.length > NOTE_RUN_LIMIT) throw new AppError('invalid_argument', '此笔记关联的问答轮次已达上限。');
  const addRun = db.prepare('INSERT INTO research_note_runs(note_id,run_id,mode) VALUES(?,?,?)');
  const addSource = db.prepare('INSERT INTO research_note_sources(note_id,run_id,citation_id,locator_json) VALUES(?,?,?,?)');
  for (const run of requested) {
    if ((await readOwnedAskQuestion(db, owner, run.runId)) === undefined) throw new AppError('not_found', '无法关联这次问答。');
    (await addRun.run(noteId, run.runId, run.mode));
    for (const { citationId, locator, recordFingerprint } of (await readAskNoteSources(db, owner, run.runId))) {
      (await addSource.run(noteId, run.runId, citationId, locator === null ? null : JSON.stringify({
        ...locator, recordFingerprint,
      })));
    }
  }
}

function assertRevision(row: NoteRow, revision: number) {
  if (row.revision !== revision) throw new AppError('invalid_argument', '笔记已有更新。请重新打开后再保存或删除。', { httpStatus: 409 });
}

export async function createResearchNote(db: Db, owner: string, input: CreateResearchNote) {
  const id = randomUUID();
  const now = new Date().toISOString();
  (await transaction(db, async () => {
    (await db.prepare('INSERT INTO research_notes(id,owner_id,title,body,tags_json,created_at,updated_at) VALUES(?,?,?,?,?,?,?)')
      .run(id, owner, input.title, input.body, JSON.stringify(input.tags), now, now));
    (await appendRuns(db, owner, id, input.runs ?? []));
  }));
  return (await readResearchNote(db, owner, id));
}

export async function updateResearchNote(db: Db, owner: string, id: string, input: UpdateResearchNote) {
  (await transaction(db, async () => {
    assertRevision((await requireOwned(db, owner, id)), input.revision);
    (await db.prepare('UPDATE research_notes SET title=?,body=?,tags_json=?,updated_at=?,revision=revision+1 WHERE id=? AND owner_id=?')
      .run(input.title, input.body, JSON.stringify(input.tags), new Date().toISOString(), id, owner));
    (await appendRuns(db, owner, id, input.appendRuns ?? []));
  }));
  return (await readResearchNote(db, owner, id));
}

export async function deleteResearchNote(db: Db, owner: string, id: string, revision: number) {
  (await transaction(db, async () => {
    assertRevision((await requireOwned(db, owner, id)), revision);
    (await db.prepare('DELETE FROM research_notes WHERE id=? AND owner_id=?').run(id, owner));
  }));
}
