# Kith

**Kith** is a mobile-first, local-first personal relationship journal (Next.js App Router + TypeScript + Vanilla CSS + TipTap + IndexedDB + optional Google Drive sync) for jotting down chronological notes about friends every time you meet them—so you always have context before your next catch-up.

Every user's journal stays local in their browser's IndexedDB (with one-click JSON backup export/import) and optionally syncs directly to a visible `Kith Journal/` folder in **their own Google Drive** (`drive.file` scope)—with zero shared server-side database.

## Privacy & Sync Model

- **Zero Kith server database:** Friends, notes, and photos are never persisted on Kith's servers.
- **Plaintext Google Drive storage (not E2EE):** `Kith Journal/journal.json` and `Kith Journal/avatars/*` are stored as readable JSON and image files in your own Google Drive (protected by your Google account's security and `drive.file` least-privilege scope). Note that Google Drive indexes plaintext JSON and the browser holds a short-lived Drive access token in memory during sync (protected by strict CSP nonces and HTML sanitization). Optional client-side passphrase encryption can be layered on later as an opt-in.
- **Conflict & deletion semantics:** Multi-device sync merges per record using monotonic timestamps with deterministic tie-breaking, detects concurrent Drive `PATCH` writes via revision reconciliation, and retains deletion tombstones for 90 days (plus a `tombstonePrunedBefore` watermark to prevent zombie resurrection on dormant devices).

## Documentation

All project documentation, specifications, and coding standards live under [`docs/`](./docs/):

- **[docs/README.md](./docs/README.md)** — Developer quickstart, repository map, Google Cloud OAuth setup (including Production publishing & Vercel preview URL notes), verification commands, and Vercel deployment steps.
- **[docs/PROJECT.md](./docs/PROJECT.md)** — Product requirements, local-first IndexedDB + Google Drive sync specification, TypeScript interfaces, and *Warm Tactile Journal* design tokens.
- **[docs/AGENTS.md](./docs/AGENTS.md)** — Mandatory engineering rules, human-readability constraints, and Google TypeScript & HTML/CSS Style Guide rules.
