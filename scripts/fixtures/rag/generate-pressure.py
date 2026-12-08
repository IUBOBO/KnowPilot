"""Repository-owned 100-page stress fixture; never part of the 12-document quality denominator."""
import pathlib
import sys
from reportlab.pdfgen import canvas
root=pathlib.Path(__file__).resolve().parents[3]
path=pathlib.Path(sys.argv[1]).resolve()
if not path.is_relative_to(root/'tmp'):raise ValueError('Pressure fixture must stay in workspace tmp')
path.parent.mkdir(parents=True,exist_ok=True)
pdf=canvas.Canvas(str(path),pagesize=(595,842),invariant=1)
for page in range(100):
    pdf.setFont('Helvetica-Bold',15);pdf.drawString(40,790,f'Synthetic stress document - section {page+1}')
    pdf.setFont('Helvetica',11)
    for row in range(30):
        pdf.drawString(40,755-row*20,f'Section {page+1}, record {row+1}: retain this measured value and its context.')
    pdf.drawString(40,90,'Exception: never infer complete coverage from a few retrieved paragraphs.')
    pdf.drawString(40,65,f'PRESSURE_SECTION_END_{page+1:03}')
    pdf.showPage()
pdf.save()
print('Generated synthetic pressure fixture: 100 pages')
