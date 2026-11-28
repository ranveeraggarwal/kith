# Kith — Developer & Deployment Guide

**Kith** is a mobile-first Progressive Web App (PWA) for keeping warm, chronological notes about your friends every time you meet them—so you can pull up context in 30 seconds before your next catch-up.

For the full product architecture, database schema, TypeScript contracts, and implementation work packages, see [PROJECT.md](./PROJECT.md). For coding standards, Google Style Guide rules, and multi-agent `/teamwork` instructions, see [AGENTS.md](./AGENTS.md).

---

## Core Features

1. **Passwordless Magic Link Sign-In**: Authenticate via email magic link powered by Supabase Auth (`@supabase/ssr` with HTTP-only session cookies).
2. **Home Screen Friend Directory**:
   - View every friend with their **avatar** (uploaded photo or deterministic warm-toned initials badge), **first name** (plus an optional context tag or last name such as `Alex · Work`), and **`# days ago` since you last met**.
   - Sort your directory by **Most Recent**, **Longest Ago** (helpful for spotting overdue catch-ups), or **Most Notes**, persisted across sessions.
   - Filter instantly across friend names, context tags, pinned facts, and full note contents with snippet previews.
   - Add new friends from the home screen with client-side resized avatar uploads (`<= 256px`).
3. **Friend Profile & Chronological Notes (`/friends/[id]`)**:
   - Keep evergreen facts (partner, workplace, kids, dietary preferences, gift ideas) in an inline-editable **Pinned Context** card at the top of each friend's profile.
   - Browse notes chronologically (**Newest First** by default, with a toggle for **Oldest First**), and edit or delete past notes.
4. **Rich-Text Note Editor & Meetup Tracking**:
   - Tap the **`+`** button to write a note using **Bold**, **Italics**, **Underline**, **Bullet Lists**, and **Numbered Lists** (powered by TipTap).
   - Set an editable **Date** (defaults to Today in your local timezone) and toggle **"Counts as meetup"** (defaults ON) so backdated catch-ups stay accurate and random gift reminders do not reset your last-met counter.
   - Recover interrupted notes automatically via debounced `localStorage` draft persistence.
5. **Dual-Mode Execution (Live Supabase + Automatic Local Preview)**:
   - When `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` are configured, Kith reads and writes directly to Supabase Auth, Postgres (with Row-Level Security), and Storage.
   - When those environment variables are absent, Kith runs in **Local Preview Mode** backed by `localStorage` with realistic seed data and a simulated Magic Link login flow—making local development and automated testing zero-config.

---

## Tech Stack

| Layer | Choice | Rationale |
| :--- | :--- | :--- |
| **Framework** | Next.js (App Router) + React + TypeScript | First-class Vercel hosting, server-side cookie auth middleware, and strict static typing. |
| **Styling** | Vanilla CSS (`globals.css` custom properties) | Full control over the *Warm Tactile Journal* Light/Dark palette and typography without utility-class clutter. |
| **Typography** | `Newsreader` (serif) + `Plus Jakarta Sans` (sans) | Loaded via `next/font/google` with zero layout shift. |
| **Rich Text** | TipTap (`@tiptap/react` + StarterKit + Underline) | Reliable mobile selection and formatting toolbar across iOS Safari and Android Chrome. |
| **Backend & Auth** | Supabase (`@supabase/supabase-js`, `@supabase/ssr`) | Managed Magic Link Auth, PostgreSQL with Row-Level Security (`auth.uid() = user_id`), client-side AES-256-GCM envelope encryption (`public.user_vaults` + opaque `encrypted_payload` rows), and encrypted binary blobs in the private `avatars` Storage bucket. |
| **Testing** | Vitest + Playwright | Fast unit tests for domain logic, E2EE vault crypto, security headers, proxy/auth routes, and repositories, plus Playwright E2E browser verification. |

---

## Repository Layout

```text
kith/
├── AGENTS.md                        # Root pointer for coding agents & /teamwork
├── README.md                        # Root repository overview
├── docs/
│   ├── README.md                    # Developer & deployment guide (this file)
│   ├── PROJECT.md                   # Complete product, schema, design & phase spec
│   └── AGENTS.md                    # Google Style Guide & /teamwork engineering rules
├── supabase/
│   └── migrations/
│       ├── 0001_init.sql            # Postgres tables, indexes, RLS, and private avatars bucket
│       ├── 0002_private_avatars.sql # Private avatars bucket & owner-scoped SELECT policy
│       ├── 0003_length_limits.sql   # Upper length CHECK constraints on friend & note fields
│       └── 0004_e2ee_vault.sql      # E2EE user_vaults table, ciphertext-only rows & encrypted avatars
├── src/
│   ├── proxy.ts                     # Nonce CSP, prod config guard, session refresh & route guard
│   ├── app/
│   │   ├── globals.css              # Warm Tactile Journal CSS tokens & component styles
│   │   ├── icon.svg                 # Kith app icon
│   │   ├── layout.tsx               # Root HTML shell, Google Fonts, theme script
│   │   ├── manifest.ts              # PWA web app manifest
│   │   ├── page.tsx                 # Home screen (friend directory, search, sort)
│   │   ├── login/
│   │   │   └── page.tsx             # Magic Link login screen
│   │   ├── auth/
│   │   │   └── callback/
│   │   │       └── route.ts         # PKCE auth code exchange route handler
│   │   └── friends/
│   │       └── [id]/
│   │           └── page.tsx         # Friend detail, pinned context, note timeline
│   ├── components/                  # Focused, single-purpose UI components (including vault/)
│   └── lib/
│       ├── types.ts                 # Shared domain interfaces & union types
│       ├── dates.ts                 # Timezone-safe YYYY-MM-DD calendar math
│       ├── sanitize.ts              # Strict allowlist HTML sanitizer & plain-text extractor
│       ├── friends-logic.ts         # Pure stats computation, sorting, and search
│       ├── drafts.ts                # Debounced localStorage note draft manager
│       ├── encrypted-drafts.ts      # AES-256-GCM encrypted localStorage note drafts (live mode)
│       ├── avatar-image.ts          # Client-side canvas image resize & initials palette
│       ├── security-headers.ts      # Static security headers & per-request nonce CSP builder
│       ├── validation.ts            # Shared field length limits mirroring DB CHECK constraints
│       ├── crypto/                  # Native Web Crypto E2EE vault, IndexedDB key store & session
│       ├── supabase/                # Browser/server SSR clients, config guards & redirect checks
│       ├── data/                    # KithRepository interface, E2EE payloads/avatars, Supabase & Demo adapters
│       └── __tests__/               # Vitest unit test suite
├── .github/
│   └── workflows/
│       └── ci.yml                   # GitHub Actions audit, unit, lint, typecheck, build & E2E CI
├── e2e/                             # Playwright opaque-box E2E tests (mobile & desktop)
├── .env.example                     # Required environment variable template
├── package.json
├── playwright.config.ts             # Playwright browser verification configuration
├── tsconfig.json
└── vitest.config.ts
```

---

## Local Development

### Prerequisites

- **Node.js** `>= 20` (tested on Node `22.x`) and **npm** `>= 10`.
- *(Optional for local preview)* A [Supabase](https://supabase.com/) project if testing live Magic Link emails and cloud persistence locally.

### Quickstart (Local Preview Mode — Zero Config)

```bash
npm install
npm run dev
```

Open `http://localhost:3000`. With no `.env.local` file present, Kith starts in **Local Preview Mode**: enter any email on `/login` and click **Open Simulated Magic Link** to explore pre-seeded friends and notes immediately.

### Connecting Live Supabase Locally

1. Copy `.env.example` to `.env.local`:
   ```bash
   cp .env.example .env.local
   ```
2. Fill in `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` from **Supabase Dashboard → Project Settings → API**.
3. Open **Supabase Dashboard → SQL Editor** and run the migrations in order:
   - `supabase/migrations/0001_init.sql`
   - `supabase/migrations/0002_private_avatars.sql`
   - `supabase/migrations/0003_length_limits.sql`
   - `supabase/migrations/0004_e2ee_vault.sql`
   > **Warning (existing plaintext projects):** `0004_e2ee_vault.sql` is a **clean-slate migration**. On a database that still has the legacy plaintext `friends.first_name` column, it **truncates `public.notes` and `public.friends`** before dropping all plaintext columns—back up or export any existing data first. Because SQL migrations cannot safely delete binary files from Supabase Storage, also empty any pre-existing unencrypted photos via **Supabase Dashboard → Storage → `avatars` → Empty bucket** after running `0004_e2ee_vault.sql`.
4. Under **Supabase Dashboard → Authentication → URL Configuration**, add `http://localhost:3000/auth/callback` and `http://localhost:3000/auth/callback**` to **Redirect URLs** so deep-link `?next=` query parameters match your allowlist.
5. Restart `npm run dev`. On first sign-in in live Supabase mode, Kith prompts you to create a **Vault Passphrase** and back up your one-time **Recovery Key**; all friend names, tags, pinned context, notes, dates, drafts, and avatar photos are encrypted client-side with `AES-256-GCM` before leaving the browser.

### Client-Side E2EE Threat Model & Limitations

Be upfront with anyone sharing your deployment about what browser-side encryption does and does not guarantee:

- **What it protects against:** Database breaches, leaked Postgres backups, compromised Storage buckets, accidental inspection in the Supabase Table Editor / SQL Editor, and a database-only operator reading journal contents.
- **Web frontend trust boundary:** Because Kith is a hosted web app, whoever controls the frontend deployment (for example, your Vercel project) could theoretically ship modified JavaScript to capture a passphrase or call `crypto.subtle.decrypt` in the browser. Users sharing a hosted instance still trust the deployer to serve unmodified open-source builds.
- **Metadata still visible in Supabase:** Account email (`auth.users`), number of friends, number of notes per friend, row `created_at` / `updated_at` timestamps, approximate plaintext length (via ciphertext length), and whether a friend has an encrypted avatar (plus encrypted blob size in `storage.objects`).

---

## Verification Commands

Run all quality gates before opening a pull request or completing an implementation task:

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

1. Push the repository to GitHub (`ranveeraggarwal/kith`) and import it into [Vercel](https://vercel.com/new).
2. In **Vercel Project Settings → Environment Variables**, set:
   - `NEXT_PUBLIC_SUPABASE_URL`
   - `NEXT_PUBLIC_SUPABASE_ANON_KEY`
   *(Alternatively, connect the official Vercel–Supabase integration to populate these automatically.)*
   - **Production safety guard**: Vercel production deploys (`VERCEL_ENV=production`) fail fast at build time and return HTTP `503` at runtime if Supabase credentials are missing or invalid. To intentionally deploy a browser-only demo on Vercel production, set `NEXT_PUBLIC_KITH_ALLOW_PREVIEW=1`.
3. Deploy the project to obtain your production URL (for example, `https://kith-notes.vercel.app`).
4. In **Supabase Dashboard → Authentication → URL Configuration**:
   - Set **Site URL** to `https://<your-vercel-domain>`.
   - Add `https://<your-vercel-domain>/auth/callback` and `https://<your-vercel-domain>/auth/callback**` (plus optional preview wildcards `https://*-<your-vercel-team>.vercel.app/auth/callback**`) under **Redirect URLs** so `?next=` deep links survive Magic Link sign-in.
5. On iOS Safari (**Share → Add to Home Screen**) or Android Chrome (**Install App**), install Kith to your phone's home screen for full-screen standalone access.
