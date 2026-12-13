import assert from 'node:assert/strict';
import { withRequestPreflight } from './request-preflight.ts';
import { createAssistantMessageEventStream, type Model, type Api, type SimpleStreamOptions } from '@earendil-works/pi-ai';

const model={id:'local-test',api:'openai-completions',provider:'test',maxTokens:10} as Model<Api>;
const allowance=()=>({spent:0,maxTokens:10000,outputReserve:10});
let release!:()=>void,calls=0;
const gate=new Promise<void>(resolve=>{release=resolve;});
const base={complete:async(_model:Model<Api>,_context:unknown)=>{calls++;return 'ok';},streamSimple:(_model:Model<Api>,_context:unknown)=>{calls++;return createAssistantMessageEventStream();}};
const guarded=withRequestPreflight(base,allowance,()=>gate);
const pending=guarded.complete(model,{});
assert.equal(calls,0);release();assert.equal(await pending,'ok');assert.equal(calls,1);
const denied=withRequestPreflight(base,allowance,async()=>{await Promise.resolve();throw new Error('revoked');});
assert.equal((await denied.streamSimple(model,{}).result()).stopReason,'error');assert.equal(calls,1);
let gates=0,sent=0;
const transport={complete:async(m:Model<Api>,_context:unknown,options?:SimpleStreamOptions)=>{
  try {await options?.onPayload?.({},m);}catch{}
  if(options?.signal?.aborted)throw new Error('aborted');
  sent++;return 'sent';
}};
const changed=withRequestPreflight(transport,allowance,async()=>{if(++gates===2)throw new Error('late revocation');});
await assert.rejects(changed.complete(model,{}));assert.equal(sent,0);
const exhausted=withRequestPreflight(base,()=>({...allowance(),spent:10000}));
await assert.rejects(exhausted.complete(model,{}));assert.equal(calls,1);
console.log('PASS: awaited async authorization, no transport on revoke/exhaustion, payload-time revoke aborts even when a provider catches hook errors.');
