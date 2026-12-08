"""Explicit model provisioning only. The runtime worker never downloads models."""
import hashlib
import json
import pathlib
from huggingface_hub import HfApi, snapshot_download
from docling.datamodel.pipeline_options import LayoutObjectDetectionOptions
from docling.models.stages.ocr.rapid_ocr_model import RapidOcrModel

root=pathlib.Path('E:/tool/models/docling/2.156.0')
root.mkdir(parents=True,exist_ok=True)
lock_path=pathlib.Path('services/document-parser/models.lock.json')
old=json.loads(lock_path.read_text()) if lock_path.exists() else None
api=HfApi(token=False)
layout=LayoutObjectDetectionOptions().model_spec
requests=[(layout.repo_id,layout.revision,'layout'),
          ('docling-project/docling-models','v2.3.0','table'),
          ('docling-project/CodeFormulaV2','main','formula')]
models=[]
for repo,revision,role in requests:
    previous=next((x for x in old['models'] if x['repo']==repo),None) if old else None
    info=api.model_info(repo,revision=previous['revision'] if previous else revision)
    license=(info.card_data or {}).get('license')
    if not license:
        raise RuntimeError(f'Model license missing: {repo}; review before use')
    folder=root/repo.replace('/','--')
    # Only one locally selected engine is provisioned. Remote Python is never enabled.
    snapshot_download(repo_id=repo,revision=info.sha,local_dir=folder,token=False,max_workers=2)
    models.append(dict(repo=repo,revision=info.sha,license=license,role=role))
    print(json.dumps({'downloaded':repo,'revision':info.sha}),flush=True)
for lang in ['ch','en']:
    RapidOcrModel.download_models(backend='onnxruntime',local_dir=root/'RapidOcr',lang=lang,model_size='small')
    print(json.dumps({'rapidocr':lang}),flush=True)
files=[]
for file in sorted(root.rglob('*')):
    if not file.is_file() or '.cache' in file.parts or file.name=='model-manifest.json':continue
    digest=hashlib.sha256()
    with file.open('rb') as stream:
        for chunk in iter(lambda:stream.read(1024*1024),b''):digest.update(chunk)
    files.append(dict(path=file.relative_to(root).as_posix(),bytes=file.stat().st_size,sha256=digest.hexdigest()))
manifest=dict(version=1,docling='2.156.0',rapidocr='3.10.0',backend='onnxruntime',modelSize='small',models=models,
              rapidocrLicense='Apache-2.0 (RapidOCR / PaddleOCR model distribution)',files=files)
text=json.dumps(manifest,ensure_ascii=False,indent=2)
lock_path.write_text(text,encoding='utf-8')
(root/'model-manifest.json').write_text(text,encoding='utf-8')
print(json.dumps({'status':'READY','files':len(files)}),flush=True)
