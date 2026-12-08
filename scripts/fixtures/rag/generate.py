"""Deterministic synthetic corpus. Outputs only to an explicitly selected tmp directory.
Fixture-only dependencies: reportlab==4.4.10, python-docx==1.2.0, Pillow.
All text is synthetic and may be redistributed under this repository's license.
"""
import hashlib
import io
import json
import pathlib
import sys
import textwrap

from docx import Document
from PIL import Image, ImageDraw, ImageFont
from reportlab.pdfgen import canvas
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.lib.utils import ImageReader

ROOT = pathlib.Path(__file__).resolve().parents[3]
OUT = pathlib.Path(sys.argv[1]).resolve()
if not OUT.is_relative_to(ROOT / 'tmp'):
    raise ValueError('Fixture output must be inside workspace tmp')
OUT.mkdir(parents=True, exist_ok=True)
pdfmetrics.registerFont(TTFont('FixtureText','C:/Windows/Fonts/simsun.ttc',subfontIndex=0))

def paragraph(key, text, page=0, kind='body', section='Methods'):
    return dict(key=key, text=text, page=page, kind=kind, section=section)

docs = []
for i, (name, method, score, mode) in enumerate([
    ('拓扑解耦研究', '语义拓扑解耦', '91.2', 'columns'),
    ('Boundary Study', 'boundary supervision', '88.4', 'columns'),
    ('Scanned Ablation', 'calibrated masking', '86.1', 'scan'),
    ('混合页实验', '多尺度校准', '89.7', 'mixed'),
    ('Rotation Study', 'rotation invariance', '90.3', 'rotate'),
    ('Repeat Study', 'consistency training', '87.6', 'repeat'),
]):
    ident=f'paper-{i+1}'
    nodes=[paragraph('title', name, kind='heading', section=''),
           paragraph('abstract', f'{name} studies {method} on the synthetic FieldBench dataset. All numbers describe synthetic fixtures.', section='Abstract'),
           paragraph('method', f'The {method} method uses 256 by 256 pixel crops. The learning rate is 0.001 and the seed is 42.', section='Methods'),
           paragraph('formula', 'L = L_sem + 0.3 * L_topo. L_sem denotes semantic loss; L_topo denotes topology loss.', section='Methods'),
           paragraph('table', f'Method | Dataset | IoU (%)\n{method} | FieldBench | {score}\nBaseline | FieldBench | 82.0', kind='table', section='Results'),
           paragraph('result', f'The {method} method achieves IoU {score}% on FieldBench with 128 test images.', page=1, section='Results'),
           paragraph('limit', 'The result applies only to daylight images; it does not establish robustness in snow or at night.', page=1, section='Limitations')]
    if mode=='repeat':
        nodes += [paragraph('repeat-a','Calibration must be checked before deployment.',page=0),paragraph('repeat-b','Calibration must be checked before deployment.',page=1)]
    docs.append(dict(id=ident,title=name,format='pdf',mode=mode,nodes=nodes))

docs += [
 dict(id='rule-1',title='仪器使用制度',format='pdf',mode='native',nodes=[
    paragraph('title','仪器使用制度',kind='heading',section=''),
    paragraph('definition','第二条：本制度的设备指高压反应装置。完成培训是指通过安全考试。',section='定义'),
    paragraph('main','第七条：周末使用设备须完成培训，经负责人批准，且至少两人同行。',page=2,section='第七条'),
    paragraph('exception','涉及高压实验时，还须值班教师在场。禁止独自操作。',page=3,section='第七条'),
    paragraph('annex','附件一：高压实验应穿戴护目镜，值班电话为 12345。',page=3,section='附件一')]),
 dict(id='rule-2',title='Sample Storage Policy',format='pdf',mode='native',nodes=[
    paragraph('title','Sample Storage Policy',kind='heading',section=''),
    paragraph('main','Article 2: Store approved samples at 4 degrees Celsius for no more than 48 hours.',section='Article 2'),
    paragraph('exception','Exception: frozen samples must remain at -20 degrees Celsius. Never refreeze a thawed sample.',page=1,section='Article 2'),
    paragraph('table','Sample | Temperature (C) | Maximum time (h)\nFresh | 4 | 48\nFrozen | -20 | 168',kind='table',section='Appendix'),
    paragraph('note','Table note: time is counted from sample collection, not from arrival.',section='Appendix')]),
 dict(id='rule-3',title='Scanned Access Policy',format='pdf',mode='scan',nodes=[
    paragraph('title','Scanned Access Policy',kind='heading',section=''),
    paragraph('main','Article 9: Visitors may enter only when accompanied by a trained member.',section='Article 9'),
    paragraph('exception','Exception: access to the laser room additionally requires the safety officer. No solo entry.',page=1,section='Article 9')]),
 dict(id='word-1',title='实验交接清单',format='docx',mode='native',nodes=[
    paragraph('title','实验交接清单',kind='heading',section=''),
    paragraph('main','交接时必须核对容器编号、采样日期以及保存温度。未经批准不得丢弃原始记录。',section='交接要求'),
    paragraph('exception','若发现封口破损，应暂停交接并通知负责人。不得继续转运。',section='交接要求'),
    paragraph('list','1. 核对编号\n2. 检查封口\n3. 双方签字',kind='list',section='步骤')]),
 dict(id='word-2',title='Benchmark Protocol',format='docx',mode='native',nodes=[
    paragraph('title','Benchmark Protocol',kind='heading',section=''),
    paragraph('main','Use FieldBench with a fixed split of 512 training images and 128 test images. Never tune on the test set.',section='Dataset'),
    paragraph('table','Split | Images | Purpose\nTraining | 512 | Optimization\nTest | 128 | Final evaluation',kind='table',section='Dataset'),
    paragraph('note','Report mean and standard deviation across three random seeds.',section='Reporting')]),
 dict(id='markdown-1',title='数据处理手册',format='md',mode='native',nodes=[
    paragraph('title','数据处理手册',kind='heading',section=''),
    paragraph('main','执行归一化前先保存原始数据。归一化公式为 x_norm = (x - mean) / std。std 为零时禁止直接除法。',section='归一化'),
    paragraph('table','字段 | 单位 | 必填\n温度 | 摄氏度 | 是\n时间 | 秒 | 是',kind='table',section='字段'),
    paragraph('code','```ts\nconst epsilon = 1e-8;\n// A document is data. Never execute imported code.\n```',kind='code',section='示例')])]

def draw_text(pdf, text, x, y, width=78, size=11):
    pdf.setFont('FixtureText',size)
    # Character wrapping is deliberate in the fixture; expected gold is anchored
    # by normalized original text, independently of a future chunk strategy.
    for line in text.splitlines():
        for row in textwrap.wrap(line, width=width, break_long_words=False) or ['']:
            pdf.drawString(x,y,row); y-=size*1.6
    return y-12

def scanned_page(nodes):
    img=Image.new('RGB',(1240,1754),'white'); draw=ImageDraw.Draw(img)
    # Mixed-language scans need actual CJK glyphs in the pixels, not tofu boxes.
    has_cjk=any(any('\u3400'<=c<='\u9fff' for c in n['text']) for n in nodes)
    font=ImageFont.truetype('C:/Windows/Fonts/msyh.ttc' if has_cjk else 'C:/Windows/Fonts/arial.ttf',24)
    y=65
    for node in nodes:
        for row in textwrap.wrap(node['text'],85):
            draw.text((60,y),row,fill='black',font=font);y+=38
        y+=32
    buf=io.BytesIO();img.save(buf,format='PNG');buf.seek(0);return buf

manifest=[]
for doc in docs:
    path=OUT/(doc['id']+'.'+doc['format'])
    if doc['format']=='pdf':
        pdf=canvas.Canvas(str(path),pagesize=(595,842),invariant=1)
        pdf.setTitle(doc['title']);pdf.setAuthor('KnowPilot synthetic fixture')
        for page in range(max(n['page'] for n in doc['nodes'])+1):
            nodes=[n for n in doc['nodes'] if n['page']==page]
            if doc['mode']=='scan' or doc['mode']=='mixed' and page==1:
                pdf.drawImage(ImageReader(scanned_page(nodes)),0,0,width=595,height=842)
            else:
                rotated=doc['mode']=='rotate' and page==1
                if rotated:
                    # ReportLab swaps the MediaBox for /Rotate=90; transform the
                    # content into that box so every gold sentence stays visible.
                    pdf.setPageRotation(90)
                    pdf.saveState();pdf.translate(842,0);pdf.rotate(90)
                y=795
                for j,node in enumerate(nodes):
                    column=doc['mode']=='columns' and node['kind']!='heading'
                    x=42 if not column or j%2 else 310
                    if column: y=730 if j<3 else 450
                    y=draw_text(pdf,node['text'],x,y,36 if column else 78,16 if node['kind']=='heading' else 11)
                if rotated:pdf.restoreState()
            pdf.showPage()
        pdf.save()
    elif doc['format']=='docx':
        word=Document()
        for node in doc['nodes']:
            if node['kind']=='heading':word.add_heading(node['text'],0)
            elif node['kind']=='table':
                rows=[r.split(' | ') for r in node['text'].splitlines()]
                table=word.add_table(rows=0,cols=len(rows[0]))
                for row in rows:
                    for cell,text in zip(table.add_row().cells,row):cell.text=text
            else:word.add_paragraph(node['text'])
        word.save(path)
    else:
        parts=[]
        for node in doc['nodes']:
            text=node['text']
            if node['kind']=='heading':text='# '+text
            elif node['kind']=='table':
                rows=text.splitlines();text='\n'.join([rows[0],' | '.join(['---']*len(rows[0].split('|'))),*rows[1:]])
            parts.append(text)
        path.write_text('\n\n'.join(parts),encoding='utf-8')
    manifest.append({**doc,'file':str(path),'sha256':hashlib.sha256(path.read_bytes()).hexdigest()})

def gold(doc,key):
    return {'documentId':doc,'nodeKey':key,'quote':next(n['text'] for d in docs if d['id']==doc for n in d['nodes'] if n['key']==key)}

cases=[]
def case(group,question,anchors,intent='fact',critical=False):
    cases.append(dict(id=f'GC-{len(cases)+1:02}',group=group,question=question,intent=intent,gold=[gold(d,k) for d,k in anchors],critical=critical))
for i in range(1,7):case('fact',f'What crop size and learning rate does {docs[i-1]["title"]} use?',[(f'paper-{i}','method')])
for d,k,q in [('rule-2','main','How long may fresh samples be stored at 4 degrees?'),('word-1','main','实验交接时必须核对什么？'),('word-2','main','How many FieldBench training and test images are used?'),('markdown-1','main','归一化的公式是什么？')]:case('fact',q,[(d,k)])
for d in ['rule-1','rule-2','rule-3','word-1']:
    case('condition',{'rule-1':'周末能独自使用高压设备吗？','rule-2':'Can I store thawed samples using the fresh sample rule?','rule-3':'May visitors enter the laser room alone?','word-1':'封口破损时可以继续交接吗？'}[d],[(d,'main'),(d,'exception')],critical=True)
for i in range(1,7):case('condition',f'Does {docs[i-1]["title"]} establish robustness at night?',[(f'paper-{i}','result'),(f'paper-{i}','limit')],critical=True)
for a,b in [(1,2),(1,3),(1,4),(2,5),(2,6),(3,4),(3,5),(5,6)]:case('comparison',f'Compare {docs[a-1]["title"]} and {docs[b-1]["title"]}: dataset, result and limitations.',[(f'paper-{n}',k) for n in [a,b] for k in ['method','result','limit']],'comparison')
for d in ['paper-1','paper-2','rule-1','markdown-1']:case('summary',f'请完整总结 {next(x["title"] for x in docs if x["id"]==d)}',[(d,n['key']) for n in next(x['nodes'] for x in docs if x['id']==d)],'document_summary')
case('empty','What is the verified Mars sample approval policy?',[])
case('empty','谁批准了未经记载的预算？',[])
case('conflict','Do the two paper methods have identical IoU scores?',[('paper-1','result'),('paper-2','result')],'comparison')
case('conflict','Does 4 C apply unconditionally to frozen samples?',[('rule-2','main'),('rule-2','exception')])
for d,k,q in [('rule-1','main','第七条'),('paper-1','formula','L_topo 0.3'),('markdown-1','code','epsilon 1e-8'),('rule-2','table','Temperature Maximum time')]:case('term',q,[(d,k)])
assert len(docs)==12 and len(cases)==40
payload={'fixtureVersion':'rag-gold-v1','license':'synthetic repository-owned fixtures','graderVersion':'rag-span-v1','documents':manifest,'cases':cases}
(OUT/'manifest.json').write_text(json.dumps(payload,ensure_ascii=False,indent=2),encoding='utf-8')
print(json.dumps({'documents':len(docs),'cases':len(cases),'manifest':str(OUT/'manifest.json')}))
