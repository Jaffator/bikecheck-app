# Testing

Most automated tests live in the backend. Each check below is run from the folder named in its
command.

## Typecheck

```bash
cd _frontend/bikecheck && npx tsc -b
cd _backend && npx tsc --noEmit -p apps/monolith/tsconfig.app.json
```

A bare `npx tsc --noEmit` checks nothing in either app.

## Frontend: unit tests

Pure logic only (no React, no imports beyond types), as `*.test.ts` beside the file, run by
Node's own test runner. `tsconfig.node.json` typechecks them.

```bash
cd _frontend/bikecheck && npm test
```

## Backend: Jest projects

`_backend/jest.config.ts` defines three projects, and the file name decides which project a
test belongs to:

| Project | File | Needs | Run |
|---|---|---|---|
| `UNIT` | `*.unit.test.ts` | nothing | `npx jest --selectProjects=UNIT` |
| `INTEGRATION` | `*.int.test.ts` | Docker | `npx jest --selectProjects=INTEGRATION` |
| `E2E` | `*.e2e.test.ts` | Docker | `npm run test:e2e` |

To run one file:

```bash
npx jest --selectProjects=UNIT --testPathPatterns=bike.service
```

Use `--testPathPatterns=<name>`. The space form (`-- bike.service`) runs the whole suite.

## Unit tests

Unit tests sit next to the code they test (`bike.service.unit.test.ts` beside
`bike.service.ts`) and never touch a database.

- The service is built with `Test.createTestingModule`, and its dependencies are swapped with
  `{ provide: PrismaService, useValue: mockPrisma }`.
- `mockPrisma` is a plain object with only the tables and methods the service calls, each a
  `jest.fn()`. `jest.clearAllMocks()` runs in `beforeEach`.
- Rows come from small factories with overrides, such as `bikeRow({ is_deleted: true })`.
- Ids and dates are named constants at the top of the file (`OWNER_ID`, `STRANGER_ID`), so that
  a test checking another user's data reads clearly.

## Integration and E2E tests

`tests/setup.ts` starts a fresh PostgreSQL on port 5434 and Redis on port 6380 from
`tests/docker-compose.test.yml`. It then runs `prisma migrate deploy`, which also seeds the
catalogue, and `tests/teardown.ts` removes the containers afterwards. Docker Desktop must be
running. These ports differ from the dev ones, so the dev database is never touched.

An E2E test boots the whole `AppModule` the way `main.ts` does (`api` prefix, cookie parser,
`ValidationPipe`). It then calls the API with `supertest` as a newly registered user with a
unique email.

## AI chat evals

These check whether the model picks the right tool and gets the numbers right. They are run by
hand, cost tokens and are not part of `npm test`. See
[apps/monolith/scripts/chatEval/README.md](../_backend/apps/monolith/scripts/chatEval/README.md).

```bash
npm run chat:eval                 # the whole set, or `-- A5 D9` for some items
npm run chat:eval:compatibility
npm run chat:eval:diagnostic
npm run chat:eval:shopper
```

They need the dev database, Redis, the seeded catalogue (`npm run db:devseed`) and the
`OPENAI_API_KEY` and `LANGFUSE_*` keys (the dev Langfuse project). Datasets are synced to
Langfuse from the items in code; each eval is three dataset runs, an item passing in two of three.

### Manuals eval

`search_manuals` has its own eval over the ingested Manuals (`scripts/manuals-rag/eval/manuals-rag-items.ts`).
`retrieval` runs full-text, vector and hybrid search on the same questions and prints hit@6 and
MRR@10 for each; `answer` runs the diagnostic agent with only `search_manuals` and has an LLM judge
check the figure and the Manual and page cited. Needs the dev database with Manuals ingested
(docs/deploy.md), `OPENAI_API_KEY` and the `LANGFUSE_*` keys.

```bash
npm run manuals:eval                      # both parts
npm run manuals:eval -- retrieval M1 M2   # one part, only these items
```
