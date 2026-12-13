import type {KnowledgeAnswer} from '@knowpilot/shared';
import type {PgDatabase} from '../db/pg-database.ts';
import {listKnowledgeSources} from './source-list.ts';

/** Match requests for an inventory. A question about a subject or a particular file uses retrieval. */
export function asksForCatalog(question: string): boolean {
  const q = question.trim().replace(/[？?！!。.]+$/u,'').replace(/\s+/gu,'')
    .replace(/^(?:请问|请|麻烦)?(?:你)?(?:帮我|给我|告诉我|我想知道)?/u,'')
    .replace(/^(?:目前|现在|当前)/u,'').replace(/(?:吗|呢|呀|啊)$/u,'');
  const listing = /^(?:看看|查看|列出|列一下|列举|展示|盘点)(?:一下)?/u;
  const object = q.replace(listing,'');
  const library = /^(?:我的|我们的|这个|本)?(?:知识库|资料库|文档库|库)(?:里面|里|中|内)?的?/u;
  const subject = object.replace(library,'').replace(/^(?:目前|现在|当前)/u,'');
  if (library.test(object)) {
    if (/^(?:都|一共|总共)?(?:有|包含|收录|存|上传|入库)了?些?(?:哪些|什么|啥|多少(?:份|个)?|几(?:份|个))(?:内容|东西|资料|文档|文件|材料)?$/u.test(subject)) return true;
    if (/^(?:清单|目录|列表|概览|内容有哪些)$/u.test(subject)) return true;
  }
  if (listing.test(q) && /^(?:现有|已有|所有|全部|可见)?(?:资料|文档|文件|材料)(?:清单|目录|列表)?$/u.test(subject)) return true;
  return /^(?:都|一共|总共)?有(?:哪些|什么|多少份?|几份)(?:资料|文档|文件|材料)$/u.test(subject)
    || /^(?:现有|已有|可见|全部)?(?:资料|文件|文档|材料)(?:清单|目录|列表|概览|(?:都?有|包括|是)(?:哪些|什么))$/u.test(subject);
}

export async function answerCatalog(db: PgDatabase): Promise<KnowledgeAnswer> {
  // The same paged query as the library reads counts and rows from one permission-filtered snapshot.
  const {total,sources} = await listKnowledgeSources(db,{kind:'document',page:'1',limit:'10'});
  const items = sources.map(({id,title,material,state,grounded}) => ({
    sourceId:id,title,material:material ?? null,state,grounded,
  }));
  const text = total === 0 ? '当前资料库中还没有你可查看的资料。'
    : `当前资料库中你可查看的资料共 ${total} 份。` +
      (total>items.length ? `下面列出最近更新的 ${items.length} 份。` : '');
  return {version:2,mode:'evidence_only',text,catalog:{total,items},citations:[],diagnostics:[]};
}
