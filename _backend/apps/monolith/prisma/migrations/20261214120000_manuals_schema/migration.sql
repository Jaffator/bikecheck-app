-- Manuals (ADR 0050): pgvector and an empty `manuals` schema. Prisma manages nothing inside it;
-- the ingest script creates the chunks table, and production gets it from a pg_dump.
CREATE EXTENSION IF NOT EXISTS vector;
CREATE SCHEMA IF NOT EXISTS manuals;
