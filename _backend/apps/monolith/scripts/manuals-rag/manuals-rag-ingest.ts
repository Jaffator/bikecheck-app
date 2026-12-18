// Converted Manuals into the `manuals` schema (#423, ADR 0050): clean, chunk with a context
// header, embed, store with PGVectorStore. Incremental by content hash: an unchanged Manual is
// skipped, a changed one replaced, the chunks of a deleted or no longer indexed PDF removed.
//
//   npm run manuals:ingest [-- MANUALS_DIR]     # default D:/Projects/Bikecheck_rag_data
//
// Needs the dev database (pgvector image, migrations applied) and OPENAI_API_KEY.
import { config } from 'dotenv';
import { createHash } from 'crypto';
import { existsSync, readFileSync } from 'fs';
import { resolve } from 'path';
import { Document } from '@langchain/core/documents';
import { Pool } from 'pg';
import {
  ANY_YEAR_FROM,
  ANY_YEAR_TO,
  EMBEDDING_DIMENSIONS,
  MANUALS_SCHEMA,
  MANUALS_TABLE,
  manualsStore,
  type ManualChunkMetadata,
} from '../../src/ai-core/manual-search';
import { chunkManual, type ManualMeta } from './manuals-rag-chunk';
import { DEFAULT_MANUALS_DIR, convertedManuals, type ManualFile } from './manuals-rag-files';

config({ path: resolve(__dirname, '../../.env') });

const TABLE = `${MANUALS_SCHEMA}.${MANUALS_TABLE}`;
const PARALLEL = 4;
// Part of every hash: raise it when chunking changes, and every Manual is ingested again.
const CHUNKER_VERSION = '2';

// ---------- Table ----------
// PGVectorStore creates the table; full-text column and indexes are added here, idempotently.
async function ensureTable(pool: Pool): Promise<void> {
  await manualsStore(pool).ensureTableInDatabase(EMBEDDING_DIMENSIONS);
  await pool.query(`
    ALTER TABLE ${TABLE} ADD COLUMN IF NOT EXISTS tsv tsvector
      GENERATED ALWAYS AS (to_tsvector('english', text)) STORED;
    CREATE INDEX IF NOT EXISTS chunks_tsv ON ${TABLE} USING gin (tsv);
    CREATE INDEX IF NOT EXISTS chunks_embedding ON ${TABLE} USING hnsw (embedding vector_cosine_ops);
    CREATE INDEX IF NOT EXISTS chunks_source ON ${TABLE} ((metadata->>'source'));
  `);
}

// ---------- One Manual ----------
// Old chunks go first; when the new ones fail half-way, they go too, so the next run tries again.
async function ingestManual(pool: Pool, file: ManualFile, hash: string): Promise<number> {
  const markdown = readFileSync(file.markdown, 'utf-8');
  const meta = JSON.parse(readFileSync(file.meta, 'utf-8')) as ManualMeta;
  const chunks = await chunkManual(markdown, meta);
  const documents = chunks.map(
    (chunk) =>
      new Document<ManualChunkMetadata>({
        pageContent: chunk.text,
        metadata: {
          source: file.source,
          brand: meta.brand,
          products: meta.products,
          componentType: meta.componentType,
          yearFrom: meta.yearFrom ?? ANY_YEAR_FROM,
          yearTo: meta.yearTo ?? ANY_YEAR_TO,
          page: chunk.page,
          pageTo: chunk.pageTo,
          section: chunk.section,
          hash,
        },
      }),
  );

  await pool.query(`DELETE FROM ${TABLE} WHERE metadata->>'source' = $1`, [file.source]);
  try {
    if (documents.length > 0) await manualsStore(pool).addDocuments(documents);
  } catch (error) {
    await pool.query(`DELETE FROM ${TABLE} WHERE metadata->>'source' = $1`, [file.source]);
    throw error;
  }

  return documents.length;
}

async function main(): Promise<void> {
  const root = process.argv[2] ?? DEFAULT_MANUALS_DIR;
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  await ensureTable(pool);

  // What is stored now: one hash per Manual.
  const stored = await pool.query<{ source: string; hash: string }>(
    `SELECT metadata->>'source' AS source, min(metadata->>'hash') AS hash FROM ${TABLE} GROUP BY 1`,
  );
  const storedHash = new Map(stored.rows.map((row) => [row.source, row.hash]));

  // Chunks of a Manual no longer listed: its PDF is gone, or it is not indexed any more.
  const files = convertedManuals(root);
  const listed = new Set(files.map((file) => file.source));
  const removed = [...storedHash.keys()].filter((source) => !listed.has(source));
  for (const source of removed) {
    await pool.query(`DELETE FROM ${TABLE} WHERE metadata->>'source' = $1`, [source]);
    console.log(`removed ${source}`);
  }

  const withoutMeta = files.filter((file) => !existsSync(file.meta));
  if (withoutMeta.length > 0)
    console.log(`${withoutMeta.length} Manuals skipped without .meta.json (npm run manuals:meta)`);

  // The hash covers the chunker, the text and the metadata, so a hand-edited .meta.json is ingested again.
  const todo = files
    .filter((file) => existsSync(file.meta))
    .map((file) => ({
      file,
      hash: createHash('sha256')
        .update(CHUNKER_VERSION)
        .update(readFileSync(file.markdown))
        .update(readFileSync(file.meta))
        .digest('hex'),
    }))
    .filter(({ file, hash }) => storedHash.get(file.source) !== hash);
  console.log(`${todo.length} Manuals to ingest, ${files.length - withoutMeta.length - todo.length} unchanged`);

  const failed: string[] = [];
  let done = 0;
  for (let start = 0; start < todo.length; start += PARALLEL) {
    await Promise.all(
      todo.slice(start, start + PARALLEL).map(async ({ file, hash }) => {
        try {
          const count = await ingestManual(pool, file, hash);
          done += 1;
          console.log(`[${done}/${todo.length}] ${String(count).padStart(4)} chunks  ${file.source}`);
        } catch (error) {
          failed.push(file.source);
          console.log(`FAILED ${file.source}: ${(error as Error).message}`);
        }
      }),
    );
  }

  const total = await pool.query<{ count: string }>(`SELECT count(*) AS count FROM ${TABLE}`);
  console.log(`done, ${failed.length} failed, ${total.rows[0].count} chunks stored`);
  failed.forEach((source) => console.log(`  failed: ${source}`));
  await pool.end();
}

void main();
