import { existsSync, readdirSync } from 'fs';
import { join, relative } from 'path';
import type { ManualBrand } from '../../src/ai-core/manual-search';

// Where the Manuals live on the owner's PC (outside git), and how one is found there.

export const DEFAULT_MANUALS_DIR = 'D:/Projects/Bikecheck_rag_data';

export interface ManualFile {
  // Relative path of the PDF with forward slashes: the Manual's key in the database.
  source: string;
  pdf: string;
  markdown: string;
  meta: string;
}

// Part numbers, not service steps: thousands of chunks that crowd the real Manuals out of search.
const NOT_INDEXED = /spare parts? catalog/i;

// ---------- Every converted Manual under the root ----------
// A PDF without its .md (manuals-rag-convert.py has not reached it) is left for the next run.
export function convertedManuals(root: string): ManualFile[] {
  const walk = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
      entry.isDirectory() ? walk(join(dir, entry.name)) : [join(dir, entry.name)],
    );

  return walk(root)
    .filter((path) => path.toLowerCase().endsWith('.pdf'))
    .map((pdf) => {
      const base = pdf.slice(0, -'.pdf'.length);
      return {
        source: relative(root, pdf).replace(/\\/g, '/'),
        pdf,
        markdown: `${base}.md`,
        meta: `${base}.meta.json`,
      };
    })
    .filter((file) => !NOT_INDEXED.test(file.source) && existsSync(file.markdown))
    .sort((a, b) => a.source.localeCompare(b.source));
}

// ---------- Brand from the folder ----------
// The top folder is the brand; under SRAM/ the subfolder is (RockShox, Zipp, …). A folder that is
// no brand (e.g. SRAM's download dump) gives null, and the metadata model reads it from the Manual.
const FOLDER_BRANDS: Record<string, ManualBrand> = {
  'dt swiss': 'DT Swiss',
  dvo: 'DVO',
  fox: 'Fox',
  shimano: 'Shimano',
  sram: 'SRAM',
  rockshox: 'RockShox',
  zipp: 'Zipp',
  truvativ: 'Truvativ',
  quarq: 'Quarq',
  avid: 'Avid',
};

export function brandFromPath(source: string): ManualBrand | null {
  const [top, sub] = source.split('/');
  const folder = top.toLowerCase() === 'sram' ? sub : top;

  return FOLDER_BRANDS[folder.toLowerCase()] ?? null;
}
