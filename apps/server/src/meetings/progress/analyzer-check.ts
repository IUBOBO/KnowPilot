import assert from 'node:assert/strict';
import { createAssistantMessageEventStream,type AssistantMessage } from '@earendil-works/pi-ai';
import type { KnowledgeDeps } from '../../knowledge/generate.ts';
import { analyzeProgress,analysisSnapshot,previewProgressAnalysis } from '../../agent/meeting/progress-analyzer.ts';

export async function checkProgressAnalyzer(deps:KnowledgeDeps,id:string){
  const owner='student',scoped=(await analysisSnapshot(deps.db,id,owner)).sources[0]!;
  const config={...deps.config,deepseekApiKey:'offline-fixture-no-network'};
  const d={...deps,config},original=d.models.streamSimple;
  let calls=0,quoted=scoped.text;
  d.models.streamSimple=(model,ctx)=>{
    calls++;
    assert(!JSON.stringify(ctx.messages).includes('https://invalid.invalid'));
    const stream=createAssistantMessageEventStream();
    const msg:AssistantMessage={role:'assistant',api:model.api,provider:model.provider,model:model.id,
      content:[{type:'toolCall',id:'analysis'+calls,name:'select_progress_evidence',arguments:{items:[{kind:'possible-conflict',source:scoped.id,excerpt:quoted}]}}],
      stopReason:'toolUse',timestamp:Date.now(),usage:{input:11,output:8,cacheRead:0,cacheWrite:0,totalTokens:19,cost:{input:0,output:0,cacheRead:0,cacheWrite:0,total:0}}};
    queueMicrotask(()=>stream.push({type:'done',reason:'toolUse',message:msg}));return stream;
  };
  try{
    const p=(await previewProgressAnalysis(d,id,owner));
    await assert.rejects(async ()=>(analyzeProgress(d,id,owner,{...p,consent:true,destination:'https://elsewhere.invalid'})));
    assert.equal(calls,0);
    analyzeProgress(d,id,owner,{...p,consent:true});
    assert.equal(calls,1);
    assert.equal(JSON.parse(String((await d.db.prepare('SELECT summary FROM research_progress_analysis WHERE update_id=?').get(id))?.summary))[0].excerpt,scoped.text);
    quoted='虚构的重大成果';await assert.rejects(async ()=>(analyzeProgress(d,id,owner,{...p,consent:true})));
    assert(!String((await d.db.prepare('SELECT summary FROM research_progress_analysis WHERE update_id=?').get(id))?.summary).includes(quoted));
  } finally{d.models.streamSimple=original;}
}
