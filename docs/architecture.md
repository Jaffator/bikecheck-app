# Architecture

Where code lives and how the parts talk to each other. Why things are this way is in
[docs/adr](adr), and the domain terms are in [CONTEXT.md](../CONTEXT.md).

## The parts

| Part | Path | What it does | Data |
|---|---|---|---|
| Monolith | `_backend/apps/monolith` | The API the app calls: bikes, parts, service, rides, reports, billing, AI | PostgreSQL `db-monolith` via Prisma |
| Strava service | `_backend/apps/strava-service` | Strava webhooks, OAuth tokens, ride sync | PostgreSQL `db-strava-service` via `pg` (no Prisma) |
| Scraper | `_backend/apps/scraper` | Headless bike page search, runs on the Raspberry Pi | none |
| Contracts | `_backend/libs/contracts` | Types shared between the apps over HTTP | - |
| App | `_frontend/bikecheck` | Web and Android app (Capacitor) | - |
| Landing | `_website_landing` | Marketing site at bikecheck.cloud | - |

The monolith calls the Strava service at `STRAVA_SERVICE_URL` and the scraper at
`SCRAPER_SERVICE_URL`, both over HTTP. Synced rides travel from the Strava service to the
monolith through the BullMQ queue `strava-monolith-queue` in Redis. The same Redis holds the
monolith's own queues (notifications, billing notices). Caddy, Loki and Alloy config lives in
`docker/`.

## Monolith

One NestJS module per domain in `src/<domain>/`: `<domain>.module.ts`, `.controller.ts`,
`.service.ts` and `dto/`. Business logic and Prisma calls sit in the service, with no repository
layer and no shared god-service. Cross-cutting code sits in the `_`-prefixed folders (`_guards`,
`_filters`, `_pipes`, `_config`).

- Schema and migrations: `apps/monolith/prisma/` (`schema.prisma`, `migrations/`).
- AI: `ai-core` is the shared infrastructure. `ai-chat` holds the chat: `orchestrator/` is the
  LangGraph graph, `agents/<agent>/` holds the agent and its prompt, and `tools/` holds the tools
  the agents call. A new AI feature gets its own domain folder, such as `ai-add-bike`.
- Queue jobs: a `*.processor.ts` next to the module that owns them.

## Frontend

React, Mantine, Tailwind, TanStack Query and zustand. The structure rules are in
[conventions/frontend-structure.md](conventions/frontend-structure.md).

- `src/features/<domain>/` holds the data (queries, types) and its components in `ui/`.
- `src/features/<domain>_page/` holds only the route and its empty state.
- `src/api/`: `client.ts` is the fetch wrapper, and `schema.d.ts` holds the API types generated
  from the monolith's OpenAPI (`npm run gen:api` while the backend runs on :3000).
- `src/theme.ts` holds the Mantine overrides for the dark look, and `src/i18n/locales/` holds
  `cs.json` and `en.json`.

## Where new code goes

- A new backend feature goes into the existing domain if it fits, otherwise into a new domain
  folder with a module, controller and service. Ask before adding a layer.
- A new endpoint is written in the monolith first, then `npm run gen:api` is run before writing
  the frontend code that calls it.
- A new screen gets a route in `<domain>_page/`, and everything else goes into `<domain>/`.
