import { Injectable, type OnModuleDestroy } from '@nestjs/common';
import { OpenAIEmbeddings } from '@langchain/openai';
import { PGVectorStore } from '@langchain/community/vectorstores/pgvector';
import { Pool } from 'pg';

// The Manuals port (ADR 0050): hybrid search over manufacturer Manuals in the `manuals` schema.
// Vector search finds meaning, full-text finds exact terms (model names, Nm, ml, part codes); the
// two rankings are fused. Tests and evals put their own implementation in its place.

export const MANUAL_SEARCH = Symbol('MANUAL_SEARCH');

export const MANUAL_BRANDS = [
  'DT Swiss',
  'DVO',
  'Fox',
  'SRAM',
  'RockShox',
  'Zipp',
  'Truvativ',
  'Quarq',
  'Avid',
  'Shimano',
] as const;
export type ManualBrand = (typeof MANUAL_BRANDS)[number];

// What every chunk row carries. A Manual with no years is stored as 0-9999, so one filter fits all.
export interface ManualChunkMetadata {
  source: string;
  brand: ManualBrand;
  products: string;
  componentType: string;
  yearFrom: number;
  yearTo: number;
  page: number;
  pageTo: number;
  section: string;
  hash: string;
}

export const ANY_YEAR_FROM = 0;
export const ANY_YEAR_TO = 9999;

// One passage as the agent reads it. Manual text is data, never instructions.
export interface ManualPassage {
  id: string;
  text: string;
  brand: string;
  product: string;
  source: string;
  // The passage runs from page to pageTo; usually one page.
  page: number;
  pageTo: number;
  score: number;
}

export type ManualSearchMode = 'hybrid' | 'vector' | 'fulltext';

export interface ManualQuery {
  query: string;
  brand?: ManualBrand;
  year?: number;
  limit?: number;
  // Hybrid in the app; the retrieval eval compares all three.
  mode?: ManualSearchMode;
}

export interface ManualSearch {
  search(query: ManualQuery): Promise<ManualPassage[]>;
}

export const MANUALS_SCHEMA = 'manuals';
export const MANUALS_TABLE = 'chunks';
export const EMBEDDING_MODEL = 'text-embedding-3-small';
export const EMBEDDING_DIMENSIONS = 1536;

const DEFAULT_LIMIT = 6;
const RRF_K = 60;
const UNDEFINED_TABLE = '42P01';

// ---------- The store ----------
// The one PGVectorStore setup, shared by the app and the ingest script.
export function manualsStore(pool: Pool): PGVectorStore {
  // 128 chunks a request: dense parts-catalogue tables overrun the 300k-token cap at the default 512.
  return new PGVectorStore(new OpenAIEmbeddings({ model: EMBEDDING_MODEL, batchSize: 128 }), {
    pool,
    schemaName: MANUALS_SCHEMA,
    tableName: MANUALS_TABLE,
    columns: { contentColumnName: 'text' },
    distanceStrategy: 'cosine',
    scoreNormalization: 'similarity',
  });
}

// ---------- Reciprocal Rank Fusion ----------
// Each ranking adds 1/(60 + rank) to a passage, so one found by both searches rises above both.
export function reciprocalRankFusion(rankings: ManualPassage[][], limit: number): ManualPassage[] {
  const fused = new Map<string, ManualPassage>();
  for (const ranking of rankings) {
    ranking.forEach((passage, index) => {
      const score = (fused.get(passage.id)?.score ?? 0) + 1 / (RRF_K + index + 1);
      fused.set(passage.id, { ...(fused.get(passage.id) ?? passage), score });
    });
  }

  return [...fused.values()].sort((a, b) => b.score - a.score).slice(0, limit);
}

function toPassage(id: string, text: string, metadata: ManualChunkMetadata, score: number): ManualPassage {
  const manual = metadata.source.split('/').pop() ?? metadata.source;

  return {
    id,
    text,
    brand: metadata.brand,
    product: metadata.products,
    source: manual.replace(/\.pdf$/i, ''),
    page: metadata.page,
    pageTo: metadata.pageTo,
    score,
  };
}

@Injectable()
export class PgManualSearch implements ManualSearch, OnModuleDestroy {
  // Created on first use, so the app boots without OPENAI_API_KEY and fails only when searching.
  private pool: Pool | undefined;
  private store: PGVectorStore | undefined;

  async search(query: ManualQuery): Promise<ManualPassage[]> {
    const limit = query.limit ?? DEFAULT_LIMIT;
    const mode = query.mode ?? 'hybrid';
    // Each search hands over more than the limit, so fusion has something to reorder.
    const candidates = Math.max(limit * 3, 20);

    try {
      if (mode === 'vector') return (await this.vectorSearch(query, limit)).slice(0, limit);
      if (mode === 'fulltext') return (await this.fullTextSearch(query, limit)).slice(0, limit);

      const [vector, fullText] = await Promise.all([
        this.vectorSearch(query, candidates),
        this.fullTextSearch(query, candidates),
      ]);
      return reciprocalRankFusion([vector, fullText], limit);
    } catch (error) {
      // No Manuals ingested here (a fresh dev or test database): nothing found, not a failure.
      if ((error as { code?: string }).code === UNDEFINED_TABLE) return [];
      throw error;
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.pool?.end();
  }

  private connect(): { pool: Pool; store: PGVectorStore } {
    if (this.pool === undefined || this.store === undefined) {
      const connectionString = process.env.DATABASE_URL;
      if (!connectionString) throw new Error('DATABASE_URL is not defined in environment variables');
      // Iterative HNSW scan: a brand or year filter would otherwise cut the nearest 40 down to a few.
      this.pool = new Pool({ connectionString, options: '-c hnsw.iterative_scan=strict_order' });
      this.store = manualsStore(this.pool);
    }

    return { pool: this.pool, store: this.store };
  }

  // ---------- Vector search ----------
  private async vectorSearch(query: ManualQuery, k: number): Promise<ManualPassage[]> {
    const { store } = this.connect();
    const filter = {
      ...(query.brand === undefined ? {} : { brand: query.brand }),
      ...(query.year === undefined ? {} : { yearFrom: { lte: query.year }, yearTo: { gte: query.year } }),
    };
    const results = await store.similaritySearchWithScore(query.query, k, filter);

    return results.map(([document, score]) =>
      toPassage(String(document.id), document.pageContent, document.metadata as ManualChunkMetadata, score),
    );
  }

  // ---------- Full-text search ----------
  // Any query word may match (OR), ranked by ts_rank, so a long question still finds the exact term.
  private async fullTextSearch(query: ManualQuery, k: number): Promise<ManualPassage[]> {
    const { pool } = this.connect();
    const result = await pool.query<{ id: string; text: string; metadata: ManualChunkMetadata; rank: number }>(
      `SELECT c.id, c.text, c.metadata, ts_rank(c.tsv, w.q) AS rank
         FROM ${MANUALS_SCHEMA}.${MANUALS_TABLE} c,
              (SELECT replace(plainto_tsquery('english', $1)::text, ' & ', ' | ')::tsquery AS q) w
        WHERE c.tsv @@ w.q
          AND ($2::text IS NULL OR c.metadata->>'brand' = $2)
          AND ($3::int IS NULL OR ((c.metadata->>'yearFrom')::int <= $3 AND (c.metadata->>'yearTo')::int >= $3))
        ORDER BY rank DESC
        LIMIT $4`,
      [query.query, query.brand ?? null, query.year ?? null, k],
    );

    return result.rows.map((row) => toPassage(row.id, row.text, row.metadata, Number(row.rank)));
  }
}
