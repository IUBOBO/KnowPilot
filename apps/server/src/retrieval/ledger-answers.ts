import {
  AppError, PATENT_FILTERS, PATENT_FILTER_LABELS, PERSON_STATUS_LABELS,
  SUBMISSION_STATUSES, SUBMISSION_STATUS_LABELS,
  type AuthUser, type KnowledgeAnswer, type PersonStatus, type RetrievalRecordType, type SourceRefV2,
} from '@knowpilot/shared';
import {countAnswerOperation} from '../knowledge/answer-operations.ts';
import type { PgDatabase } from '../db/pg-database.ts';
import { queryLedger, recordContentFingerprint, renderRecordBody, type RecordEvidenceInput } from './records.ts';
import { revalidateWorkspaceContext } from '../workspaces/context.ts';
import { PgWorkspaceAccessStore } from '../workspaces/postgres-store.ts';

type LedgerQuery = Parameters<typeof queryLedger>[1];
type RecordRef = Extract<SourceRefV2, { kind: 'record' }>;
const kinds: readonly [RetrievalRecordType, RegExp][] = [
  ['M-SUBMIT', /投稿|稿件|外审|拒稿|修回|返修|撤稿/u],
  ['M-PATENT', /专利/u],
  ['M-THESIS', /大论文|学位论文|毕业论文/u],
  ['M-PERSON', /人员档案|成员名单|人员名单|人员台账/u],
];
const sourceNames = { 'M-SUBMIT':'投稿台账', 'M-PATENT':'专利台账', 'M-THESIS':'大论文台账', 'M-PERSON':'人员档案' } as const;

function byKind(type: RetrievalRecordType, text: string, options: {keyword?:string; recordId?:string; year?:number}): LedgerQuery {
  const common = { keyword: undefined, ...options, limit: 5, offset: 0 };
  if (type === 'M-SUBMIT') {
    const status = SUBMISSION_STATUSES.find(s => text.includes(SUBMISSION_STATUS_LABELS[s]));
    return { ...common, type, status };
  }
  if (type === 'M-PATENT') {
    const filter = PATENT_FILTERS.find(f => f !== 'all' && text.includes(PATENT_FILTER_LABELS[f])) ?? 'all';
    return { ...common, type, filter };
  }
  if (type === 'M-PERSON') {
    const status = (Object.keys(PERSON_STATUS_LABELS) as PersonStatus[]).find(s => text.includes(PERSON_STATUS_LABELS[s]));
    return { ...common, type, ...(status && {status}) };
  }
  return { ...common, type };
}

/** Keep the recognized filters explicit in the answer. Unknown prose is never a SQL predicate. */
export function ledgerQuestion(text: string, now = new Date()): LedgerQuery[] {
  const wantsDocument = /流程|制度|办法|方法|要求|指南|手册|模板|如何|怎么/u.test(text);
  if (wantsDocument && !/台账|记录|名单|状态|进度|轮次|稿件|目前|当前|今年|去年|投稿号|专利号/u.test(text)) return [];
  const quoted = /[《“「"]([^》”」"\n]{1,120})[》”」"]/u.exec(text)?.[1]?.trim();
  const identifier = /(?:稿件|投稿号|专利号|稿号|编号)\s*[：:#]?\s*([A-Za-z0-9][A-Za-z0-9._/-]{1,99})/u.exec(text)?.[1]
    ?? /\b([A-Za-z][A-Za-z0-9_-]{1,60})\s*的?(?:投稿|稿件|专利)/u.exec(text)?.[1];
  const person = /(?:^|查一下|请问|查询|查看|查找|关于|列出|看看)([\p{Script=Han}]{2,5})的(?:投稿|稿件|专利|学位论文)/u.exec(text)?.[1];
  const keyword = quoted ?? identifier ?? (person && !/^(?:我们|课题组|实验室|本组|目前|今年|去年|所有|最新|当前|最近|全部|相关)$/u.test(person)?person:undefined);
  const yearText = /\b((?:19|20)\d{2})\s*年?/u.exec(text)?.[1];
  const thisYear = Number(new Intl.DateTimeFormat('en', {year:'numeric', timeZone:'Asia/Shanghai'}).format(now));
  const year = yearText ? Number(yearText) : text.includes('今年') ? thisYear : text.includes('去年') ? thisYear - 1 : undefined;
  return kinds.filter(([, pattern]) => pattern.test(text)).map(([type]) =>
    byKind(type, text, { ...(keyword && {keyword}), ...(year && (type === 'M-SUBMIT' || type === 'M-PATENT') && {year}) }));
}

async function ledgerViewer(db: PgDatabase, viewer?: AuthUser) {
  const identity = db.postgres.identity();
  if (!identity || !viewer || viewer.id !== identity.userId) throw new AppError('permission_denied', '请使用已登录的账号读取台账。');
  await revalidateWorkspaceContext(identity, new PgWorkspaceAccessStore(db.postgres));
  return {user: {...viewer, role: identity.role}, workspaceId: identity.workspaceId};
}

export function ledgerReference(workspaceId: string, type: RetrievalRecordType, row: RecordEvidenceInput): RecordRef {
  if (!row.recordUpdatedAt) throw new AppError('invalid_argument', '此记录缺少可核对的更新时间。');
  return { kind: 'record', workspaceId, sourceId: row.recordId, revision: /\s/u.test(row.recordUpdatedAt)?encodeURIComponent(row.recordUpdatedAt):row.recordUpdatedAt,
    contentHash: recordContentFingerprint(row.recordTitle, row.fields), locator: {recordType:type} };
}

export async function readLedgerRef(db:PgDatabase, ref: RecordRef, viewer?: AuthUser) {
  const {user,workspaceId} = await ledgerViewer(db,viewer);
  if (workspaceId !== ref.workspaceId) throw new AppError('not_found','这条台账记录不可访问。');
  const {records} = await queryLedger(db,byKind(ref.locator.recordType,'',{recordId:ref.sourceId}),{user},new Date().toISOString());
  const row = records[0];
  if (!row || !row.recordUpdatedAt) throw new AppError('not_found','这条台账记录已移除或不可访问。');
  const source = ledgerReference(workspaceId,ref.locator.recordType,row);
  if (source.revision !== ref.revision || source.contentHash !== ref.contentHash) throw new AppError('not_found','台账字段已更新，请重新查询。');
  return {source,title:row.recordTitle,body:renderRecordBody(row.fields),metadata:{fields:row.fields,updatedAt:row.recordUpdatedAt},locator:source.locator};
}

export async function answerLedger(db: PgDatabase, text: string, viewer: AuthUser) {
  const now = new Date();
  const queries = ledgerQuestion(text,now);
  const citations:KnowledgeAnswer['citations'] = [];
  const sections:string[] = [];
  if (!queries.length) return {sections,citations};
  const {user,workspaceId} = await ledgerViewer(db,viewer);
  for (const query of queries) {
    countAnswerOperation('ledger.query');
    const {records,matched} = await queryLedger(db,query,{user},now.toISOString());
    const filters = [
      query.keyword && '关键词「'+query.keyword+'」', query.year && query.year+' 年',
      query.type==='M-SUBMIT' && query.status && SUBMISSION_STATUS_LABELS[query.status],
      query.type==='M-PATENT' && query.filter!=='all' && PATENT_FILTER_LABELS[query.filter],
      query.type==='M-PERSON' && query.status && PERSON_STATUS_LABELS[query.status],
    ].filter(Boolean);
    const label = sourceNames[query.type] + (filters.length ? '（'+filters.join('、')+'）' : '（全部可见记录）');
    if (!records.length) { sections.push(label+'未查到匹配记录。'); continue; }
    sections.push(label+'匹配 '+matched+' 条，列出 '+records.length+' 条。');
    for (const row of records) {
      const source = ledgerReference(workspaceId,query.type,row);
      const body = renderRecordBody(row.fields);
      const fields = row.fields.filter(f => /状态|期刊|投稿轮次|投稿日期|专利号|研究方向|课题组/u.test(f.label));
      citations.push({source,title:row.recordTitle,excerpt:body.slice(0,600),verification:'excerpt_matched'});
      sections.push('• '+row.recordTitle+(fields.length?' · '+fields.map(f=>f.label+'：'+f.value).join('，'):'')+' ['+citations.length+']');
    }
  }
  return {sections,citations};
}
