"""PDF Manuals -> Markdown with Docling (#423, ADR 0050).

Writes <name>.md next to each PDF, with a `<!-- page N -->` marker before every page so chunks can
cite their page. Converts only PDFs with no .md or an older one, so a run can stop and go on.

  python manuals-rag-convert.py [MANUALS_DIR]      # default D:/Projects/Bikecheck_rag_data

Fast settings: OCR off, tables in FAST mode, no picture models, CUDA when there is one.
"""

import os
import sys
import time
from pathlib import Path

from docling.datamodel.accelerator_options import AcceleratorDevice, AcceleratorOptions
from docling.datamodel.base_models import InputFormat
from docling.datamodel.pipeline_options import PdfPipelineOptions, TableFormerMode
from docling.document_converter import DocumentConverter, PdfFormatOption

DEFAULT_DIR = "D:/Projects/Bikecheck_rag_data"
PAGE_MARKER = "<!-- page {} -->"


# ---------- Converter ----------
# One converter for the whole run: the models load once.
def build_converter() -> DocumentConverter:
    options = PdfPipelineOptions()
    options.do_ocr = False
    options.do_table_structure = True
    options.table_structure_options.mode = TableFormerMode.FAST
    options.do_picture_classification = False
    options.do_picture_description = False
    options.generate_picture_images = False
    options.document_timeout = 600
    options.accelerator_options = AcceleratorOptions(device=AcceleratorDevice.AUTO)

    return DocumentConverter(format_options={InputFormat.PDF: PdfFormatOption(pipeline_options=options)})


# ---------- Whether a PDF still needs converting ----------
def is_stale(pdf: Path) -> bool:
    md = pdf.with_suffix(".md")
    return not md.exists() or md.stat().st_mtime < pdf.stat().st_mtime


# ---------- One PDF to Markdown, page by page ----------
# Written to a temp file first, so a crash never leaves a half .md that looks done.
def convert(converter: DocumentConverter, pdf: Path) -> int:
    doc = converter.convert(str(pdf)).document
    pages = [
        f"{PAGE_MARKER.format(page_no)}\n\n{doc.export_to_markdown(page_no=page_no)}"
        for page_no in sorted(doc.pages.keys())
    ]

    tmp = pdf.with_suffix(".md.tmp")
    tmp.write_text("\n\n".join(pages), encoding="utf-8")
    os.replace(tmp, pdf.with_suffix(".md"))
    return len(pages)


def main() -> None:
    root = Path(sys.argv[1] if len(sys.argv) > 1 else DEFAULT_DIR)
    todo = [pdf for pdf in sorted(root.rglob("*.pdf")) if is_stale(pdf)]
    print(f"{len(todo)} PDFs to convert under {root}", flush=True)

    converter = build_converter()
    failed: list[str] = []
    for index, pdf in enumerate(todo, start=1):
        started = time.perf_counter()
        try:
            pages = convert(converter, pdf)
            print(f"[{index}/{len(todo)}] {pages:4d} p {time.perf_counter() - started:6.1f}s  {pdf.relative_to(root)}", flush=True)
        except Exception as error:  # one broken PDF must not stop the run
            failed.append(str(pdf.relative_to(root)))
            print(f"[{index}/{len(todo)}] FAILED {pdf.relative_to(root)}: {error}", flush=True)

    print(f"done, {len(failed)} failed", flush=True)
    for name in failed:
        print(f"  failed: {name}", flush=True)


if __name__ == "__main__":
    main()
