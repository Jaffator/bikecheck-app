// What each Manual is about, into <name>.meta.json next to its PDF (#423): products, component
// type and model years, read by one cheap model call from the start of the converted Markdown.
// Brand comes from the folder. The files are hand-editable and never overwritten.
//
//   npm run manuals:meta [-- MANUALS_DIR]      # default D:/Projects/Bikecheck_rag_data
import { config } from 'dotenv';
import { existsSync, readFileSync, writeFileSync } from 'fs';
import { basename, resolve } from 'path';
import { ChatOpenAI } from '@langchain/openai';
import { z } from 'zod';
import { MANUAL_BRANDS } from '../../src/ai-core/manual-search';
import type { ManualMeta } from './manuals-rag-chunk';
import { DEFAULT_MANUALS_DIR, brandFromPath, convertedManuals, type ManualFile } from './manuals-rag-files';

config({ path: resolve(__dirname, '../../.env') });

const MODEL = 'gpt-6-luna';
// The title page and the table of contents are enough to name the product and its years.
const HEAD_CHARS = 6_000;
const PARALLEL = 8;

const metaSchema = z
  .object({
    brand: z
      .enum(MANUAL_BRANDS)
      .describe("The product's brand. SRAM's own brands are separate: RockShox, Zipp, Truvativ, Quarq, Avid."),
    products: z
      .string()
      .describe('The product names the Manual covers, comma-separated, without the brand, e.g. "Reba RL, Reba Gold".'),
    componentType: z
      .string()
      .describe(
        'What kind of part, in lowercase English, e.g. "fork", "rear shock", "dropper post", "hub", "rim", "wheel", ' +
          '"disc brake", "rear derailleur", "shifter", "crankset", "chain", "cassette", "power meter".',
      ),
    yearFrom: z
      .number()
      .int()
      .nullable()
      .describe('First model year covered; "2026+" means 2026. null when no year is named.'),
    yearTo: z
      .number()
      .int()
      .nullable()
      .describe('Last model year covered. null for an open range ("2026+") or when no year is named.'),
  })
  .meta({ title: 'manual_meta' });

// ---------- One Manual's metadata ----------
async function readMeta(model: ChatOpenAI, file: ManualFile): Promise<ManualMeta> {
  const head = readFileSync(file.markdown, 'utf-8').slice(0, HEAD_CHARS);
  const folderBrand = brandFromPath(file.source);
  const extract = model.withStructuredOutput(metaSchema);
  const meta = await extract.invoke([
    {
      role: 'system',
      content:
        "You read the start of a bicycle manufacturer's Manual and say what it covers. Use only what the " +
        'file name and the text say; never guess a year.',
    },
    { role: 'user', content: `File: ${file.source}\n\n${head}` },
  ]);

  // The folder knows the brand better than a title page does.
  return { ...meta, brand: folderBrand ?? meta.brand };
}

async function main(): Promise<void> {
  const root = process.argv[2] ?? DEFAULT_MANUALS_DIR;
  const todo = convertedManuals(root).filter((file) => !existsSync(file.meta));
  console.log(`${todo.length} Manuals without metadata under ${root}`);

  const model = new ChatOpenAI({ model: MODEL, useResponsesApi: true });
  const failed: string[] = [];
  let done = 0;
  // A few at a time: fast enough, and well under the rate limit.
  for (let start = 0; start < todo.length; start += PARALLEL) {
    await Promise.all(
      todo.slice(start, start + PARALLEL).map(async (file) => {
        try {
          const meta = await readMeta(model, file);
          writeFileSync(file.meta, `${JSON.stringify(meta, null, 2)}\n`);
          done += 1;
          console.log(
            `[${done}/${todo.length}] ${meta.brand} | ${meta.products} | ${meta.componentType} | ${meta.yearFrom ?? '-'}–${meta.yearTo ?? '-'}  ${basename(file.pdf)}`,
          );
        } catch (error) {
          failed.push(file.source);
          console.log(`FAILED ${file.source}: ${(error as Error).message}`);
        }
      }),
    );
  }

  console.log(`done, ${failed.length} failed`);
  failed.forEach((source) => console.log(`  failed: ${source}`));
}

void main();
