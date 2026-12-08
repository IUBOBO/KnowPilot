"""One owned, offline parse process. JSON Lines on stdout; diagnostics on stderr."""
import hashlib
import json
import os
import pathlib
import sys
import threading
import time
sys.stdout.reconfigure(encoding='utf-8',line_buffering=True)
sys.stdin.reconfigure(encoding='utf-8')
os.environ['HF_HUB_OFFLINE']='1'
os.environ['TRANSFORMERS_OFFLINE']='1'
os.environ['DOCLING_SECURITY_REFUSE_UNPINNED_REMOTE_CODE']='1'
os.environ['OMP_NUM_THREADS']='2'
# There is no network role in this process, including OCR fallback downloads.
import socket
def no_network(*_args,**_kwargs):
    raise RuntimeError('Network disabled in document parser')
socket.socket.connect=no_network

def emit(state,**values):
    print(json.dumps({'version':1,'state':state,**values},ensure_ascii=False),flush=True)

def checksum(path):
    h=hashlib.sha256()
    with path.open('rb') as stream:
        for chunk in iter(lambda:stream.read(1024*1024),b''):h.update(chunk)
    return h.hexdigest()

def main():
    command=json.loads(sys.stdin.readline())
    if set(command)!={'requestId','workDir','input','modelRoot','profile','language','originalSha256'}:
        raise ValueError('Invalid worker command')
    work=pathlib.Path(command['workDir']).resolve()
    source=pathlib.Path(command['input']).resolve()
    if not source.is_relative_to(work) or source.suffix.lower() not in ['.pdf','.docx']:
        raise ValueError('Worker input outside owned job')
    if command['profile'] not in ['paper-v1','regulation-v1','general-v1'] or command['language'] not in ['ch','en']:
        raise ValueError('Invalid parse profile')
    if checksum(source)!=command['originalSha256']:raise ValueError('Original checksum changed')
    start=time.monotonic();cancelled=threading.Event();finished=threading.Event();resources={'peakRssBytes':0}
    # A blocked stdin listener can deadlock native DLL initializers on Windows.
    # The owned job directory carries cooperative cancellation; stdout stays JSONL.
    cancel_file=work/'cancel.request'
    def supervise():
        import psutil
        proc=psutil.Process()
        while not finished.wait(.5):
            if cancel_file.exists():
                try:
                    if json.loads(cancel_file.read_text())=={'cancel':command['requestId']}:cancelled.set()
                except (ValueError,OSError):pass
            rss=proc.memory_info().rss
            resources['peakRssBytes']=max(resources['peakRssBytes'],rss)
            reason='cancelled' if cancelled.is_set() else 'resource_limit' if rss>8192*1024*1024 else 'parse_timeout' if time.monotonic()-start>600 else None
            if reason:
                emit('error',code=reason,requestId=command['requestId'],rssBytes=rss)
                os._exit(3)
    threading.Thread(target=supervise,daemon=True).start()
    emit('parsing',requestId=command['requestId'])
    from docling.document_converter import DocumentConverter,PdfFormatOption
    from docling.datamodel.base_models import InputFormat
    from docling.datamodel.pipeline_options import PdfPipelineOptions,RapidOcrOptions,TableFormerMode,OcrMode
    from docling.datamodel.accelerator_options import AcceleratorOptions,AcceleratorDevice
    model_root=pathlib.Path(command['modelRoot']).resolve()
    if not (model_root/'model-manifest.json').is_file():raise ValueError('parser_model_missing')
    pages=[];scanned=[]
    if source.suffix.lower()=='.pdf':
        import pypdfium2 as pdfium
        pdf=pdfium.PdfDocument(source)
        try:
            for index in range(len(pdf)):
                page=pdf[index]
                try:
                    textpage=page.get_textpage()
                    try:native=textpage.get_text_range()
                    finally:textpage.close()
                    if len(native.strip())<10 or native.count('\ufffd')/max(1,len(native))>.05:scanned.append(index)
                    pages.append({'pageIndex':index,'width':page.get_width(),'height':page.get_height(),'rotation':page.get_rotation(),'status':'complete'})
                finally:page.close()
        finally:pdf.close()
    opts=PdfPipelineOptions(artifacts_path=model_root,enable_remote_services=False,allow_external_plugins=False)
    opts.accelerator_options=AcceleratorOptions(device=AcceleratorDevice.CPU,num_threads=2)
    opts.do_ocr=True
    opts.generate_parsed_pages=True
    # The bundled line classifier can turn an upright Latin line upside down.
    # Keep the original line direction and let the page-level orientation check
    # handle poorly read rotated regions instead of corrupting confident text.
    # Page/region routing must preserve a healthy native layer on mixed PDFs.
    # Bitmap pages and broken text layers are handled by Docling's PDF-aware
    # regions/replacement path; one scan must not force OCR of every other page.
    opts.ocr_options=RapidOcrOptions(backend='onnxruntime',lang=[command['language']],model_size='small',use_cls=False,detect_orientation=True,mode=OcrMode.PDF_AWARE_LAYOUT_REGIONS,replace_broken_text_layer=True)
    opts.do_table_structure=True;opts.table_structure_options.mode=TableFormerMode.ACCURATE;opts.table_structure_options.do_cell_matching=True
    opts.do_formula_enrichment=command['profile']=='paper-v1'
    converter=DocumentConverter(allowed_formats=[InputFormat.PDF,InputFormat.DOCX],format_options={InputFormat.PDF:PdfFormatOption(pipeline_options=opts)})
    result=converter.convert(source,raises_on_error=False)
    if cancelled.is_set():raise ValueError('cancelled')
    complete={p.page_no-1 for p in result.pages}
    # Conversion result may unload successful backends; provenance is an additional
    # completion receipt, while absent requested pages must remain explicit failures.
    raw=result.document.export_to_dict()
    complete.update(int(k)-1 for k in raw.get('pages',{}))
    for page in pages:
        if page['pageIndex'] not in complete:page['status']='failed'
    raw_file=work/'docling.json'
    raw_file.write_text(json.dumps(raw,ensure_ascii=False),encoding='utf-8')
    warnings=[]
    low_confidence=[];actual_ocr_pages=[]
    for parsed_page in result.pages:
        if any(c.from_ocr for c in parsed_page.cells):actual_ocr_pages.append(parsed_page.page_no-1)
        if any(c.from_ocr and c.confidence<.8 for c in parsed_page.cells):low_confidence.append(parsed_page.page_no-1)
    if actual_ocr_pages:warnings.append('扫描页文字由本地OCR识别，请核对关键数值、否定词和公式。')
    if low_confidence:warnings.append('部分OCR行置信度低于0.8，需对照原件核对后再激活。')
    if result.errors:warnings.append('部分解析步骤失败，需核对原件后再激活。')
    meta={'version':1,'requestId':command['requestId'],'status':result.status.value,'pages':pages,'ocrPages':actual_ocr_pages,'lowConfidencePages':low_confidence,'warnings':warnings,'errors':[{'component':str(getattr(x,'component_type','unknown')),'module':str(getattr(x,'module_name','unknown'))} for x in result.errors], 'rawSha256':checksum(raw_file),'durationMs':round((time.monotonic()-start)*1000)}
    meta['peakRssBytes']=resources['peakRssBytes']
    (work/'result.json').write_text(json.dumps(meta,ensure_ascii=False),encoding='utf-8')
    finished.set();emit('complete',requestId=command['requestId'],rawSha256=meta['rawSha256'])

if __name__=='__main__':
    try:main()
    except Exception as error:
        # Full exceptions stay in the owned tmp log; no document text in protocol errors.
        import traceback
        traceback.print_exc(file=sys.stderr)
        emit('error',code=str(error) if str(error) in ['cancelled','parser_model_missing'] else 'parse_failed')
        sys.exit(1)
