import type { Provider } from '@nestjs/common';
import type { BaseCheckpointSaver } from '@langchain/langgraph';
import { PostgresSaver } from '@langchain/langgraph-checkpoint-postgres';
import { Pool } from 'pg';

// The saved state of paused graphs, shared by every graph. It lives in its own `langgraph`
// schema, which Prisma does not manage; setup() creates the schema and tables once, idempotently.
export const CHECKPOINTER = Symbol('CHECKPOINTER');

// Any fixed number: app instances (and parallel e2e workers) queue on it instead of racing setup().
const SETUP_LOCK = 4180418;

export const checkpointerProvider: Provider = {
  provide: CHECKPOINTER,
  useFactory: async (): Promise<BaseCheckpointSaver> => {
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString) throw new Error('DATABASE_URL is not defined in environment variables');

    const pool = new Pool({ connectionString });
    const saver = new PostgresSaver(pool, undefined, { schema: 'langgraph' });

    const lock = await pool.connect();
    try {
      await lock.query('SELECT pg_advisory_lock($1)', [SETUP_LOCK]);
      await saver.setup();
    } finally {
      await lock.query('SELECT pg_advisory_unlock($1)', [SETUP_LOCK]);
      lock.release();
    }

    return saver;
  },
};
