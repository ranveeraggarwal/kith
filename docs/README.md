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
| **Backend & Auth** | Supabase (`@supabase/supabase-js`, `@supabase/ssr`) | Managed Magic Link Auth, PostgreSQL with Row-Level Security (`auth.uid() = user_id`), and `avatars` Storage bucket. |
| **Testing** | Vitest | Fast unit testing for calendar-day math, sorting, search, draft recovery, and HTML sanitization. |

---

## Repository Layout

```text
curly-fiesta/
├── AGENTS.md                        # Root pointer for coding agents & /teamwork
├── README.md                        # Root repository overview
├── docs/
│   ├── README.md                    # Developer & deployment guide (this file)
│   ├── PROJECT.md                   # Complete product, schema, design & phase spec
│   └── AGENTS.md                    # Google Style Guide & /teamwork engineering rules
├── supabase/
│   └── migrations/
│       └── 0001_init.sql            # Postgres tables, indexes, RLS, and avatars bucket
├── src/
│   ├── middleware.ts                # Supabase session cookie refresh & route guard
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
│   ├── components/                  # Focused, single-purpose UI components
│   └── lib/
│       ├── types.ts                 # Shared domain interfaces & union types
│       ├── dates.ts                 # Timezone-safe YYYY-MM-DD calendar math
│       ├── sanitize.ts              # Strict allowlist HTML sanitizer & plain-text extractor
│       ├── friends-logic.ts         # Pure stats computation, sorting, and search
│       ├── drafts.ts                # Debounced localStorage note draft manager
│       ├── avatar-image.ts          # Client-side canvas image resize & initials palette
│       ├── supabase/                # Browser & server Supabase SSR clients
│       ├── data/                    # KithRepository interface + Supabase & Demo adapters
│       └── __tests__/               # Vitest unit test suite
├── .env.example                     # Required environment variable template
├── package.json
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
3. Open **Supabase Dashboard → SQL Editor**, paste the contents of `supabase/migrations/0001_init.sql`, and click **Run**.
4. Under **Supabase Dashboard → Authentication → URL Configuration**, add `http://localhost:3000/auth/callback` to **Redirect URLs**.
5. Restart `npm run dev`.

---

## Verification Commands

Run all quality gates before opening a pull request or completing an implementation task:

```bash
npm test                  # Run Vitest unit tests
npm run lint              # Run ESLint checks
npx tsc --noEmit          # Run strict TypeScript compiler checks
npm run build             # Verify production Next.js build for Vercel
```

---

## Deploying to Vercel

1. Push the repository to GitHub (`ranveeraggarwal/curly-fiesta`) and import it into [Vercel](https://vercel.com/new).
2. In **Vercel Project Settings → Environment Variables**, set:
   - `NEXT_PUBLIC_SUPABASE_URL`
   - `NEXT_PUBLIC_SUPABASE_ANON_KEY`
   *(Alternatively, connect the official Vercel–Supabase integration to populate these automatically.)*
3. Deploy the project to obtain your production URL (for example, `https://kith-notes.vercel.app`).
4. In **Supabase Dashboard → Authentication → URL Configuration**:
   - Set **Site URL** to `https://<your-vercel-domain>`.
   - Add `https://<your-vercel-domain>/auth/callback` (and optional preview wildcard `https://*-<your-vercel-team>.vercel.app/auth/callback`) under **Redirect URLs**.
5. On iOS Safari (**Share → Add to Home Screen**) or Android Chrome (**Install App**), install Kith to your phone's home screen for full-screen standalone access.
