import {useEffect,useMemo,useState} from 'react';
import type {KnowledgeSourceSummary} from '@knowpilot/shared';
import {apiPost,isAbort} from '../../api.ts';
import {MAX_CHAT_SOURCES,SourcePicker} from './ChatSourceScope.tsx';
import {Modal} from '../Modal.tsx';
interface Preview{consentId:string;destination:string;modelId:string;sources:{title:string;revision:number;characters:number}[];maxRequests:number;maxTokens:number;notice:string}
export function GenerationDialog({kind,question,sources,initialSourceIds,onClose,onQueued,autoPreview=false}:{kind:'wiki'|'faq'|'answer';question:string;sources:KnowledgeSourceSummary[];initialSourceIds?:string[];onClose:()=>void;onQueued:(jobId:string,question:string)=>void;autoPreview?:boolean}){
 const available=useMemo(()=>sources.filter(s=>s.grounded&&s.state==='published'),[sources]);
 const [selected,setSelected]=useState<string[]>(()=>initialSourceIds ? [...new Set(initialSourceIds)] : available.length<=MAX_CHAT_SOURCES ? available.map(s=>s.id) : []);
 const availableIds=useMemo(()=>new Set(available.map(s=>s.id)),[available]);
 const missing=useMemo(()=>new Set(selected.filter(id=>!availableIds.has(id))),[selected,availableIds]);
 const validScope=selected.length>0&&selected.length<=MAX_CHAT_SOURCES&&!missing.size;
const [prompt,setPrompt]=useState(question);const [preview,setPreview]=useState<Preview>();const [busy,setBusy]=useState(autoPreview);const [error,setError]=useState('');const [agree,setAgree]=useState(false);
 async function prepare(signal?:AbortSignal){if(!validScope){setBusy(false);return;}setBusy(true);setError('');try{const result=await apiPost<Preview>('/api/v2/generation/preview',{kind,question:prompt,sourceIds:selected,maxRequests:2,maxTokens:24000},signal);if(!signal?.aborted)setPreview(result);}catch(e){if(!isAbort(e))setError((e as Error).message);}finally{if(!signal?.aborted)setBusy(false);}}
 useEffect(()=>{if(!autoPreview)return;const ctrl=new AbortController();void prepare(ctrl.signal);return()=>ctrl.abort();},[autoPreview]);
 async function confirm(){if(!preview)return;setBusy(true);setError('');try{const result=await apiPost<{jobId:string}>('/api/v2/generation/confirm',{consentId:preview.consentId,idempotencyKey:crypto.randomUUID(),confirmed:true});onQueued(result.jobId,prompt);onClose();}catch(e){setError((e as Error).message);}finally{setBusy(false);}}
 return <Modal open title={kind==='answer'?'确认模型回答范围':kind==='wiki'?'从资料生成 Wiki 提案':'从资料生成 FAQ 候选'} onClose={onClose} wide>
 {error&&<p role="alert" className="kp-error">{error}</p>}
 {!preview&&busy?<p role="status">正在核对本次资料、模型和预算，尚未调用外部模型…</p>:!preview?<><label className="kp-field">{kind==='answer'?'研究问题':'整理目标'}<textarea rows={3} value={prompt} maxLength={2000} onChange={e=>setPrompt(e.target.value)}/></label><SourcePicker sources={available} scope={selected} onChange={setSelected} missing={missing}/><p className="dim">预览不会调用外部模型。最多 2 次请求、24,000 token，30 分钟内有效。</p><button className="btn primary" disabled={busy||!validScope||!prompt.trim()} onClick={()=>void prepare()}>{busy?'正在核对…':'查看授权范围'}</button></>:<>
 <dl className="consent-summary"><dt>发送到</dt><dd>{preview.destination}</dd><dt>使用模型</dt><dd>{preview.modelId}</dd><dt>本次上限</dt><dd>{preview.maxRequests} 次请求 / {preview.maxTokens.toLocaleString()} token</dd></dl>
 <div className="source-picker">{preview.sources.map((s,i)=><p key={i}>{s.title}<small>版本 {s.revision}，资料共 {s.characters.toLocaleString()} 字符，仅发送命中的相关原文。</small></p>)}</div><p>{preview.notice}</p><label className="kp-check"><input type="checkbox" disabled={busy} checked={agree} onChange={e=>setAgree(e.target.checked)}/>我已获准向上述模型发送所选资料，并同意本次预算。</label><div className="kp-actions"><button className="btn" disabled={busy} onClick={()=>{setPreview(undefined);setAgree(false);}}>重新选源</button><button className="btn primary" disabled={!agree||busy} onClick={()=>void confirm()}>{busy?'正在排队…':'确认并开始'}</button></div></>}
 </Modal>;
}
