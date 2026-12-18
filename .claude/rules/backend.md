---
paths:
  - "_backend/**"
---

# Backend rules

NestJS, TypeScript, Prisma + PostgreSQL. Layout of the apps and domains: `docs/architecture.md`.

### Architecture

- Each domain contains: module, controller, service, `dto/`
- Services contain business logic
- Database access in services (Prisma)
- No shared god-services
- Follow the existing domain structure; new layers or abstractions only after discussion and approval

### Tests

Unit tests next to the code as `*.unit.test.ts`, with Prisma mocked through `useValue`.
How to run one file, E2E and the AI evals: `docs/testing.md`.
