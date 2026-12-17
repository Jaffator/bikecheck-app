// Imported first in main.ts: OpenTelemetry has to be up before the code it traces loads.
import dotenv from 'dotenv';
import { startTracing } from './ai-core/tracing';

// Nest's ConfigModule reads .env too late for this; Docker env wins in prod.
if (process.env.NODE_ENV !== 'test') dotenv.config({ path: 'apps/monolith/.env', quiet: true });

startTracing();
