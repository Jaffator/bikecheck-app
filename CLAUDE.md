Project: React + Mantine + Tailwind frontend (`_frontend/bikecheck`), NestJS + Prisma + PostgreSQL
backend (`_backend`), all TypeScript. Layout: `docs/architecture.md`. Tests: `docs/testing.md`.
Frontend and backend rules load from `.claude/rules/` when files there are touched.

Rules:

- Follow existing domain structure
- You can introduce new layers or abstractions but only after discussion and approval
- No `any`, only if it's necessary, like unknown response of API calls
- Always use async/await
- Explicit return types
- never ever delete node_modules, package-lock.json, or yarn.lock
- if you bump to a big problem, better stop and ask
- after every implementation, give me very clear review what was done - be very concise and short

Code style:

- Use SOLID, KISS, DRY principles
- Explicit types
- Functions
- Better one larger function than many small ones, if it makes sense
- functions no more than 3 parameters
- No overengineering
- Every code in English
- Comments: Use very clear and concise comments so that it is easy to see what is happening; use headings with borders for function comments.

General:

- When reporting information to me, be extremely concise and sacrifice grammar for the sake of concision
- do not run dev server on background
- Respect current project conventions
- Reuse existing types and utilities
- Ask before large structural changes
- Use concise answers by default
- after every implementation, give me 3 clear areas, what was done, if there were any issues, and what is the next step. Be very concise.

## Project conventions

### Issue tracker

Issues and PRDs live as GitHub issues in `Jaffator/bikecheck-app`, managed via the `gh` CLI. See `docs/conventions/issue-tracker.md`.

When an implementation finishes and `/code-review` passes, close its ticket right away
(`gh issue close <N> --reason completed`), no asking. Close a PRD only once all its children are closed.

### Triage labels

Default canonical vocabulary — `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/conventions/triage-labels.md`.

### Domain docs

Single-context — one `CONTEXT.md` plus `docs/adr/` at the repo root. See `docs/conventions/domain.md`.
