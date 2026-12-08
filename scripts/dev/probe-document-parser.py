"""CPU/offline compatibility probe using repository-owned documents only."""
import json
import os
import pathlib
import time
os.environ['HF_HUB_OFFLINE']='1'
os.environ['TRANSFORMERS_OFFLINE']='1'
os.environ['HF_HOME']='E:/tool/cache/knowpilot-docling/huggingface'
os.environ['DOCLING_SECURITY_REFUSE_UNPINNED_REMOTE_CODE']='1'
from docling.document_converter import DocumentConverter, PdfFormatOption
from docling.datamodel.base_models import InputFormat
from docling.datamodel.pipeline_options import PdfPipelineOptions,RapidOcrOptions,TableFormerMode
from docling.datamodel.accelerator_options import AcceleratorOptions,AcceleratorDevice

root=pathlib.Path('E:/tool/models/docling/2.156.0')
if not (root/'model-manifest.json').is_file():raise RuntimeError('Model manifest is not ready')
opts=PdfPipelineOptions(artifacts_path=root,enable_remote_services=False,allow_external_plugins=False)
opts.accelerator_options=AcceleratorOptions(device=AcceleratorDevice.CPU,num_threads=2)
opts.do_ocr=True
opts.ocr_options=RapidOcrOptions(backend='onnxruntime',lang=['ch'],model_size='small',replace_broken_text_layer=True)
opts.do_table_structure=True
opts.table_structure_options.mode=TableFormerMode.ACCURATE
opts.table_structure_options.do_cell_matching=True
opts.do_formula_enrichment=True
converter=DocumentConverter(allowed_formats=[InputFormat.PDF,InputFormat.DOCX],format_options={InputFormat.PDF:PdfFormatOption(pipeline_options=opts)})
out=pathlib.Path('tmp/rag-refactor/docling-probe');out.mkdir(parents=True,exist_ok=True)
results=[]
for name in ['paper-1.pdf','paper-3.pdf','rule-1.pdf','word-1.docx']:
    start=time.monotonic()
    result=converter.convert(pathlib.Path('tmp/rag-refactor/fixtures')/name)
    data=result.document.export_to_dict()
    (out/(name+'.json')).write_text(json.dumps(data,ensure_ascii=False),encoding='utf-8')
    (out/(name+'.md')).write_text(result.document.export_to_markdown(),encoding='utf-8')
    item={'file':name,'status':result.status.value,'pages':len(result.pages),'seconds':time.monotonic()-start,'errors':[str(x) for x in result.errors]}
    results.append(item);print(json.dumps(item),flush=True)
(out/'result.json').write_text(json.dumps(results,indent=2),encoding='utf-8')
