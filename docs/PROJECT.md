# Kith — Product & Technical Specification

**Kith** is a mobile-first personal relationship journal built with **Next.js (App Router + TypeScript)**, **Vanilla CSS**, **TipTap**, and **Supabase** (with an automatic **Local Preview Mode** fallback).

All code implementing this specification **must** follow [docs/AGENTS.md](./AGENTS.md) and the Google TypeScript and HTML/CSS Style Guides.

---

## 1. Product Requirements & Resolved Design Decisions

### 1.1 Core User Flows

1. **Authentication (`/login` & `/auth/callback`) & Client-Side E2EE Vault**:
   - Users sign in via **Supabase Magic Email Link** (`supabase.auth.signInWithOtp`).
   - Clicking the emailed link hits `/auth/callback`, exchanges the one-time PKCE `code` for an HTTP-only cookie session, and redirects to `/` (or a validated `?next=` path).
   - Unauthenticated requests to `/` or `/friends/[id]` redirect to `/login`.
   - **Client-Side E2EE Vault (Live Supabase Mode)**: After sign-in, authenticated routes (`/` and `/friends/[id]`) gate data loading behind a client-side `AES-256-GCM` envelope encryption vault (`public.user_vaults`):
     - **First-time Setup**: User chooses a Vault Passphrase (`>= 10` chars) that wraps a random 256-bit DEK via `PBKDF2-SHA256` (`600,000` iterations) and saves a one-time 160-bit Crockford Base32 **Recovery Key** (copy or `.txt` download).
     - **Multi-device Unlock & Recovery**: New devices fetch `user_vaults`, unwrap the same DEK using the Vault Passphrase (or reset the passphrase via Recovery Key), and optionally persist a non-extractable `CryptoKey` in IndexedDB (`Stay unlocked on this device`).
     - **Lock & Vault Security**: Unlocked headers expose **Vault security** (Change Passphrase / Regenerate Recovery Key using targeted optimistic-concurrency updates) and **Lock journal** (cross-tab `BroadcastChannel` lock that wipes in-memory/IndexedDB keys and revokes avatar `blob:` URLs while preserving encrypted local drafts).
     - **Threat Model**: Protects journal contents against DB leaks, backups, Storage leaks, and DB-only operators; does not defend against a malicious frontend deployer serving modified JS, and leaves structural metadata (email, row counts, timestamps, approximate ciphertext sizes, and avatar presence) visible in Supabase.
   - **Local Preview Mode**: When `NEXT_PUBLIC_SUPABASE_URL` or `NEXT_PUBLIC_SUPABASE_ANON_KEY` is unset, submitting an email on `/login` displays the confirmation card along with an interactive **Open Simulated Magic Link** button (`id="demo-magic-link-button"`) that creates a local session in `localStorage` and navigates to `/` (auto-unlocked without the vault gate).

2. **Home Screen Friend Directory (`/`)**:
   - Displays a scannable list of friends. Each row shows:
     - **Avatar** (`44px` circle): Uploaded friend photo or a deterministic warm-toned initials circle (using first + optional second initial).
     - **Display Name**: **First Name** in primary ink, followed by an optional muted `· {lastNameOrTag}` disambiguator (for example, `Alex · Running club` or `Alex · Chen`) so friends sharing a first name stay distinct.
     - **Recency Badge**: `# days ago` since the most recent note where `isMeetup === true` (`Met today`, `1 day ago`, `14 days ago`, or `No meetups yet`).
     - **Note Count**: Subtle count label (`1 note`, `6 notes`).
   - **Sorting** (persisted in `localStorage` under `'kith:sort-mode'`):
     - **Most Recent** (`'recent'`, default): Friends with meetups ordered by `lastMetDate` descending (most recently met at top), then friends with `lastMetDate === null` ordered by `createdAt` descending.
     - **Longest Ago** (`'oldest'`): Friends with meetups ordered by `lastMetDate` ascending (longest time since last meetup at top—ideal for deciding who to reach out to), then friends with `lastMetDate === null`.
     - **Most Notes** (`'notes'`): Ordered by `noteCount` descending, tie-broken by `lastMetDate` descending, then `firstName` ascending.
   - **Instant Search**:
     - Real-time client-side filter matching `firstName`, `lastNameOrTag`, `pinnedContext`, and any note's plain text (`contentText`), case-insensitively.
     - When a query matches inside a note's `contentText` (rather than the friend's name/tag), display a single-line muted snippet (`matchedSnippet`) beneath that friend's row.
   - **Add Friend Action**:
     - Clicking `+ Add Friend` (`id="add-friend-button"`) opens `FriendFormModal` with optional photo upload (client-side resized to `<= 256px`), required **First Name**, optional **Last Name or Context Tag**, and optional initial **Pinned Context**.

3. **Friend Detail & Chronological Notes (`/friends/[id]`)**:
   - **Profile Header**: Back link to `/` (`id="back-to-home-link"`), `64px` avatar, `<h1>` with `firstName` + optional muted tag, `# days ago` badge, **Edit Friend** (`id="edit-friend-button"`), and **Delete Friend** (`id="delete-friend-button"`, requiring explicit user confirmation before cascading delete).
   - **Pinned Context Card** (`id="pinned-context-card"`):
     - Sits above the note timeline for evergreen details (partner's name, workplace, kids, dietary restrictions, birthday, gift ideas).
     - Clicking into it (or clicking **Edit context**) reveals a clean `<textarea>` with **Save** (`id="save-pinned-context-button"`) and **Cancel** buttons. If empty, renders a subtle single-line prompt (`+ Add quick context: partner, job, favorites…`).
   - **Chronological Note Timeline**:
     - Defaults to **Newest First** (`'desc'`: sorted by `noteDate DESC, createdAt DESC`), with a one-click toggle (`id="toggle-note-order-button"`) to switch to **Oldest First** (`'asc'`: `noteDate ASC, createdAt ASC`).
     - Each note card displays the human-readable `noteDate` (for example, `Nov 27, 2026`), a subtle `Note only` pill when `isMeetup === false`, sanitized rich-text HTML (`<strong>`, `<em>`, `<u>`, `<ul>`, `<ol>`, `<li>`, `<p>`), and **Edit** / **Delete** controls.
   - **Floating `+` Button (`id="add-note-fab"`)**:
     - Anchored in the bottom-right thumb zone on mobile (and accessible at the top of the timeline on desktop) to open `NoteEditorModal`.

4. **Rich-Text Note Editor & Draft Safety (`NoteEditorModal` + `RichTextEditor`)**:
   - Powered by **TipTap** (`StarterKit` with headings/codeblocks disabled to keep notes clean + `Underline` + `Placeholder`).
   - **Formatting Toolbar** with active toggle states:
     - **Bold** (`id="toolbar-bold-button"`)
     - **Italic** (`id="toolbar-italic-button"`)
     - **Underline** (`id="toolbar-underline-button"`)
     - **Bullet List** (`id="toolbar-bullet-list-button"`)
     - **Numbered List** (`id="toolbar-ordered-list-button"`)
   - **Meetup Controls**:
     - **Date** input (`id="note-date-input"`, `<input type="date">`, defaulting to local today `YYYY-MM-DD`).
     - **Counts as meetup** toggle (`id="note-is-meetup-toggle"`, defaulting to `true`).
   - **Local Draft Auto-Save**:
     - Debounces edits (`300ms`) into `localStorage` under `kith:draft:${friendId}:${noteId ?? 'new'}` (encrypted with the vault DEK in live Supabase mode).
     - If a non-empty draft exists when opening the modal, restores it automatically and shows a subtle `Draft restored` status label with a **Discard draft** option.
     - Clicking **Save** (`id="note-save-button"`) sanitizes the HTML, persists the note, clears the draft key, closes the modal, and immediately refreshes the timeline and `# days ago` metric.

---

## 2. Required Interactive Element IDs

Include these exact HTML `id` attributes so automated tests and QA scripts can locate controls deterministically:

| Screen / Component | Element | Required `id` |
| :--- | :--- | :--- |
| `/login` | Email input | `login-email-input` |
| `/login` | Send Magic Link submit button | `login-submit-button` |
| `/login` (Preview Mode) | Simulated Magic Link sign-in button | `demo-magic-link-button` |
| Header | Theme switcher button | `theme-toggle-button` |
| Header (Live E2EE) | Vault security & Lock journal buttons | `vault-security-button`, `lock-vault-button` |
| Header | Sign out button | `sign-out-button` |
| `VaultSetupScreen` | Passphrase inputs, submit, recovery display & continue | `vault-setup-passphrase-input`, `vault-setup-confirm-input`, `vault-setup-submit-button`, `vault-recovery-key-display`, `vault-recovery-saved-checkbox`, `vault-setup-continue-button` |
| `VaultUnlockScreen` | Passphrase input, unlock button, recovery toggle & submit | `vault-passphrase-input`, `vault-unlock-button`, `vault-switch-recovery-button`, `vault-recovery-key-input`, `vault-recover-submit-button` |
| `VaultSecurityModal` | Tabs & submit buttons | `vault-tab-passphrase`, `vault-tab-recovery`, `vault-change-passphrase-submit`, `vault-regenerate-recovery-submit` |
| `/` (Home) | Add Friend button | `add-friend-button` |
| `/` (Home) | Search input | `friend-search-input` |
| `/` (Home) | Sort buttons | `sort-recent-button`, `sort-oldest-button`, `sort-notes-button` |
| `FriendFormModal` | First name input | `friend-first-name-input` |
| `FriendFormModal` | Last name / tag input | `friend-tag-input` |
| `FriendFormModal` | Save friend button | `friend-save-button` |
| `/friends/[id]` | Back to directory link | `back-to-home-link` |
| `/friends/[id]` | Edit / Delete friend buttons | `edit-friend-button`, `delete-friend-button` |
| `/friends/[id]` | Pinned context card & save button | `pinned-context-card`, `save-pinned-context-button` |
| `/friends/[id]` | Note chronological order toggle | `toggle-note-order-button` |
| `/friends/[id]` | Floating `+` New Note button | `add-note-fab` |
| `NoteEditorModal` | Formatting toolbar buttons | `toolbar-bold-button`, `toolbar-italic-button`, `toolbar-underline-button`, `toolbar-bullet-list-button`, `toolbar-ordered-list-button` |
| `NoteEditorModal` | Note date picker & meetup toggle | `note-date-input`, `note-is-meetup-toggle` |
| `NoteEditorModal` | Save note button | `note-save-button` |

---

## 3. Supabase Database & Storage Schema

Write the following SQL verbatim to `supabase/migrations/0001_init.sql`:

```sql
-- Kith initial schema: friends, notes, RLS policies, and avatars storage bucket.

create extension if not exists pgcrypto;

-- Automatic updated_at timestamp trigger function.
create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- 1. Friends table
create table if not exists public.friends (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  first_name text not null check (char_length(trim(first_name)) > 0),
  last_name_or_tag text,
  avatar_url text,
  pinned_context text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists friends_user_id_idx on public.friends(user_id);

drop trigger if exists friends_set_updated_at on public.friends;
create trigger friends_set_updated_at
before update on public.friends
for each row execute function public.set_updated_at();

-- 2. Notes table
create table if not exists public.notes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  friend_id uuid not null references public.friends(id) on delete cascade,
  content_html text not null,
  content_text text not null,
  note_date date not null default current_date,
  is_meetup boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists notes_user_id_idx on public.notes(user_id);
create index if not exists notes_friend_timeline_idx
  on public.notes(friend_id, note_date desc, created_at desc);

drop trigger if exists notes_set_updated_at on public.notes;
create trigger notes_set_updated_at
before update on public.notes
for each row execute function public.set_updated_at();

-- 3. Row-Level Security (RLS)
alter table public.friends enable row level security;
alter table public.notes enable row level security;

drop policy if exists "Users can view their own friends" on public.friends;
create policy "Users can view their own friends"
  on public.friends for select
  using (auth.uid() = user_id);

drop policy if exists "Users can insert their own friends" on public.friends;
create policy "Users can insert their own friends"
  on public.friends for insert
  with check (auth.uid() = user_id);

drop policy if exists "Users can update their own friends" on public.friends;
create policy "Users can update their own friends"
  on public.friends for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "Users can delete their own friends" on public.friends;
create policy "Users can delete their own friends"
  on public.friends for delete
  using (auth.uid() = user_id);

drop policy if exists "Users can view their own notes" on public.notes;
create policy "Users can view their own notes"
  on public.notes for select
  using (auth.uid() = user_id);

drop policy if exists "Users can insert notes for their own friends" on public.notes;
create policy "Users can insert notes for their own friends"
  on public.notes for insert
  with check (
    auth.uid() = user_id
    and exists (
      select 1 from public.friends f
      where f.id = friend_id and f.user_id = auth.uid()
    )
  );

drop policy if exists "Users can update their own notes" on public.notes;
create policy "Users can update their own notes"
  on public.notes for update
  using (auth.uid() = user_id)
  with check (
    auth.uid() = user_id
    and exists (
      select 1 from public.friends f
      where f.id = friend_id and f.user_id = auth.uid()
    )
  );

drop policy if exists "Users can delete their own notes" on public.notes;
create policy "Users can delete their own notes"
  on public.notes for delete
  using (auth.uid() = user_id);

-- 4. Storage bucket for friend avatars (user-scoped folders: {user_id}/{filename})
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'avatars',
  'avatars',
  false,
  2097152,
  array['image/webp', 'image/jpeg', 'image/png']
)
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Avatar images are publicly readable" on storage.objects;
drop policy if exists "Users can list avatars in their own folder" on storage.objects;
create policy "Users can list avatars in their own folder"
  on storage.objects for select
  using (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "Users can upload avatars in their own folder" on storage.objects;
create policy "Users can upload avatars in their own folder"
  on storage.objects for insert
  with check (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "Users can update avatars in their own folder" on storage.objects;
create policy "Users can update avatars in their own folder"
  on storage.objects for update
  using (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = auth.uid()::text
  )
  with check (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "Users can delete avatars in their own folder" on storage.objects;
create policy "Users can delete avatars in their own folder"
  on storage.objects for delete
  using (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = auth.uid()::text
  );
```

Follow-up migrations in `supabase/migrations/` (run in order after `0001_init.sql`):
- **`0002_private_avatars.sql`**: Ensures `storage.buckets.public = false` for the `avatars` bucket and establishes the owner-scoped `SELECT` policy (`"Users can read avatars in their own folder"`) required to mint short-lived signed URLs for friend photos.
- **`0003_length_limits.sql`**: Adds idempotent upper-length `CHECK` constraints mirrored in `src/lib/validation.ts` (`friends.first_name <= 100`, `friends.last_name_or_tag <= 100`, `friends.pinned_context <= 5000`, `notes.content_html <= 100000`, `notes.content_text <= 100000`).
- **`0004_e2ee_vault.sql`** *(clean-slate E2EE migration)*: Creates `public.user_vaults` (RLS `auth.uid() = user_id`), truncates pre-existing plaintext rows when the legacy `friends.first_name` column still exists, replaces plaintext columns on `public.friends` and `public.notes` with opaque `encrypted_payload` + `key_version` columns, and restricts the private `avatars` bucket to `application/octet-stream` encrypted blobs. On existing deployments with prior data, back up/export first and empty pre-existing plaintext files in **Supabase Dashboard → Storage → `avatars` → Empty bucket**.

---

## 4. Shared TypeScript Contracts

### 4.1 Domain Types (`src/lib/types.ts`)

```ts
/**
 * @fileoverview Core domain types shared across Kith UI and data adapters.
 */

/** Home directory sorting modes. */
export type SortMode = 'recent' | 'oldest' | 'notes';

/** Chronological ordering on a friend's note timeline. */
export type NoteSortOrder = 'desc' | 'asc';

/** Theme preference persisted by the user. */
export type ThemePreference = 'system' | 'light' | 'dark';

/** Authenticated user session summary. */
export interface SessionUser {
  id: string;
  email: string;
  isPreviewMode: boolean;
}

/** A friend profile owned by an authenticated user. */
export interface Friend {
  id: string;
  userId: string;
  firstName: string;
  lastNameOrTag: string | null;
  avatarUrl: string | null;
  pinnedContext: string;
  createdAt: string;
  updatedAt: string;
}

/** A rich-text note belonging to a specific friend. */
export interface Note {
  id: string;
  userId: string;
  friendId: string;
  contentHtml: string;
  contentText: string;
  /** Calendar date in YYYY-MM-DD local format. */
  noteDate: string;
  /** Whether this note counts toward "days ago I met them". */
  isMeetup: boolean;
  createdAt: string;
  updatedAt: string;
}

/** Friend enriched with computed meetup recency and note statistics. */
export interface FriendWithStats extends Friend {
  noteCount: number;
  lastMetDate: string | null;
  daysSinceMet: number | null;
  matchedSnippet: string | null;
}

/** Input payload when creating or updating a friend. */
export interface UpsertFriendInput {
  firstName: string;
  lastNameOrTag?: string | null;
  avatarUrl?: string | null;
  pinnedContext?: string;
}

/** Input payload when creating or updating a note. */
export interface UpsertNoteInput {
  friendId: string;
  contentHtml: string;
  noteDate: string;
  isMeetup: boolean;
}

/** Auto-saved note draft persisted in localStorage. */
export interface NoteDraft {
  contentHtml: string;
  noteDate: string;
  isMeetup: boolean;
  savedAt: string;
}
```

### 4.2 Repository Interface (`src/lib/data/repository.ts`)

```ts
/**
 * @fileoverview Unified data repository abstraction supporting both live
 * Supabase persistence and automatic Local Preview Mode.
 */

import type {
  Friend,
  Note,
  SessionUser,
  UpsertFriendInput,
  UpsertNoteInput,
} from '@/lib/types';

/** Result of requesting a Magic Link sign-in email. */
export interface MagicLinkResult {
  isPreviewMode: boolean;
  email: string;
}

/** Data client contract implemented by Supabase and Local Preview adapters. */
export interface KithRepository {
  readonly isPreviewMode: boolean;
  getCurrentUser(): Promise<SessionUser | null>;
  requestMagicLink(
    email: string,
    redirectOrigin: string,
    nextPath?: string,
  ): Promise<MagicLinkResult>;
  completePreviewSignIn(email: string): Promise<SessionUser>;
  signOut(): Promise<void>;

  listFriends(): Promise<Friend[]>;
  listAllNotes(): Promise<Note[]>;
  getFriendById(friendId: string): Promise<Friend | null>;
  listNotesForFriend(friendId: string): Promise<Note[]>;

  createFriend(input: UpsertFriendInput): Promise<Friend>;
  updateFriend(friendId: string, input: Partial<UpsertFriendInput>): Promise<Friend>;
  deleteFriend(friendId: string): Promise<void>;
  uploadAvatar(fileBlob: Blob, mimeType: string): Promise<string>;

  createNote(input: UpsertNoteInput): Promise<Note>;
  updateNote(noteId: string, input: Partial<Omit<UpsertNoteInput, 'friendId'>>): Promise<Note>;
  deleteNote(noteId: string): Promise<void>;
}
```

---

## 5. Critical Edge-Case Specifications

### 5.1 Timezone-Safe Calendar Date Arithmetic (`src/lib/dates.ts`)

**Warning**: Calling `new Date('2026-11-27')` in JavaScript parses as **UTC midnight**, which becomes `2026-11-26 16:00` in `America/Los_Angeles` (`-08:00`) and shifts calendar days by 1!

Follow these exact rules in `src/lib/dates.ts`:
- Parse `YYYY-MM-DD` strings by splitting `year`, `month`, `day` integers and constructing `Date.UTC(year, month - 1, day)` on **both** `noteDate` and `todayIso` so DST transitions and local UTC offsets never introduce off-by-one errors:
  ```ts
  const MS_PER_DAY = 86_400_000;

  export function getTodayLocalIso(now: Date = new Date()): string {
    const year = now.getFullYear();
    const month = String(now.getMonth() + 1).padStart(2, '0');
    const day = String(now.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }

  export function daysBetweenLocalDates(
    noteDateIso: string,
    todayIso: string = getTodayLocalIso(),
  ): number {
    const [ny, nm, nd] = noteDateIso.split('-').map(Number);
    const [ty, tm, td] = todayIso.split('-').map(Number);
    const noteUtc = Date.UTC(ny, nm - 1, nd);
    const todayUtc = Date.UTC(ty, tm - 1, td);
    return Math.round((todayUtc - noteUtc) / MS_PER_DAY);
  }
  ```
- Human-readable recency badge formatting (`formatDaysSinceMet(daysSinceMet: number | null): string`):
  - `null` → `'No meetups yet'`
  - `0` → `'Met today'`
  - `1` → `'1 day ago'`
  - `days > 1` → `` `${days} days ago` ``
  - `days < 0` (future scheduled meetup) → `` `In ${Math.abs(days)}d` ``

### 5.2 Strict Allowlist HTML Sanitization (`src/lib/sanitize.ts`)

Because notes are rendered via `dangerouslySetInnerHTML`, `sanitizeNoteHtml(rawHtml: string): string` **must** enforce a strict tag allowlist and strip **all** HTML attributes, scripts, comments, and event handlers—and must work identically in both browser and Node.js (`vitest` / SSR) environments without requiring `window`:

- **Allowed tags**: `p`, `strong`, `b`, `em`, `i`, `u`, `ul`, `ol`, `li`, `br`.
- Normalize `<b>` to `<strong>` and `<i>` to `<em>` if desired, or preserve both cleanly with **zero attributes** (`<strong onclick="...">` → `<strong>`).
- Strip `<script>...</script>` and `<style>...</style>` blocks completely (including their inner text).
- Provide `htmlToPlainText(sanitizedHtml: string): string` that converts block/list boundaries (`</p>`, `</li>`, `<br>`) into spaces, strips tags, decodes common HTML entities (`&amp;`, `&lt;`, `&gt;`, `&quot;`, `&#39;`, `&nbsp;`), and collapses whitespace. Store this value in `notes.contentText` on every create/update.

### 5.3 Avatar Image Resizing & Initials Fallback (`src/lib/avatar-image.ts`)

- When a user selects an image file in `FriendFormModal`, resize it on an HTML5 `<canvas>` to fit within a `256 × 256` square (center-cropped square) encoded as `image/webp` (or `image/jpeg` fallback) at `0.85` quality.
- In Supabase mode, upload the `Blob` to the private `avatars` bucket at `${userId}/${crypto.randomUUID()}.webp`, store the canonical `${userId}/${filename}` object path in `friends.avatar_url` (normalizing signed or legacy public URLs back to canonical paths on write), and resolve displayable short-lived signed URLs in batches via `createSignedUrls(...)` on read (`src/lib/data/avatar-storage.ts`).
- In Local Preview Mode, convert the small resized canvas (`~10–20 KB`) to a `data:image/webp;base64,...` Data URL so avatars work seamlessly offline.
- When `avatarUrl` is `null`, `FriendAvatar` computes deterministic warm background/foreground pairs by hashing `friend.id` into a curated 6-swatch palette (Terracotta, Sage, Ochre, Slate, Plum, Siena).

### 5.4 Local Preview Seed Data (`src/lib/data/demo-repo.ts`)

When `demo-repo.ts` initializes on an empty `localStorage`, seed 4 realistic friends with dates computed relative to `getTodayLocalIso()` (using a helper `subtractDaysIso(todayIso, days)`):
1. **Maya · Design studio** — met **today** (`0` days ago), 3 notes (with bold/list formatting) + pinned context (`Partner: Sam · Peanut allergy · Moving to Brooklyn in spring`).
2. **Devon · Running club** — met **5 days ago**, 2 notes + pinned context (`Training for Chicago Marathon · Loves cortados`).
3. **Priya · College** — met **23 days ago**, 4 notes (including one non-meetup gift idea note from yesterday with `isMeetup: false` to demonstrate that non-meetup notes do not reset `23 days ago`!).
4. **Priya · Work** — **No meetups yet** (`0` notes), demonstrating same-first-name disambiguation (`Priya · College` vs. `Priya · Work`).

---

## 6. Design System: "Warm Tactile Journal" (`src/app/globals.css`)

Kith must feel like a treasured pocket notebook—calm, warm, tactile, and fast to scan on a phone screen while walking down the street.

### 6.1 Typography (`next/font/google` in `src/app/layout.tsx`)

- **Editorial Serif (`--font-serif`)**: `Newsreader` (weights `400`, `500`, `600`, plus italic) — used for the *Kith* wordmark, page `<h1>` titles, and empty-state headings.
- **UI & Note Sans (`--font-sans`)**: `Plus Jakarta Sans` (weights `400`, `500`, `600`, `700`) — used for friend list rows, badges, buttons, inputs, and rich-text note bodies (`line-height: 1.6`).

### 6.2 Color Palette Tokens

Define these exact tokens in `src/app/globals.css` under `:root` (Warm Paper Light) and `[data-theme='dark']` (Evening Ink Dark), alongside a small inline `<script>` in `layout.tsx` that applies `'light'` or `'dark'` before first paint based on `localStorage.getItem('kith:theme')` or `prefers-color-scheme`:

```css
:root {
  color-scheme: light;
  --bg-canvas: hsl(38, 38%, 96%);        /* #FAF7F2 warm cream paper */
  --bg-surface: hsl(40, 50%, 99%);       /* #FFFDF9 elevated note card */
  --bg-subtle: hsl(36, 28%, 92%);        /* #F1ECE3 muted pill / hover */
  --ink-primary: hsl(28, 14%, 11%);      /* #201C18 deep charcoal ink */
  --ink-secondary: hsl(30, 9%, 36%);     /* #645C54 warm secondary text (WCAG AA) */
  --ink-muted: hsl(31, 9%, 41%);         /* #72695F timestamps & placeholders (WCAG AA) */
  --border-subtle: hsl(35, 22%, 86%);    /* #E4DDD1 hairline divider */
  --border-strong: hsl(33, 18%, 74%);    /* #C8BEB0 active input border */
  --accent-primary: hsl(14, 57%, 45%);   /* #B44C31 warm terracotta */
  --accent-primary-hover: hsl(14, 60%, 38%);
  --accent-on-primary: hsl(40, 50%, 99%);
  --accent-sage-bg: hsl(138, 24%, 90%);  /* "Met today" / recent badge surface */
  --accent-sage-ink: hsl(140, 30%, 26%);
  --danger-ink: hsl(4, 62%, 44%);
  --shadow-card: 0 1px 2px rgba(32, 28, 24, 0.04), 0 6px 20px rgba(32, 28, 24, 0.04);
  --shadow-modal: 0 16px 48px rgba(32, 28, 24, 0.16);
  --radius-sm: 8px;
  --radius-md: 12px;
  --radius-lg: 18px;
  --radius-pill: 9999px;
}

[data-theme='dark'] {
  color-scheme: dark;
  --bg-canvas: hsl(28, 12%, 8%);         /* #171412 evening ink */
  --bg-surface: hsl(28, 11%, 12%);       /* #221E1B elevated card */
  --bg-subtle: hsl(28, 10%, 17%);        /* #302B27 muted pill / hover */
  --ink-primary: hsl(36, 25%, 93%);      /* #F2EEE9 warm parchment text */
  --ink-secondary: hsl(34, 10%, 68%);    /* #B6AEA5 secondary text (WCAG AA) */
  --ink-muted: hsl(33, 9%, 58%);         /* #9E958A muted text & placeholders (WCAG AA) */
  --border-subtle: hsl(28, 10%, 20%);
  --border-strong: hsl(28, 12%, 32%);
  --accent-primary: hsl(16, 62%, 58%);   /* #DA7656 warm ember */
  --accent-primary-hover: hsl(16, 65%, 64%);
  --accent-on-primary: hsl(28, 14%, 10%);
  --accent-sage-bg: hsl(140, 20%, 18%);
  --accent-sage-ink: hsl(138, 35%, 74%);
  --danger-ink: hsl(4, 72%, 66%);
  --shadow-card: 0 1px 2px rgba(0, 0, 0, 0.3), 0 8px 24px rgba(0, 0, 0, 0.24);
  --shadow-modal: 0 20px 56px rgba(0, 0, 0, 0.55);
}
```

### 6.3 Layout, Texture & Responsiveness

- Centered journal column (`max-width: 680px`, `margin: 0 auto`, horizontal padding `16px` on mobile, `24px` on `>= 640px`).
- Subtle fractal-noise SVG background texture (`opacity: 0.025`, `pointer-events: none`) so paper surfaces feel tactile rather than flat plastic.
- All interactive buttons, toolbar icons, and list rows must have a minimum hit height of `44px` on touch devices.
- Modals (`FriendFormModal`, `NoteEditorModal`) slide up cleanly from the bottom edge as a bottom sheet on viewports `< 640px` (respecting `padding-bottom: env(safe-area-inset-bottom)`) and center with rounded corners on desktop viewports.

---

## 7. Parallel-Safe `/teamwork` Implementation Phases

Execute these phases in order of dependency. Notice how **Phases 2 & 3** can run concurrently, and **Phase 4b & Phase 5** can run concurrently once shared UI primitives (Phase 4a) exist.

```mermaid
flowchart LR
    P1["Phase 1: Scaffold, Types, SQL & Design System"] --> P2["Phase 2: Pure Domain Logic & Vitest Suite"]
    P1 --> P3["Phase 3: Supabase/Demo Repo, Middleware & Login"]
    P2 --> P4A["Phase 4a: Shared Header, Avatar & Friend Modal"]
    P3 --> P4A
    P4A --> P4B["Phase 4b: Home Directory, Search & Sort (/)"]
    P4A --> P5["Phase 5: Friend Detail & TipTap Note Editor (/friends/[id])"]
    P4B --> P6["Phase 6: Integration, QA & Production Build"]
    P5 --> P6
```

### Phase 1: Project Foundation, Schema & Design System *(Sequential — 1 Agent)*

- **Owned files**:
  - `package.json`, `tsconfig.json`, `next.config.ts`, `eslint.config.mjs`, `vitest.config.ts`, `.gitignore`, `.env.example`
  - `supabase/migrations/0001_init.sql`
  - `src/lib/types.ts`, `src/lib/data/repository.ts`
  - `src/app/globals.css`, `src/app/layout.tsx`, `src/app/manifest.ts`, `src/app/icon.svg`
- **Dependencies to install**:
  - Runtime: `next`, `react`, `react-dom`, `@supabase/supabase-js`, `@supabase/ssr`, `@tiptap/react`, `@tiptap/pm`, `@tiptap/starter-kit`, `@tiptap/extension-underline`, `@tiptap/extension-placeholder`, `lucide-react`
  - Dev: `typescript`, `@types/node`, `@types/react`, `@types/react-dom`, `vitest`, `@playwright/test`, `eslint`, `eslint-config-next`
- **Acceptance gate**: `npx tsc --noEmit && npm run build` passes cleanly.

### Phase 2: Pure Domain Logic & Unit Tests *(Parallel with Phase 3)*

- **Owned files**:
  - `src/lib/dates.ts`
  - `src/lib/sanitize.ts`
  - `src/lib/friends-logic.ts`
  - `src/lib/drafts.ts`
  - `src/lib/avatar-image.ts`
  - `src/lib/__tests__/dates.test.ts`
  - `src/lib/__tests__/sanitize.test.ts`
  - `src/lib/__tests__/friends-logic.test.ts`
  - `src/lib/__tests__/drafts.test.ts`
- **Acceptance gate**: `npm test && npx tsc --noEmit` passes with comprehensive unit tests covering timezone boundaries, `isMeetup = false` exclusion from `lastMetDate`, all 3 sort modes, note-body search snippets, XSS tag/attribute stripping, and draft save/restore/clear.

### Phase 3: Supabase + Local Preview Data Layer & Auth Flow *(Parallel with Phase 2)*

- **Owned files**:
  - `src/lib/supabase/config.ts` (`isSupabaseConfigured()`)
  - `src/lib/supabase/client.ts`
  - `src/lib/supabase/server.ts`
  - `src/proxy.ts`
  - `src/app/auth/callback/route.ts`
  - `src/lib/data/supabase-repo.ts`
  - `src/lib/data/demo-repo.ts`
  - `src/lib/data/get-repository.ts` (returns singleton `KithRepository` for active mode)
  - `src/app/login/page.tsx`
- **Acceptance gate**: `npx tsc --noEmit` passes; `/login` supports both live Supabase OTP and Local Preview Mode's **Open Simulated Magic Link** flow; `demo-repo.ts` seeds the 4 sample friends and persists CRUD operations in `localStorage`.

### Phase 4a: Shared UI Primitives *(Sequential bridge after Phases 2 & 3)*

- **Owned files**:
  - `src/components/theme-toggle.tsx`
  - `src/components/preview-mode-banner.tsx`
  - `src/components/app-header.tsx`
  - `src/components/friend-avatar.tsx`
  - `src/components/friend-form-modal.tsx`
  - `src/components/confirm-dialog.tsx`
- **Acceptance gate**: `npx tsc --noEmit` passes; components adhere strictly to named exports, semantic HTML, and required element IDs.

### Phase 4b: Home Screen Friend Directory *(Parallel with Phase 5)*

- **Owned files**:
  - `src/components/friend-list-row.tsx`
  - `src/app/page.tsx`
- **Acceptance gate**: Renders authenticated user's friends with avatar, first name + optional tag, `# days ago` badge, and note count; supports instant search (with note-body snippet match), persisted sort (`Most Recent`, `Longest Ago`, `Most Notes`), and creating new friends via `FriendFormModal`.

### Phase 5: Friend Detail Timeline & TipTap Note Editor *(Parallel with Phase 4b)*

- **Owned files**:
  - `src/components/pinned-context-card.tsx`
  - `src/components/note-card.tsx`
  - `src/components/rich-text-editor.tsx`
  - `src/components/note-editor-modal.tsx`
  - `src/app/friends/[id]/page.tsx`
- **Acceptance gate**: Displays friend header + Edit/Delete friend actions, inline-editable Pinned Context card, chronological notes (Newest/Oldest toggle), Edit/Delete note actions, and `+` FAB launching `NoteEditorModal` with Bold/Italic/Underline/Bullet/Numbered lists, editable `noteDate`, `isMeetup` toggle, and `localStorage` draft recovery.

### Phase 6: Final Integration, Polish & Verification *(Sequential Final Gate)*

- **Verification checklist**:
  1. `npm test` — all Vitest unit suites pass.
  2. `npm run lint` — zero ESLint errors or warnings.
  3. `npx tsc --noEmit` — zero TypeScript errors; zero `any` in codebase (`rg "\bany\b" src/` reviewed cleanly).
  4. `npm run build` — clean Next.js production build ready for Vercel.
  5. Browser verification across mobile (`390 × 844`) and desktop (`1280 × 800`) viewports in both Light and Dark themes covering login, sorting, search, adding/editing friends, editing pinned context, and saving rich-text notes.
