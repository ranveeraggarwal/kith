# Agent & `/teamwork` Instructions

Before planning, scaffolding, or writing any code in this repository, **every orchestrator and subagent must read**:

1. **[docs/AGENTS.md](./docs/AGENTS.md)** — Human-understandability mandate, **Google TypeScript & HTML/CSS Style Guide** rules (named exports, zero `any`, `/** @fileoverview */` headers, Vanilla CSS tokens, semantic HTML), and `/teamwork` file-ownership guardrails.
2. **[docs/PROJECT.md](./docs/PROJECT.md)** — Authoritative specification for **Kith**, including exact user flows, interactive element IDs, local-first IndexedDB + Google Drive (`appDataFolder` + AES-256-GCM envelopes) schema, TypeScript contracts, timezone-safe date math, HTML sanitization, and *Warm Tactile Journal* design system.
3. **[docs/README.md](./docs/README.md)** — Repository layout, local-only vs. Google Drive OAuth setup, verification commands (`npm test`, `npm run lint`, `npx tsc --noEmit`, `npm run build`), and Vercel deployment steps.
