# Kith — Agent Instructions & Google Style Guide Rules

This document is the binding engineering guide for all AI coding agents, orchestrators, and `/teamwork` subagents working on **Kith**.

Before creating or editing any file:
1. Read this entire file (`docs/AGENTS.md`).
2. Read [docs/PROJECT.md](./PROJECT.md) for the exact product requirements, SQL schema, TypeScript contracts, CSS design tokens, and parallel-safe work packages.

---

## 1. Core Mandate: Human-Understandable Code

Every file you write must be immediately understandable to a human engineer reading it cold six months from now. Optimize for **clarity over cleverness**:

- **File-overview header required**: Start every `.ts` and `.tsx` file with a `/** @fileoverview ... */` block comment (1–3 sentences) stating why the file exists and what it owns.
- **Small, single-purpose files**: Target **under 250 lines** per source file (hard ceiling: 350 lines). Split distinct modals, cards, and pure helpers into their own files rather than building monolithic components.
- **Short, flat functions**: Target **under 40 lines** per helper function. Use early `return` guard clauses and explicit `if` / `else` blocks.
- **No clever tricks**:
  - Do **not** write nested ternary expressions (`a ? (b ? c : d) : e`).
  - Do **not** chain 4+ dense `.reduce()` / `.flatMap()` calls when a straightforward `for (const item of items)` loop is clearer.
  - Do **not** introduce abstract base classes, dependency-injection containers, decorators, proxies, or dynamic code generation.
- **Preserve documentation integrity**: Never strip meaningful comments or JSDoc blocks when editing an existing file unless the documented behavior deliberately changed.

---

## 2. Google TypeScript Style Guide Compliance

All TypeScript and React code must follow the [Google TypeScript Style Guide](https://google.github.io/styleguide/tsguide.html), adapted strictly for Next.js App Router as detailed below.

### 2.1 Exports and Imports

- **Named exports only**: Always use named exports (`export function ...`, `export interface ...`, `export const ...`).
  - **Framework exception**: Next.js App Router requires `export default` *only* on framework entrypoints (`src/app/**/page.tsx`, `src/app/**/layout.tsx`, `src/app/manifest.ts`, and `next.config.ts`). All files under `src/components/` and `src/lib/` **must** use named exports exclusively.
- **No barrel files**: Do **not** create `index.ts` files that re-export symbols (`export * from './foo'`). Import directly from the defining module so every dependency is traceable in one hop.
- **Use `import type`**: Separate type-only imports using `import type { Friend, Note } from '@/lib/types';`.
- **Import ordering**: Group external package imports first, then a blank line, then internal `@/...` or relative `./...` imports.

```ts
/**
 * @fileoverview Pure sorting and search helpers for the Kith friend directory.
 */

import type { Friend, FriendWithStats, Note, SortMode } from '@/lib/types';
import { daysBetweenLocalDates } from '@/lib/dates';

// GOOD: Named export with explicit parameter and return types.
export function sortFriends(
  friends: readonly FriendWithStats[],
  mode: SortMode,
): FriendWithStats[] {
  // ...
}
```

### 2.2 Types, Interfaces, and Nullability

- **Zero `any`**: Never use `any`, `@ts-ignore`, `@ts-expect-error`, or unsafe double casts (`as unknown as T`).
  - At untrusted boundaries (`JSON.parse`, `localStorage`, URL search params), type values as `unknown` and validate them with small, explicit type-guard functions.
- **`interface` vs. `type`**:
  - Use `interface` for all object and component prop shapes (`export interface FriendAvatarProps { ... }`).
  - Use `type` only for unions, string literal sets, or function signatures (`export type SortMode = 'recent' | 'oldest' | 'notes';`).
- **Array syntax**: Use `T[]` or `readonly T[]` for simple types (`Note[]`), and `Array<A | B>` for union/complex element types (`Array<Friend | null>`).
- **Explicit return types**: Always declare explicit return types on exported functions and hooks.

### 2.3 Variables, Control Flow, and Errors

- **`const` by default**: Always declare variables with `const`. Use `let` only when a binding must be reassigned. Never use `var`.
- **Strict equality**: Always use `===` and `!==` (never `==` or `!=`).
- **Braces required**: Always use curly braces `{ ... }` for `if`, `else`, `for`, and `while` bodies, even for single-line statements.
- **`Error` instances only**: Always throw `new Error('Descriptive message')`—never throw raw strings or plain objects.

### 2.4 Naming Conventions

| Construct | Style | Examples |
| :--- | :--- | :--- |
| `.ts` / `.tsx` filenames (outside Next.js route conventions) | `kebab-case` | `friends-logic.ts`, `note-editor-modal.tsx`, `supabase-repo.ts` |
| Interfaces, Type Aliases, React Components | `UpperCamelCase` | `FriendWithStats`, `RichTextEditor`, `NoteCardProps` |
| Functions, Variables, Methods, Properties | `lowerCamelCase` | `formatDaysAgo`, `lastMetDate`, `contentHtml` |
| Module-level immutable constants | `CONSTANT_CASE` | `MAX_AVATAR_SIZE_PX`, `DRAFT_DEBOUNCE_MS` |
| CSS classes & custom properties | `kebab-case` | `.friend-row`, `.note-toolbar-btn`, `--bg-canvas` |

- **Treat acronyms as words** in camelCase identifiers: write `avatarUrl`, `contentHtml`, `parseIsoDate`, `userId` (never `avatarURL`, `contentHTML`, `parseISODate`, or `userID`).

### 2.5 Formatting and JSDoc

- **Indentation**: 2 spaces (never tabs).
- **Semicolons**: Required at the end of every statement.
- **Quotes**: Single quotes (`'...'`) in TypeScript/JavaScript; double quotes (`"..."`) for JSX HTML attributes; template literals (`` `...` ``) only for string interpolation or multi-line strings.
- **Trailing commas**: Include trailing commas on multi-line object literals, arrays, imports, and function parameter lists.
- **TypeScript JSDoc**:
  - Write a concise `/** ... */` JSDoc block on every exported function, interface, constant, and component.
  - **Do NOT include `{type}` annotations** in JSDoc (`@param {string} dateIso` is forbidden by Google TS Style Guide because TypeScript types already enforce them). Write `@param dateIso Calendar date in YYYY-MM-DD format.` instead.

---

## 3. Google HTML/CSS Style Guide & UI Rules

Follow the [Google HTML/CSS Style Guide](https://google.github.io/styleguide/htmlcssguide.html) and Kith's design rules in [docs/PROJECT.md](./PROJECT.md):

1. **Vanilla CSS only**: Do **not** install TailwindCSS, Styled Components, Emotion, or UI component kits that override our design system. Define design tokens in `src/app/globals.css` and style components using clean, descriptive kebab-case classes (or Next.js `.module.css` files referencing those tokens).
2. **Semantic HTML5**:
   - Use `<header>`, `<main>`, `<nav>`, `<section>`, and `<article>` appropriately.
   - Include exactly one `<h1>` per page.
   - Every `<button>` that does not submit a `<form>` **must** explicitly set `type="button"`.
   - Every form control (`<input>`, `<textarea>`, `<select>`) **must** have an associated `<label htmlFor="...">` or `aria-label`.
3. **Deterministic test IDs**: Include the exact `id` attributes specified in [docs/PROJECT.md](./PROJECT.md) on primary interactive elements (`login-email-input`, `friend-search-input`, `add-friend-button`, `add-note-fab`, `note-save-button`, etc.) so automated verification is rock-solid.
4. **CSS hygiene**:
   - 2-space indentation, one declaration per line, trailing semicolon on every property.
   - Omit units after `0` values (`margin: 0;`, not `margin: 0px;`).
   - Mobile-first responsive rules: design for `360px–430px` phone screens first, with touch targets at least `44px × 44px`, and gracefully center content (`max-width: 680px`) on desktop viewports.
5. **Forbidden UI tropes**:
   - No purple/violet accents on dark backgrounds.
   - No glowing neon borders, gradient headline text, or grid/particle backgrounds.
   - No corporate multi-column SaaS dashboards—Kith is an intimate, warm personal journal.

---

## 4. `/teamwork` Multi-Agent Coordination Protocol

When implementing Kith using `/teamwork` (or multiple subagents), follow these rules strictly to prevent merge conflicts, broken builds, and duplicated code:

### 4.1 Phase Ordering & Parallelism

Follow the 6 phases defined in **Section 7 of [docs/PROJECT.md](./PROJECT.md)**:

1. **Phase 1 (Foundation & Design System)** must complete **first** on a single agent before spawning parallel feature workers. It locks down `package.json`, `tsconfig.json`, `src/lib/types.ts`, `src/app/globals.css`, `src/app/layout.tsx`, and `supabase/migrations/0001_init.sql`.
2. **Phase 2 (Pure Domain Logic + Unit Tests)** and **Phase 3 (Supabase/Demo Data Layer + Login)** touch **completely disjoint file sets** and can be executed in parallel once Phase 1 finishes.
3. **Phase 4 (Shared Primitives + Home Screen)** builds `friend-avatar.tsx`, `friend-form-modal.tsx`, `theme-toggle.tsx`, `app-header.tsx`, and `src/app/page.tsx`.
4. **Phase 5 (Friend Detail Timeline + TipTap Note Editor)** builds `rich-text-editor.tsx`, `note-editor-modal.tsx`, `pinned-context-card.tsx`, `note-card.tsx`, and `src/app/friends/[id]/page.tsx`.
   - *Note*: If running Phase 4 and Phase 5 concurrently, extract `friend-avatar.tsx`, `friend-form-modal.tsx`, and `app-header.tsx` first (Phase 4a) so neither worker edits the same file.
5. **Phase 6 (Integration & Verification)** runs full unit tests, lint, typecheck, production build, and live UI checks.

### 4.2 Strict File Ownership

- An agent assigned to a work package may **only** create or edit files listed in its assigned ownership scope.
- If a subagent discovers it needs a change to shared contracts (`src/lib/types.ts` or `src/lib/data/repository.ts`), it must report back to the orchestrator rather than silently editing shared files while peer agents are running.
- Never install unapproved npm packages without orchestrator approval; stick to the dependency list in [docs/PROJECT.md](./PROJECT.md).

### 4.3 Mandatory Verification Gate Before Completion

No task or phase may be marked complete until **all four** commands succeed with exit code `0`:

```bash
npm test
npm run lint
npx tsc --noEmit
npm run build
```

### 4.4 Git & Commit Hygiene

- Keep commits small, logical, and human-readable using Conventional Commits (`feat: implement timezone-safe calendar date helpers`, `test: add vitest coverage for friend sorting and search`, `feat: build TipTap rich-text note editor with draft auto-save`).
- Never commit `.env.local`, `node_modules/`, `.next/`, or temporary debug scripts.
