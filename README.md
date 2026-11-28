# Kith

**Kith** is a mobile-first, local-first personal relationship journal (Next.js App Router + TypeScript + Vanilla CSS + TipTap + IndexedDB + optional Google Drive sync) for jotting down chronological notes about friends every time you meet them—so you always have context before your next catch-up.

Every user's journal stays local in their browser's IndexedDB and optionally syncs directly to a private `Kith Journal/` folder in **their own Google Drive** (`drive.file` scope)—with zero shared database.

## Documentation

All project documentation, specifications, and coding standards live under [`docs/`](./docs/):

- **[docs/README.md](./docs/README.md)** — Developer quickstart, repository map, Google Cloud OAuth setup, verification commands, and Vercel deployment steps.
- **[docs/PROJECT.md](./docs/PROJECT.md)** — Product requirements, local-first IndexedDB + Google Drive sync specification, TypeScript interfaces, and *Warm Tactile Journal* design tokens.
- **[docs/AGENTS.md](./docs/AGENTS.md)** — Mandatory engineering rules, human-readability constraints, and Google TypeScript & HTML/CSS Style Guide rules.
