import { extractDocument } from '../../documents/extract.ts';

try {
  const result=await extractDocument(process.argv[2]!,{maxPdfPages:200,ocr:{enabled:process.argv[3]==='1',maxPages:Math.min(3,Number(process.argv[4]))}});
  const blocks=result.blocks.map((b,index)=>({index,text:b.text,page:b.page,kind:b.kind,sectionPath:b.sectionPath}));
  if(!blocks.some(block=>block.text.trim())) throw new Error('未能提取正文。');
  const data=JSON.stringify(blocks);
  if(Buffer.byteLength(data)>2*1024*1024)throw new Error('提取结果超出 2 MiB 预算。');
  process.send?.({ok:true,data});
} catch(error) {
  const msg=error instanceof Error?error.message:'解析失败';
  const reason=msg.includes('预算')?'文件超过解析预算。':msg.includes('提取正文')?'未能提取正文。':/加密|密码/.test(msg)?'文件已加密，请提供解密副本。':'解析失败，文件可能已损坏。';
  process.send?.({ok:false,error:reason});
}
