# Manuals are filled at home and pushed to production as a dump

The AI chat searches Manuals (#423): about 1,150 manufacturer PDFs (4.5 GB) turned into chunks with
embeddings. **The chunks live in their own Postgres schema `manuals`, written by LangChain's
`PGVectorStore` and not managed by Prisma. They are built on the owner's PC and reach production as a
`pg_dump` of that schema (`npm run manuals:push`).** Prisma only creates the `vector` extension and
the schema; production runs the `pgvector/pgvector:pg18` image.

## Considered options

- **Prisma model with `Unsupported("vector")` and hand-written SQL**: Prisma cannot read or write the
  column anyway, so it would add a model without any of Prisma's help. Dropped for `PGVectorStore`,
  which the tested RAG recipe uses as is.
- **Ingest straight into the production database**: production Postgres is not on a host port and the
  deploy SSH key runs only `deploy.sh`, so it would mean opening the database or a root tunnel.
- **Ingest on the server**: the PDFs, Docling and the metadata files would all have to go there.
- **Dump as a GitHub Release asset restored by `deploy.sh`**: a new part of the deploy pipeline for
  data that changes a few PDFs at a time, by one person.

## Consequences

- Production gets exactly what passed the retrieval eval locally; embeddings are paid for once.
- `manuals:push` checks the chunk count on production against the local one, and `/health` reports
  `manualsChunks`, so a missing or stale push shows without SSH.
- Updating Manuals needs the owner's PC, the data folder and root SSH to the server.
