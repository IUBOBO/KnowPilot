import {createHash,randomUUID} from 'node:crypto';
import {Readable} from 'node:stream';
import ExcelJS from 'exceljs';
import {Value} from 'typebox/value';
import {AppError,FaqContentSchema,type FaqContent} from '@knowpilot/shared';
import {PgDatabase} from '../db/pg-database.ts';
import {withWriteTransaction} from '../db/index.ts';
import {normalizeFaqQuestion} from './faq.ts';
import {saveProposal} from './proposals.ts';

type PreviewRow={row:number;faq:FaqContent;errors:string[];duplicateOf?:number};
export async function previewFaqImport(db:PgDatabase,fileName:string,bytes:Buffer){
  if(bytes.length>4*1024*1024||!/\.(csv|xlsx)$/iu.test(fileName))throw new AppError('invalid_argument','请上传不超过 4 MiB 的 CSV 或 XLSX。');
  const book=new ExcelJS.Workbook();
  try{if(/\.csv$/iu.test(fileName))await book.csv.read(Readable.from(bytes));else await book.xlsx.load(bytes as never);}
  catch{throw new AppError('invalid_argument','文件无法解析，请检查文件格式。');}
  const sheet=book.worksheets[0];if(!sheet||sheet.rowCount>501)throw new AppError('invalid_argument','导入最多支持 500 行，请使用提供的列名。');
  const headers=new Map<string,number>();sheet.getRow(1).eachCell((cell,index)=>headers.set(cell.text.trim().replace(/^\uFEFF/u,''),index));
  const get=(row:ExcelJS.Row,...names:string[])=>{for(const name of names){const index=headers.get(name);if(index)return row.getCell(index).text.trim();}return '';};
  const lines=(s:string)=>s.split(/[\n；;]/u).map(x=>x.trim()).filter(Boolean);
  const rows:PreviewRow[]=[],seen=new Map<string,number>();
  for(let n=2;n<=sheet.rowCount;n++){
    const row=sheet.getRow(n);if(!row.hasValues)continue;
    const faq:FaqContent={question:get(row,'标准问','question'),aliases:lines(get(row,'相似问','aliases')),answer:get(row,'答案','answer'),conditions:lines(get(row,'适用条件','conditions')),counterexamples:lines(get(row,'反例','counterexamples'))};
    const errors:string[]=[];if(!Value.Check(FaqContentSchema,faq))errors.push('标准问或答案缺失，或字段超过长度/数量限制。');
    const key=normalizeFaqQuestion(faq.question),previous=seen.get(key);if(previous)errors.push('标准问与前面的行重复，请核对是否存在冲突。');else seen.set(key,n);
    rows.push({row:n,faq,errors,...(previous?{duplicateOf:previous}:{})});
  }
  if(!rows.length)throw new AppError('invalid_argument','没有找到 FAQ 数据，请使用列名：标准问、相似问、答案、适用条件、反例。');
  const identity=db.postgres.identity()!,hash=createHash('sha256').update(bytes).digest('hex');
  const batch=(await db.postgres.query<{id:string;rows:PreviewRow[];committed_at:string|null}>(`INSERT INTO faq_import_batches(id,workspace_id,owner_id,content_hash,rows) VALUES($1,$2,$3,$4,$5::jsonb)
    ON CONFLICT(workspace_id,owner_id,content_hash) DO UPDATE SET content_hash=excluded.content_hash RETURNING id,rows,committed_at`,[randomUUID(),identity.workspaceId,identity.userId,hash,JSON.stringify(rows)]))[0]!;
  return {version:2,batchId:batch.id,rows:batch.rows,committed:batch.committed_at!==null};
}
export async function commitFaqImport(db:PgDatabase,batchId:string){
  return withWriteTransaction(db,async()=>{
    const batch=(await db.postgres.query<{rows:PreviewRow[];committed_at:string|null;result:unknown}>('SELECT * FROM faq_import_batches WHERE id=$1 FOR UPDATE',[batchId]))[0];
    if(!batch)throw new AppError('not_found','导入批次不存在。');if(batch.committed_at)return batch.result;
    const proposals=[];for(const row of batch.rows){if(row.errors.length)continue;const p=await saveProposal(db,{kind:'faq',title:row.faq.question,body:row.faq.answer,faq:row.faq,dependencies:[]});proposals.push({row:row.row,proposalId:p.id});}
    const result={version:2,proposals,skipped:batch.rows.filter(r=>r.errors.length).length};
    await db.postgres.query('UPDATE faq_import_batches SET committed_at=now(),result=$2::jsonb WHERE id=$1',[batchId,JSON.stringify(result)]);return result;
  });
}
