import type {RagIntent} from '@knowpilot/shared';
export function inferRagIntent(query:string):RagIntent{
 if(/(?:多少|数量|统计|几位|几人|count|how many)/iu.test(query)&&/专利|人员|投稿|台账|数据集|patent|submission/iu.test(query))return 'records';
 if(/(?:所有|全部|每一|逐条|all\s+(?:documents|policies|requirements)|exhaustive)/iu.test(query))return 'exhaustive';
 if(/(?:比较|对比|差异|compare|comparison|versus|\bvs\b)/iu.test(query))return 'comparison';
 if(/(?:总结|综述|摘要|概括|通读|全文|主要(?:研究内容|内容)(?:是什么|有哪些)|主要(?:讲|说|写|研究)(?:的|了|的是|的是关于)?(?:什么|哪些)|(?:论文|文章|文献|《[^》]+》)(?:里|中|的)?有哪些要点|summari[sz]e|summary|full\s+(?:paper|document))/iu.test(query))return 'document_summary';
 return 'fact';
}
export const requestsFullCoverage=(query:string)=>/(?:所有|全部|每一|逐条|通读|全文|full\s+(?:paper|document)|exhaustive)/iu.test(query);
