import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {dirname,join,resolve} from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {type DocumentIR} from '@knowpilot/shared';
import {isolatedRagEnvironment} from './fixtures/rag/isolated.ts';
import {uploadDocument} from '../apps/server/src/documents/upload.ts';
import {saveParseArtifact} from '../apps/server/src/documents/structure/store.ts';
import {stageParsedDocument} from '../apps/server/src/documents/structure/index-source.ts';
import {IndexWorker} from '../apps/server/src/indexing/worker.ts';
import {retrieveUnified} from '../apps/server/src/retrieval/unified.ts';
import {assembleEvidenceBundles} from '../apps/server/src/retrieval/context-assembler.ts';
import {resolveEvidenceV3} from '../apps/server/src/retrieval/resolve-evidence.ts';
import {snapshotBundle} from '../apps/server/src/retrieval/run-state.ts';
import {restoreRagBundle} from '../apps/server/src/agent/rag-knowledge.ts';
import {renderEvidenceForModel,type KnowledgeEvidence} from '../apps/server/src/agent/evidence.ts';

const e=await isolatedRagEnvironment('ocr-audit'),worker=new IndexWorker(e.db,e.cfg,{vectors:e.vectors}),sources=new Map<string,DocumentIR>();
try{
 for(const id of ['paper-3','paper-4']){
  const cached=JSON.parse(await readFile('tmp/rag-refactor/evaluation/'+id+'.ir.json','utf8')) as DocumentIR;
  assert.ok(cached.quality.ocrCorrections?.length,'run the real corpus evaluation first');
  const bytes=await readFile('tmp/rag-refactor/fixtures/'+id+'.pdf'),uploaded=await e.under(()=>uploadDocument(e.db,e.cfg,{file:new File([bytes],id+'.pdf'),material:'paper',uploadedBy:e.user.id,consentConfirmedBy:null}));
  const raw=resolve('tmp/parser-jobs',cached.parseId,'docling.json'),originalRawHash=createHash('sha256').update(await readFile(raw)).digest('hex'),ir=structuredClone(cached);ir.parseId=randomUUID();ir.sourceId=uploaded.documentId;ir.workspaceId=e.workspace;sources.set(ir.sourceId,ir);
  const row=await e.under(()=>saveParseArtifact(e.db,e.cfg,ir,raw));assert.equal(createHash('sha256').update(await readFile(join(dirname(resolve(e.cfg.repoRoot,row.artifact_uri)),'docling.json'))).digest('hex'),originalRawHash,'raw OCR survives durable artifact storage');
  const staged=await e.under(()=>stageParsedDocument(e.db,e.cfg,ir.parseId)),job=await worker.claim();assert.equal(job?.job_id,staged.jobId);await worker.process(job!);
 }
 const result=await e.under(()=>retrieveUnified(e.db,{...e.cfg,rerankTimeoutMs:30000},{version:2,workspaceId:e.workspace,query:'IoU results and limitations at night',sourceIds:[...sources.keys()],limit:8,requestedStrategy:'hybrid'},{vectors:e.vectors,profile:'rag-v2',evidenceProtocol:3}));
 const assembled=await e.under(()=>assembleEvidenceBundles(e.db,e.cfg,result.hits)),checked=new Set<string>();
 for(const bundle of assembled.bundles){
  const ir=sources.get(bundle.source.sourceId)!,correction=ir.quality.ocrCorrections!.find(c=>bundle.segments.some(s=>s.ranges.some(r=>r.nodeId===c.nodeId&&r.start<c.end&&r.end>c.start)));if(!correction)continue;
  assert.ok(bundle.warnings?.some(w=>w.includes('未经人工核对')));
  const evidence:KnowledgeEvidence={kind:'knowledge',id:'E1',source:bundle.source,sourceVersion:bundle.source.revision,title:bundle.title,text:bundle.text,originalChars:bundle.text.length,score:1,originRootIds:bundle.originRootIds,bundle};assert.ok(renderEvidenceForModel(evidence).includes('未经人工核对'),'model sees the inference boundary');
  assert.deepEqual(await e.under(()=>restoreRagBundle({db:e.db,config:e.cfg},snapshotBundle(bundle))),bundle,'checkpoint preserves the warning');
  const node=ir.nodes.find(n=>n.id===correction.nodeId)!,quote=node.text.slice(Math.max(0,correction.start-40),Math.min(node.text.length,correction.end+40));const resolved=await e.under(()=>resolveEvidenceV3(e.db,e.cfg,{version:3,source:bundle.source,quote}));assert.ok(resolved.message.includes('校准'));assert.equal(resolved.reference.semanticSupport,'unverified');assert.notEqual(resolved.reference.precision,'exact_text');checked.add(ir.sourceId);
 }
 assert.equal(checked.size,2);await writeFile(join(e.folder,'result.json'),JSON.stringify({status:'PASS',sources:checked.size,checks:['raw_artifact_preserved','canonical_correction_provenance','model_receives_warning','checkpoint_keeps_warning','reader_discloses_inference','no_false_exact_text'],cloudCalls:0},null,2));console.log('PASS: real PG/Qdrant indexing, raw OCR retention and inference disclosure across model, checkpoint and reader');
}finally{await e.close();}
