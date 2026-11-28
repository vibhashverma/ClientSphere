"""Renders reports/project-explanation/*.md to PDF with reportlab (cover, TOC, headers/footers, tables, images)."""
import pathlib
import re
import sys

import matplotlib
from reportlab.lib import colors
from reportlab.lib.enums import TA_CENTER
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import cm
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.platypus import Image, PageBreak, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle, Preformatted
from reportlab.platypus.tableofcontents import TableOfContents

SRC = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else "reports/project-explanation/ClientSphere_Complete_Project_Explanation.md")
OUT = SRC.with_suffix(".pdf")
fd = pathlib.Path(matplotlib.get_data_path()) / "fonts" / "ttf"
pdfmetrics.registerFont(TTFont("DV", str(fd / "DejaVuSans.ttf")))
pdfmetrics.registerFont(TTFont("DV-B", str(fd / "DejaVuSans-Bold.ttf")))
pdfmetrics.registerFont(TTFont("DV-M", str(fd / "DejaVuSansMono.ttf")))
pdfmetrics.registerFontFamily("DV", normal="DV", bold="DV-B", italic="DV", boldItalic="DV-B")

ss = getSampleStyleSheet()
body = ParagraphStyle("body", parent=ss["BodyText"], fontName="DV", fontSize=9, leading=13, spaceAfter=5)
bullet = ParagraphStyle("bullet", parent=body, leftIndent=14, bulletIndent=4)
h2 = ParagraphStyle("h2", parent=body, fontName="DV-B", fontSize=14, leading=18, spaceBefore=14, spaceAfter=6, textColor=colors.HexColor("#1e3a8a"))
cell = ParagraphStyle("cell", parent=body, fontSize=7.8, leading=10, spaceAfter=0)
cellh = ParagraphStyle("cellh", parent=cell, fontName="DV-B", textColor=colors.white)
code = ParagraphStyle("code", parent=body, fontName="DV-M", fontSize=7.5, leading=9.5)
title = ParagraphStyle("title", parent=body, fontName="DV-B", fontSize=30, leading=36, alignment=TA_CENTER, textColor=colors.HexColor("#1e3a8a"))
sub = ParagraphStyle("sub", parent=body, fontSize=13, leading=18, alignment=TA_CENTER)


def inline(t):
    t = t.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
    t = re.sub(r"\*\*(.+?)\*\*", r"<b>\1</b>", t)
    t = re.sub(r"`([^`]+)`", r'<font face="DV-M" size="8">\1</font>', t)
    return t


class Doc(SimpleDocTemplate):
    def afterFlowable(self, f):
        if isinstance(f, Paragraph) and f.style.name == "h2":
            self.notify("TOCEntry", (0, f.getPlainText(), self.page))


def deco(canvas, doc):
    canvas.saveState()
    canvas.setFont("DV", 7.5)
    canvas.setFillColor(colors.HexColor("#64748b"))
    if doc.page > 1:
        canvas.drawString(2 * cm, A4[1] - 1.3 * cm, "ClientSphere: Complete Project Explanation")
        canvas.drawRightString(A4[0] - 2 * cm, A4[1] - 1.3 * cm, "Synthetic data. Labels: Verified / Sandbox-Mock / Not executed")
        canvas.drawCentredString(A4[0] / 2, 1.1 * cm, f"Page {doc.page}")
    canvas.restoreState()


lines = SRC.read_text(encoding="utf8").splitlines()
story = []
toc = TableOfContents()
toc.levelStyles = [ParagraphStyle("t0", fontName="DV", fontSize=9, leading=14, leftIndent=10)]
first_h1 = True
i = 0
base = SRC.parent
while i < len(lines):
    ln = lines[i]
    if ln.startswith("# ") and first_h1:
        first_h1 = False
        story += [Spacer(1, 5 * cm), Paragraph("ClientSphere", title), Spacer(1, 0.6 * cm), Paragraph(inline(ln[2:].split(": ", 1)[-1]), sub), Spacer(1, 1 * cm)]
        # intro paragraph(s) until next ##
        i += 1
        buf = []
        while i < len(lines) and not lines[i].startswith("## "):
            if lines[i].strip():
                buf.append(lines[i])
            i += 1
        for b in buf:
            story.append(Paragraph(inline(b), ParagraphStyle("c", parent=sub, fontSize=10, leading=14)))
        story += [Spacer(1, 1.2 * cm), Paragraph("Technologies: Next.js, React, TypeScript, Express, FastAPI, PostgreSQL, Playwright", sub), Paragraph("Completion date of this document: 2026-11-28", sub), PageBreak(),
                  Paragraph("Contents", ParagraphStyle("h2x", parent=h2)), toc, PageBreak()]
        continue
    if ln.startswith("## "):
        story.append(Paragraph(inline(ln[3:]), h2)); i += 1; continue
    if ln.startswith("!["):
        m = re.match(r"!\[(.*?)\]\((.*?)\)", ln)
        p = (base / m.group(2)).resolve()
        if p.exists():
            from PIL import Image as PI
            w, h = PI.open(p).size
            maxw = 15.5 * cm
            sc = min(maxw / w, 9 * cm / h)
            story += [Image(str(p), width=w * sc, height=h * sc), Paragraph(f"<i>{inline(m.group(1))}</i>", ParagraphStyle("cap", parent=body, fontSize=7.5, alignment=TA_CENTER)), Spacer(1, 4)]
        else:
            story.append(Paragraph(f"[missing image: {m.group(2)}]", body))
        i += 1; continue
    if ln.startswith("|"):
        rows = []
        while i < len(lines) and lines[i].startswith("|"):
            if not re.match(r"^\|[\s\-|:]+\|$", lines[i]):
                rows.append([c.strip() for c in lines[i].strip().strip("|").split("|")])
            i += 1
        n = len(rows[0])
        data = [[Paragraph(inline(c), cellh if r == 0 else cell) for c in row + [""] * (n - len(row))] for r, row in enumerate(rows)]
        width = 17 * cm
        t = Table(data, colWidths=[width / n] * n, repeatRows=1)
        t.setStyle(TableStyle([("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#1e3a8a")), ("GRID", (0, 0), (-1, -1), 0.4, colors.HexColor("#cbd5e1")),
                               ("VALIGN", (0, 0), (-1, -1), "TOP"), ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, colors.HexColor("#f1f5f9")])]))
        story += [t, Spacer(1, 6)]
        continue
    if ln.startswith("- "):
        story.append(Paragraph(inline(ln[2:]), bullet, bulletText="•")); i += 1; continue
    if ln.startswith("```"):
        i += 1; buf = []
        while not lines[i].startswith("```"):
            buf.append(lines[i]); i += 1
        story.append(Preformatted("\n".join(buf), code)); i += 1; continue
    if ln.strip():
        story.append(Paragraph(inline(ln), body))
    i += 1

doc = Doc(str(OUT), pagesize=A4, leftMargin=2 * cm, rightMargin=2 * cm, topMargin=2 * cm, bottomMargin=1.8 * cm, title="ClientSphere: Complete Project Explanation", author="ClientSphere project")
doc.multiBuild(story, onFirstPage=deco, onLaterPages=deco)
print("wrote", OUT)
