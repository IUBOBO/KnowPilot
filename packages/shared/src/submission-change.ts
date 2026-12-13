import {SUBMISSION_STATUSES,SUBMISSION_STATUS_LABELS,type SubmissionStatus} from './submissions.ts';

type RequestedField={field:'status';value:SubmissionStatus}|{field:'submissionNumber';value:string};
export type SubmissionChangePreview=
 |{kind:'clarify';message:string}
 |{kind:'change';id:string;title:string;round:number;expectedRevision:number;oldValue:string|null;statusSince:string|null;change:RequestedField};

const action=/^(?:请(?:帮我)?|帮我)?(?:把|将).{1,360}(?:改为|改成|更新为|设置为|设为|修改为|更正为|补为)/u;
const field=/状态|投稿号|稿件编号|稿号/u;
export function asksForSubmissionChange(query:string){return action.test(query)&&field.test(query);}

export function parseSubmissionChange(query:string):{title:string;change:RequestedField}|null{
 const m=/^(?:请(?:帮我)?|帮我)?(?:把|将)\s*(?:稿件|投稿|论文)?\s*(?:[《「“"]([^》」”"\n]{1,240})[》」”"]\s*(?:的)?|([^《》「」“”"\n]{1,160}?)的)\s*(当前状态|投稿状态|稿件状态|状态|投稿号|稿件编号|稿号)\s*(?:改为|改成|更新为|设置为|设为|修改为|更正为|补为)\s*([^\n]{1,120}?)\s*[。！!]?$/u.exec(query.trim());
 if(!m)return null;
 const title=(m[1]??m[2])!.trim(),label=m[3]!,value=m[4]!.trim();
 if(!title)return null;
 if(label.endsWith('状态')){
  const status=SUBMISSION_STATUSES.find(s=>SUBMISSION_STATUS_LABELS[s]===value);
  return status?{title,change:{field:'status',value:status}}:null;
 }
 if(!/^[a-zA-Z0-9][a-zA-Z0-9/_:.\-]{0,99}$/u.test(value))return null;
 return {title,change:{field:'submissionNumber',value}};
}
