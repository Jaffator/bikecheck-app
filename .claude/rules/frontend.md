---
paths:
  - "_frontend/**"
---

# Frontend rules

React, Mantine UI, Tailwind, TypeScript. Functional components and hooks only, no class components.

### Frontend structure

A domain owns its data in its root and its components in `ui/`; a `<domain>_page/` folder holds
only the route and its empty state. See `docs/conventions/frontend-structure.md`.

### Drawers

Every bottom sheet opens with the same slide-up transition; a remounted one flips `opened`
on the next frame so it animates. See `docs/conventions/drawers.md`.

### Dark theme

The app is dark only, but Mantine runs in its light scheme, so any Mantine component left on its
defaults comes out white, with black text. Every new or changed component must use the dark tokens
(`cards`/`inputs`/`text` ramps, `--color-*`). If a Mantine component has no override yet, add one
to `theme.ts`. Check every new UI against the dark look before reporting it done.

### Typography

Geist only; figures get `tabular-nums`, weights 400–700, letter-spacing only via `--tracking-*` tokens.
See `docs/design.md` §9 Typography.

### API types

`src/api/schema.d.ts` is generated: after a backend endpoint changes, run `npm run gen:api`
(backend on :3000), never edit it by hand.
