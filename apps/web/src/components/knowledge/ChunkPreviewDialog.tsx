import {useState} from 'react';
import {DEFAULT_CHUNK_CONFIG,type ChunkConfig} from '@knowpilot/shared';
import {apiPost} from '../../api.ts';
import {Modal} from '../Modal.tsx';
interface Preview{previewId:string;expectedRevision:number;oldChunkCount:number;chunkCount:number;unchangedCount:number;warnings:string[];chunks:{id:string;ordinal:number;text:string;page:number|null;sectionPath:string[]}[]}
export function ChunkPreviewDialog({sourceId,onClose,onConfirmed}:{sourceId:string;onClose:()=>void;onConfirmed:()=>void}){
 const [config,setConfig]=useState<ChunkConfig>(DEFAULT_CHUNK_CONFIG);const [preview,setPreview]=useState<Preview>();const [busy,setBusy]=useState(false);const [error,setError]=useState('');
 async function prepare(){setBusy(true);setError('');try{setPreview(await apiPost<Preview>('/api/v2/sources/'+sourceId+'/chunks/preview',config));}catch(e){setError((e as Error).message);}finally{setBusy(false);}}
 async function cancel(close=true){if(busy)return;setBusy(true);try{if(preview)await apiPost('/api/v2/chunk-previews/'+preview.previewId+'/cancel',{});setPreview(undefined);if(close)onClose();}catch(e){setError((e as Error).message);}finally{setBusy(false);}}
 async function confirm(){if(!preview)return;setBusy(true);setError('');try{await apiPost('/api/v2/chunk-previews/'+preview.previewId+'/confirm',{confirmed:true});onConfirmed();onClose();}catch(e){setError((e as Error).message);}finally{setBusy(false);}}
 return <Modal open title="分块预览与重建" wide onClose={()=>void cancel()}>
 <p>按章节、段落、句子切分，保留真实页码。表格按行切分并重复表头。预览不会调用外部模型，也不会修改正式版本。</p>
 {error&&<p role="alert" className="kp-error">{error}</p>}
 {!preview?<><div className="chunk-config-grid">{([['cjkMaxChars','中文目标上限',200,2000],['latinMaxChars','英文目标上限',400,4000],['minChars','短块合并阈值',0,200],['tableMaxChars','表格上限',500,8000]] as const).map(([key,label,min,max])=><label className="kp-field" key={key}>{label}（字符）<input type="number" min={min} max={max} value={config[key]} onChange={e=>setConfig({...config,[key]:Number(e.target.value)})}/></label>)}</div><button className="btn primary" disabled={busy} onClick={()=>void prepare()}>{busy?'正在解析预览…':'生成分块预览'}</button></>:<>
 <p>当前 {preview.oldChunkCount} 块 → 预览 {preview.chunkCount} 块；其中 {preview.unchangedCount} 块沿用原引用。基于版本 {preview.expectedRevision}，预览 30 分钟内有效。</p>
 {preview.warnings.map((w,i)=><p key={i} className="kp-warning">{w}</p>)}
 <div className="chunk-preview-list">{preview.chunks.map(c=><details key={c.id}><summary>块 {c.ordinal+1} · {c.text.length} 字符{c.page?' · 第 '+c.page+' 页':''} · {c.sectionPath.join(' / ')||'正文'}</summary><pre>{c.text}</pre></details>)}</div>
 <p className="dim">确认后新建版本并建立索引；正式切换前旧版本仍可检索。失败保留旧版本，原件不变；有向量的旧索引不会被不完整的新向量覆盖。</p>
 <div className="kp-actions"><button className="btn" disabled={busy} onClick={()=>void cancel(false)}>调整参数</button><button className="btn" disabled={busy} onClick={()=>void cancel()}>取消预览</button><button className="btn primary" disabled={busy} onClick={()=>void confirm()}>确认重建新版本</button></div>
 </>}
 </Modal>;
}
