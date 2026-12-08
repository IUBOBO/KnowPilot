export function formatFaqEvidence(title:string,body:string,metadata:Record<string,unknown>){
 const values=(key:string)=>Array.isArray(metadata[key])?(metadata[key] as unknown[]).filter((v):v is string=>typeof v==='string').join('；'):'';
 const prefix=[`标准问题：${String(metadata['question']??title)}`,`适用条件：${values('conditions')||'未登记额外条件'}`,`反例（以下情形不适用）：${values('counterexamples')||'未登记'}`].join('\n');
 return {text:prefix+'\n标准答案：'+body,prefixEnd:prefix.length};
}
