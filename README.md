# Kith

**Kith** is a mobile-first, local-first personal relationship journal (Next.js App Router + TypeScript + Vanilla CSS + TipTap + IndexedDB + optional Google Drive sync) for jotting down chronological notes about friends every time you meet them—so you always have context before your next catch-up.

Every user's journal stays local in their browser's IndexedDB (with one-click JSON backup export/import) and optionally syncs directly to Google Drive's hidden, app-private **`appDataFolder`** (`drive.appdata` scope)—with zero shared server-side database.

## Privacy & Sync Model

- **Zero Kith server database:** Friends, notes, and photos are never persisted on Kith's servers.
- **Hidden `appDataFolder` + AES-256-GCM envelopes:** Synced files live exclusively in Google Drive's hidden `appDataFolder` (`drive.appdata` scope), which is invisible in the Drive UI, excluded from Drive search, and isolated from other OAuth apps and third-party AI agents. Before uploading, Kith wraps `journal.json` and every avatar binary in an AES-256-GCM envelope using a fresh random 256-bit key per write so zero plaintext text or raw image bytes sit in Drive. *(Because the per-file key is embedded in the envelope for zero-password convenience, this protects against Drive search, casual inspection, and third-party AI agents rather than acting as passphrase-based zero-knowledge E2EE against Google itself.)*
- **Conflict & deletion semantics:** Multi-device sync merges per record using monotonic timestamps with deterministic tie-breaking, detects concurrent Drive `PATCH` writes via revision reconciliation, and retains deletion tombstones for 90 days (plus a `tombstonePrunedBefore` watermark to prevent zombie resurrection on dormant devices).

## Documentation

All project documentation, specifications, and coding standards live under [`docs/`](./docs/):

- **[docs/README.md](./docs/README.md)** — Developer quickstart, repository map, Google Cloud OAuth setup (including Production publishing & Vercel preview URL notes), verification commands, and Vercel deployment steps.
- **[docs/PROJECT.md](./docs/PROJECT.md)** — Product requirements, local-first IndexedDB + Google Drive sync specification, TypeScript interfaces, and *Warm Tactile Journal* design tokens.
- **[docs/AGENTS.md](./docs/AGENTS.md)** — Mandatory engineering rules, human-readability constraints, and Google TypeScript & HTML/CSS Style Guide rules.
