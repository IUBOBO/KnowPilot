import {AppError,hasPermission,parseSubmissionChange,SUBMISSION_STATUS_LABELS,type AuthUser,type SubmissionChangePreview} from '@knowpilot/shared';
import type {PgDatabase} from '../db/pg-database.ts';
import {scopePredicate,submissionScope} from '../auth/scope.ts';
import {getSubmissionFor} from './repo.ts';

export async function previewSubmissionChange(db:PgDatabase,user:AuthUser,input:unknown):Promise<SubmissionChangePreview>{
 if(!input||typeof input!=='object'||!('query' in input)||typeof input.query!=='string'||input.query.length>2000)throw new AppError('invalid_argument','请输入一条稿件修改指令。');
 const actor=db.postgres.identity();
 if(!actor||actor.userId!==user.id||!hasPermission(actor.role,'submission.write.own')&&!hasPermission(actor.role,'submission.write.all'))throw new AppError('permission_denied','当前账号无权修改稿件。');
 const requested=parseSubmissionChange(input.query);
 if(!requested)return {kind:'clarify',message:'请写明稿件全名或简称、字段和新值，例如「把《稿件全名》的状态改为外审」或「把《稿件全名》的投稿号改为 J-019」。'};
 const scope=submissionScope({...user,role:actor.role}),visible=scopePredicate('s.user_id',scope);
 const matches=await db.prepare(`SELECT s.id FROM submissions s WHERE s.deleted_at IS NULL AND (s.title=? OR s.algorithm_abbr=?) AND ${visible.sql} ORDER BY s.id LIMIT 2`).all(requested.title,requested.title,...visible.params);
 if(matches.length!==1)return {kind:'clarify',message:matches.length?'存在多篇同名稿件，请使用能唯一定位的完整题目或简称。':'没有找到这篇可访问的稿件。请核对完整题目或简称。'};
 const s=await getSubmissionFor(db,String(matches[0]!.id),scope);
 if(!s)throw new AppError('not_found','稿件不可访问。');
 if(s.submittedById!==actor.userId&&!hasPermission(actor.role,'submission.write.all'))throw new AppError('permission_denied','只能修改本人录入的稿件。');
 const {change}=requested;
 if(change.field==='status'?s.status===change.value:s.submissionNumber===change.value)return {kind:'clarify',message:'稿件当前已经是这个值。'};
 return {kind:'change',id:s.id,title:s.title,round:s.currentRoundNo,expectedRevision:s.revision,statusSince:s.statusSince,
  oldValue:change.field==='status'?SUBMISSION_STATUS_LABELS[s.status]:s.submissionNumber,change};
}
