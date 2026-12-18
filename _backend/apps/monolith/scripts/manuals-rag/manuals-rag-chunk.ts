import { RecursiveCharacterTextSplitter } from '@langchain/textsplitters';
import { lexer, type Tokens } from 'marked';
import type { ManualBrand } from '../../src/ai-core/manual-search';

// One Manual's Markdown (from manuals-rag-convert.py) to the chunks the search reads. Pure, so it is tested
// without files, a database or embeddings.

// What a Manual is about, from <name>.meta.json. A null year is an open end; both null = every year.
export interface ManualMeta {
  brand: ManualBrand;
  products: string;
  componentType: string;
  yearFrom: number | null;
  yearTo: number | null;
}

export interface ManualChunk {
  text: string;
  // First and last page the chunk's text is on; a chunk often runs over a page break.
  page: number;
  pageTo: number;
  section: string;
}

const CHUNK_SIZE = 1500;
const CHUNK_OVERLAP = 200;
const PAGE_MARKER = /^<!-- page (\d+) -->$/;
const DOCLING_COMMENT = /^<!-- .* -->$/;
const HEADING = /^#{1,6}\s+(.+)$/;

// ---------- Clean ----------
// LF only, and tables rebuilt without Docling's cell padding, which is mostly spaces. A table keeps
// its line count, so line numbers still lead to the right page.
export function cleanMarkdown(markdown: string): string {
  const tokens = lexer(markdown.replace(/\r\n?/g, '\n'));

  return tokens
    .map((token) => {
      if (token.type !== 'table') return token.raw;

      const table = token as Tokens.Table;
      const row = (cells: string[]): string => `| ${cells.map((cell) => cell.replace(/\|/g, '\\|')).join(' | ')} |`;
      const trailing = table.raw.match(/\n*$/)?.[0] ?? '';
      const lines = [
        row(table.header.map((cell) => cell.text)),
        row(table.header.map(() => '---')),
        ...table.rows.map((cells) => row(cells.map((cell) => cell.text))),
      ];

      return lines.join('\n') + trailing;
    })
    .join('');
}

// ---------- Context header ----------
// Put in front of every chunk, so a passage about "the top cap" still says which fork and year.
export function contextHeader(meta: ManualMeta, section: string): string {
  const years =
    meta.yearFrom === null && meta.yearTo === null
      ? ''
      : meta.yearTo === null
        ? `, model years ${meta.yearFrom} and later`
        : `, model years ${meta.yearFrom ?? meta.yearTo}–${meta.yearTo}`;

  return `${meta.brand} ${meta.products} ${meta.componentType}${years} | Section: ${section}`;
}

// ---------- Chunk ----------
// Heading-aware split; each chunk carries the pages it spans and the last heading above it.
export async function chunkManual(markdown: string, meta: ManualMeta, chunkSize = CHUNK_SIZE): Promise<ManualChunk[]> {
  const lines = cleanMarkdown(markdown).split('\n');

  // Page and section per line; Docling's comments become empty lines so the numbering holds.
  const pageOfLine: number[] = [];
  const sectionOfLine: string[] = [];
  let page = 1;
  let section = '';
  const text = lines
    .map((line) => {
      const trimmed = line.trim();
      const marker = PAGE_MARKER.exec(trimmed);
      if (marker) page = Number(marker[1]);
      const heading = HEADING.exec(trimmed);
      if (heading) section = heading[1].trim();
      pageOfLine.push(page);
      sectionOfLine.push(section);

      return DOCLING_COMMENT.test(trimmed) ? '' : line;
    })
    .join('\n');

  const splitter = RecursiveCharacterTextSplitter.fromLanguage('markdown', {
    chunkSize,
    chunkOverlap: Math.min(CHUNK_OVERLAP, Math.floor(chunkSize / 5)),
  });
  const documents = await splitter.createDocuments([text]);

  return documents
    .filter((document) => document.pageContent.trim() !== '')
    .map((document) => {
      const { lines: span } = (document.metadata as { loc: { lines: { from: number; to: number } } }).loc;
      const from = span.from - 1;
      const chunkSection = sectionOfLine[from] || meta.products;

      return {
        text: `${contextHeader(meta, chunkSection)}\n\n${document.pageContent.trim()}`,
        page: pageOfLine[from],
        pageTo: pageOfLine[span.to - 1],
        section: chunkSection,
      };
    });
}
