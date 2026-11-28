# Kith — Developer & Deployment Guide

**Kith** is a mobile-first, local-first Progressive Web App (PWA) for keeping warm, chronological notes about your friends every time you meet them—so you can pull up context in 30 seconds before your next catch-up.

There is **no central database**: your journal lives in your browser's IndexedDB for instant offline access and optionally syncs directly to Kith's hidden app-private folder (`appDataFolder`, `drive.appdata` scope) in **your own Google Drive**, sealed in AES-256-GCM envelopes.

For the full product architecture, TypeScript contracts, and design tokens, see [PROJECT.md](./PROJECT.md). For coding standards and Google Style Guide rules, see [AGENTS.md](./AGENTS.md).

---

## Core Features

1. **Instant Local-First Journal (`/`)**:
   - Opens immediately with zero sign-up wall—friends, notes, and resized avatars are stored in browser IndexedDB (`kith-local-journal-v1`) for instant offline reads and writes.
   - View every friend with their **avatar** (uploaded photo or deterministic warm-toned initials badge), **first name** (plus optional tag such as `Alex · Work`), and **`# days ago` since you last met**.
   - Sort by **Most Recent**, **Longest Ago**, or **Most Notes**, and filter instantaneously across names, tags, pinned context, and note bodies with snippet previews.
2. **Optional Multi-Device Google Drive Sync (`drive.appdata`)**:
   - Click **Connect Google Drive** in the header to sign in with Google (`openid email` + non-sensitive `drive.appdata` scope—Kith can only access its own hidden `appDataFolder`, isolated from other apps and Drive search).
   - Syncs AES-256-GCM sealed `journal.json` and avatar binaries directly from your browser to your own Google Drive, merging edits across devices via per-record `updatedAt` timestamps and 90-day deletion tombstones.
   - Server-assisted OAuth 2.0 + PKCE stores the Google refresh token in an `AES-256-GCM` encrypted `HttpOnly` cookie so installed mobile PWAs stay silently synced across sessions without storing user data on Kith's server.
3. **Friend Profile, Pinned Context & TipTap Note Editor (`/friends/[id]`)**:
   - Inline-editable **Pinned Context** card for evergreen details, chronological note timeline (**Newest First** / **Oldest First**), rich-text formatting (**Bold**, **Italic**, **Underline**, **Bullet Lists**, **Numbered Lists**), editable meetup date + **"Counts as meetup"** toggle, and debounced `localStorage` draft recovery.

---

## Tech Stack

| Layer | Choice | Rationale |
| :--- | :--- | :--- |
| **Framework** | Next.js (App Router) + React + TypeScript | First-class Vercel hosting, lightweight OAuth API routes, and strict static typing. |
| **Styling** | Vanilla CSS (`globals.css` custom properties) | Full control over the *Warm Tactile Journal* Light/Dark palette and typography. |
| **Typography** | `Newsreader` (serif) + `Plus Jakarta Sans` (sans) | Loaded via `next/font/google` with zero layout shift. |
| **Rich Text** | TipTap (`@tiptap/react` + StarterKit + Underline) | Reliable mobile selection and formatting toolbar across iOS Safari and Android Chrome. |
| **Local Persistence** | IndexedDB (`LocalJournalDb`) | Instant offline-first reads/writes and local avatar blob caching with zero backend database. |
| **Multi-Device Sync** | Google OAuth 2.0 (PKCE) + Google Drive REST v3 (`drive.appdata`) | Each user owns their own hidden `appDataFolder` in Google Drive with AES-256-GCM envelopes; zero shared multi-tenant DB. |
| **Testing** | Vitest + Playwright | Fast unit tests for merge logic, envelope encryption, OAuth cookie sealing, Drive sync, and domain helpers, plus Playwright E2E browser checks. |

---

## Repository Layout

```text
kith/
├── AGENTS.md                        # Root pointer for coding agents
├── README.md                        # Root repository overview
├── docs/
│   ├── README.md                    # Developer & deployment guide (this file)
│   ├── PROJECT.md                   # Complete product, sync & design spec
│   └── AGENTS.md                    # Google Style Guide & engineering rules
├── src/
│   ├── proxy.ts                     # Per-request nonce CSP & legacy /login redirect
│   ├── app/
│   │   ├── globals.css              # Warm Tactile Journal CSS tokens & base styles
│   │   ├── primitives.css           # Shared buttons, inputs, badges, and modal sheets
│   │   ├── layout.tsx               # Root HTML shell, Google Fonts, theme script
│   │   ├── page.tsx                 # Local-first Home screen (friend directory, search, sort)
│   │   ├── friends/[id]/page.tsx    # Friend detail, pinned context, note timeline
│   │   ├── login/page.tsx           # Legacy redirect to /
│   │   └── api/auth/google/         # OAuth 2.0 + PKCE start, callback, session, token & disconnect routes
│   ├── components/                  # Focused, single-purpose UI components (including DriveSyncControl)
│   └── lib/
│       ├── types.ts                 # Shared domain interfaces & union types
│       ├── dates.ts                 # Timezone-safe YYYY-MM-DD calendar math
│       ├── sanitize.ts              # Strict allowlist HTML sanitizer & plain-text extractor
│       ├── friends-logic.ts         # Pure stats computation, sorting, and search
│       ├── drafts.ts                # Debounced localStorage note draft manager
│       ├── avatar-image.ts          # Client-side canvas image resize & initials palette
│       ├── security-headers.ts      # Static security headers & per-request nonce CSP builder
│       ├── validation.ts            # Shared field length validation rules
│       ├── auth/                    # Safe same-origin redirect validation
│       ├── google-auth/             # OAuth config, AES-GCM cookie crypto, PKCE & token client
│       ├── drive/                   # Drive REST v3 client, conflict-free journal merge & sync manager
│       ├── data/                    # KithRepository, LocalJournalDb (IndexedDB) & LocalJournalRepository
│       └── __tests__/               # Vitest unit test suite
├── .github/workflows/ci.yml         # GitHub Actions audit, unit, lint, typecheck, build & E2E CI
├── e2e/                             # Playwright opaque-box E2E tests (mobile & desktop)
├── .env.example                     # Optional Google OAuth environment variable template
└── package.json
```

---

## Local Development

### Quickstart (Zero Config — Local-Only Mode)

```bash
npm install
npm run dev
```

Open `http://localhost:3000`. With no `.env.local` file present, Kith opens straight into your local-first journal backed by IndexedDB.

### Enabling Optional Google Drive Sync Locally

1. In [Google Cloud Console](https://console.cloud.google.com/):
   - Enable the **Google Drive API**.
   - Configure the **OAuth consent screen** with scopes `openid`, `email`, and `https://www.googleapis.com/auth/drive.appdata` (non-sensitive scope).
   - **Important — Publish to "In production":** While an External OAuth consent screen remains in **Testing** mode, Google forcibly revokes all refresh tokens after **7 days** (triggering weekly `reauth_required` prompts) and restricts sign-in to manually allowlisted test users. Because `drive.appdata` is a non-sensitive scope, publishing to **In production** requires only standard brand verification (verified domain + hosted `/privacy` and `/terms` pages, both shipped in `src/app/`).
   - Create an **OAuth 2.0 Client ID** (Web application) and add `http://localhost:3000/api/auth/google/callback` under **Authorized redirect URIs**.
2. Copy `.env.example` to `.env.local`:
   ```bash
   cp .env.example .env.local
   ```
3. Set:
   - `GOOGLE_CLIENT_ID`
   - `GOOGLE_CLIENT_SECRET`
   - `KITH_SESSION_SECRET` (generate with `openssl rand -base64 32`)
   - *(Optional)* `KITH_APP_ORIGIN` (canonical public origin, e.g., `https://kith.example.com`) and `KITH_SESSION_SECRET_PREVIOUS` (for zero-downtime secret rotation)
4. Restart `npm run dev` and click **Connect Google Drive** in the top header.

### Security, Privacy & Sync Notes

- **Hidden `appDataFolder` + AES-256-GCM envelopes:** Synced files are stored exclusively in Google Drive's hidden `appDataFolder` (`drive.appdata` scope—invisible in Drive UI, excluded from Drive search, and isolated from other apps/AI agents) and wrapped in per-write AES-256-GCM envelopes so no readable friend names, notes, or raw images sit in Drive. Because the random per-file key is embedded inside the envelope for passwordless sync, this provides strong app isolation and non-plaintext storage rather than passphrase-protected zero-knowledge E2EE against Google itself.
- **Per-record conflict resolution & 90-day tombstones:** Concurrent edits resolve per record using monotonic timestamps with deterministic tie-breaking (whole friend record wins on concurrent edits to different fields of the same friend). Deletion tombstones are retained for 90 days alongside a `tombstonePrunedBefore` watermark so dormant devices reconnecting later do not resurrect deleted items. Orphaned Drive avatars wait 30 days before deletion from `appDataFolder`.
- **Local JSON backup:** Users running in local-only mode (or before clearing browser data) can click **Local** (or the Drive sync menu) to **Export JSON** or **Import JSON** at any time.

---

## Verification Commands

```bash
npm test                  # Run Vitest unit tests
npm run lint              # Run ESLint checks
npx tsc --noEmit          # Run strict TypeScript compiler checks
npm run build             # Verify production Next.js build for Vercel
npm audit --omit=dev      # Verify zero production dependency advisories
npm run test:e2e          # Run Playwright end-to-end browser verification
```

---

## Deploying to Vercel

1. Push to GitHub (`ranveeraggarwal/kith`) and import into [Vercel](https://vercel.com/new).
2. *(Optional, for Google Drive multi-device sync)* Set in **Vercel Project Settings → Environment Variables**:
   - `GOOGLE_CLIENT_ID`
   - `GOOGLE_CLIENT_SECRET`
   - `KITH_SESSION_SECRET` (`openssl rand -base64 32`)
   - `KITH_APP_ORIGIN` (`https://<your-production-domain>`)
3. Add `https://<your-production-domain>/api/auth/google/callback` to **Authorized redirect URIs** in Google Cloud Console and publish the OAuth consent screen to **In production** (referencing `https://<your-production-domain>/privacy` and `/terms`).
   - **Note on Vercel Preview URLs:** Google OAuth requires exact registered redirect URIs and forbids wildcards, so Google Drive sign-in will only succeed on origins explicitly registered in Google Cloud Console (ephemeral Vercel preview URLs run cleanly in local-only IndexedDB mode unless registered).
4. On iOS Safari (**Share → Add to Home Screen**) or Android Chrome (**Install App**), install Kith for standalone PWA access.
