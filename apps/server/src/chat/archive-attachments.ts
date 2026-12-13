import {asOfDate} from '../knowledge/rule-period.ts';

/** Closed, checkable intent. A free-form request with extra scope must stay an ordinary question. */
export type ArchiveGap = {year:number; audience:string};
const audiencePattern = /本科|硕士|博士/gu;
const archive = /学位(?:论文|材料)?(?:的)?归档|毕业(?:论文|材料)?(?:的)?归档/u;

export function archiveGap(question:string, now=new Date()):ArchiveGap|undefined {
  if (!archive.test(question) || !/(?:附件|材料)(?:清单)?/u.test(question) ||
      !/哪些|什么|哪几|清单|需要|要求|要交|要提交/u.test(question) ||
      /学院|专业|院系|留学生|在职|专业学位|学术学位|校区|截止|格式|费用|去年.{0,6}今年|比较|对比/u.test(question)) return;
  const years = [...new Set(question.match(/(?:19|20)\d{2}/gu)??[])];
  const audiences = [...new Set(question.match(audiencePattern)??[])];
  if (years.length>1 || audiences.length>1) return;
  const year = years[0] ?? (question.includes('今年') ? asOfDate('',now).slice(0,4) : undefined);
  return year ? {year:Number(year),audience:audiences[0]??''} : undefined;
}

export type ArchiveEvidence = {excerpt:string;answer:string;key:string};
export function archiveEvidence(gap:ArchiveGap,title:string,body:string):ArchiveEvidence|undefined {
  const scope = title+'\n'+body;
  if (!archive.test(scope) || /草案|征求意见|示例|往年参考|非正式|作废|学院|校区|留学生|无需提交|不再提交|免于提交/u.test(scope)) return;
  const years = [...new Set(scope.match(/(?:19|20)\d{2}(?=\s*[年届级])/gu)??[])];
  if (years.length!==1 || Number(years[0])!==gap.year) return;
  const audiences = [...new Set(scope.match(audiencePattern)??[])];
  if (audiences.length && (!gap.audience || !audiences.includes(gap.audience) || audiences.length>1)) return;
  // An explicit list is required. "See appendix", an example, a deadline or an open-ended list cannot close a watch.
  const match = /(?:归档(?:电子)?(?:附件|材料)|(?:电子)?附件(?:清单)?|材料清单)(?:如下|包括|为|须提交|需提交)?\s*[：:]\s*([^。！？；;]{2,400})/u.exec(body);
  if (!match || /另行|待定|参考|例如|见附件|截止|待补|至少|不限于|等(?:材料|文件|附件)?(?:$|[，、\s])/u.test(match[1]!)) return;
  const names = match[1]!.trim().split(/\s*(?:[、，,]|\r?\n|以及|和)\s*/u)
    .map(s=>s.replace(/^[（(]?\d+[）).．、]\s*/u,'').trim()).filter(Boolean);
  const artifact = /论文|声明|承诺书|授权书|登记表|审批表|签字页|申请表|决议|成绩单|证明|报告|记录|清单|协议|评阅书|表格|回执|答辩表|\.pdf\b/iu;
  if (!names.length || names.some(name=>name.length>45 || !artifact.test(name) || /不需|无需|免交|另见|可选/u.test(name))) return;
  return {excerpt:match[0].trim(),answer:names.join('、'),key:[...new Set(names)].sort().join('|')};
}
