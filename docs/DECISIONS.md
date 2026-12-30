# ADT Studio — Architecture Decision Records

This document records all significant technology and architecture decisions made for the project, including the reasoning and alternatives considered.

---

ADR 024 belongs to merged [SPEC-0001 / PR #879](https://github.com/unicef/adt-studio/pull/879). The later proposals retain their numbering from 025 onward.

## Table of Contents

1. [Guiding Principle: Pure JS/TS Over Native](#001-pure-jsts-over-native-bindings)
2. [Package Manager: pnpm](#002-pnpm-over-npm-and-yarn)
3. [HTTP Server: Hono](#003-hono-over-express-and-fastify)
4. [Frontend Framework: React + Vite (not Next.js)](#004-react--vite-over-nextjs)
5. [Frontend Ecosystem: TanStack (Router, Query, Table, Form)](#005-tanstack-ecosystem-over-mixed-libraries)
6. [Desktop Runtime: Electron](#006-desktop-runtime-electron)
7. [Styling: Tailwind CSS](#007-tailwind-css-over-css-modules-and-css-in-js)
8. [Validation: Zod](#008-zod-over-io-ts-yup-and-joi)
9. [Database: node-sqlite3-wasm](#009-node-sqlite3-wasm-over-better-sqlite3)
10. [Testing: Vitest](#010-vitest-over-jest)
11. [Conditional Classes: clsx](#011-clsx-over-classnames)
12. [UI Components: shadcn/ui](#012-shadcnui-for-ui-components)
13. [Progress Streaming: SSE](#013-sse-for-pipeline-progress)
14. [Developer Debug Panel](#014-developer-debug-panel-for-pipeline-observability)
15. [Breadcrumb Navigation](#015-breadcrumb-navigation-over-global-header)
16. [Home Page Split Layout](#016-home-page-split-layout)
17. [Two-Level DAG Pipeline (Stage / Step Model)](#017-two-level-dag-pipeline-stage--step-model)
18. [Per-Book Step Run Queue](#018-per-book-step-run-queue)
19. [Unified Stage Sidebar (Single Expandable Rail)](#019-unified-stage-sidebar-single-expandable-rail)
20. [Stage Color System — Single Source of Truth](#020-stage-color-system--single-source-of-truth)
21. [Context-Aware Top Bar Button](#021-context-aware-top-bar-button)
22. [Unified Stage/Step Status via useBookRun](#022-unified-stagestep-status-via-usebookrun)
23. [Visual Refinement + File-Based Debug Screenshots](#023-visual-refinement--file-based-debug-screenshots)
24. [Catalog-Based Freshness from Saved Input Signatures (proposed; #1205 Storyboard draft)](#adr-024)
25. [Sectioning generation preferences, scoped reset and per-page publication](#025-sectioning-mode-changes-preserve-content-and-gate-rendering)

<!-- ADR-026 is reserved by #886. -->
27. [Prompt overrides use writable roots and versioned selections (accepted)](#027-prompt-overrides-use-writable-roots-and-versioned-selections)
28. [Per-element authored fields with no catalog home live in their own versioned node](#028-per-element-authored-fields-with-no-catalog-home-live-in-their-own-versioned-node)
<!-- ADR-029 is claimed by the open #1117; ADR-030 follows. -->
30. [Preserve Selected TTS Output on Failure](#030-preserve-selected-tts-output-on-failure)

---

## 001: Pure JS/TS Over Native Bindings

**Status**: Decided
**Date**: 2026-02-09

### Decision

Always prefer pure JavaScript/TypeScript or WASM-compiled libraries over native C/C++ bindings.

### Context

ADT Studio is a desktop app that needs to run on Windows, macOS, and Linux. Native Node.js bindings (packages using `node-gyp`, `prebuild`, or N-API with compiled C/C++) create significant problems:

- **Cross-platform build failures**: Native modules must be compiled per-platform and per-Node-version. `node-gyp` requires Python, C++ compilers, and platform-specific toolchains — a constant source of CI/CD failures.
- **Desktop packaging**: In Electron (and any desktop wrapper), native bindings add complexity to the build pipeline and increase binary size.
- **Contributor friction**: New developers must install platform-specific build tools before they can `pnpm install`.
- **WASM has matured**: WebAssembly alternatives for performance-critical libraries (SQLite, image processing) now match or exceed the DX of native bindings, with zero compilation step.

### Alternatives Considered

| Approach | Verdict |
|----------|---------|
| Allow native bindings case-by-case | Rejected — creates inconsistency, each native dep is a ticking time bomb for build issues |
| Pure JS only (no WASM) | Too restrictive — some functionality (SQLite, PDF parsing) genuinely benefits from compiled code |
| **Pure JS/TS + WASM** | **Chosen** — best of both worlds: performance via WASM, portability via JS |

---

## 002: pnpm Over npm and yarn

**Status**: Decided
**Date**: 2026-02-09

### Decision

Use pnpm as the package manager for the monorepo.

### Reasoning

- **Disk efficiency**: Content-addressable storage with symlinks means packages are stored once globally, not duplicated across projects.
- **Strict by default**: Prevents phantom dependencies — if a package isn't in your `package.json`, you can't import it. This catches real bugs.
- **First-class workspaces**: `pnpm --filter`, `workspace:*` protocol, topology-aware task execution.
- **Speed**: Faster installs than npm/yarn in monorepo scenarios due to hardlinks and parallel operations.

### Alternatives Considered

| Tool | Why Not |
|------|---------|
| npm | No content-addressable store, slower installs, weaker workspace support |
| yarn (classic) | Hoisting issues, less strict dependency resolution |
| yarn (berry/PnP) | Plug'n'Play is invasive, breaks many packages, steep learning curve |

---

## 003: Hono Over Express and Fastify

**Status**: Decided
**Date**: 2026-02-09

### Decision

Use Hono as the HTTP server framework for the API.

### Reasoning

- **Tiny footprint (~14KB)**: Critical for desktop builds — we want the API to add minimal overhead when bundled into the API server that the Electron app runs in a utility process.
- **TypeScript-first**: Typed routes, typed middleware, typed context — no `@types/express` needed.
- **Faster benchmarks**: Outperforms Express on request throughput.
- **Edge-portable**: Runs on Node.js, Deno, Bun, Cloudflare Workers — future-proof if we ever move the API.
- **Built-in middleware**: CORS, body parsing, error handling, auth helpers without extra packages.

### Alternatives Considered

| Framework | Why Not |
|-----------|---------|
| Express | Large, slow, requires many middleware packages, weak TypeScript support |
| Fastify | Good performance but larger footprint, plugin system adds complexity we don't need |
| tRPC | Couples frontend and backend too tightly, we want a clean HTTP API boundary |

---

## 004: React + Vite Over Next.js

**Status**: Decided
**Date**: 2026-02-09

### Decision

Use React with Vite as a pure SPA, not Next.js.

### Reasoning

ADT Studio is a **desktop-first application** embedded in an Electron renderer. This changes the entire calculus:

1. **No server needed in the frontend**: Next.js brings SSR, server components, API routes, and a Node.js server — none of which apply. The desktop shell serves static HTML/JS/CSS, not from a Next.js server.
2. **SPA is the right model**: The app runs locally, talks to a local Hono API via HTTP. There's no SEO, no initial page load from a remote server, no need for streaming SSR.
3. **Vite is faster for development**: Near-instant HMR via native ES modules vs. Next.js's webpack/turbopack compilation.
4. **Simpler build output**: Vite produces a static `dist/` folder. Next.js produces a `.next/` directory that expects a Node.js runtime to serve it.
5. **Smaller bundle**: No Next.js runtime, no React Server Components hydration, no router overhead.
6. **Monorepo simplicity**: Vite's config is minimal. Next.js in a monorepo requires careful configuration of `transpilePackages`, `serverComponentsExternalPackages`, and module resolution.

### Why not Next.js specifically

| Next.js Feature | ADT Studio Need | Verdict |
|-----------------|-----------------|---------|
| SSR/SSG | Not needed (desktop app, no SEO) | Unnecessary complexity |
| Server Components | No server in frontend | Not applicable |
| API Routes | We have Hono for this | Duplicate |
| File-based routing | We use TanStack Router (type-safe) | Prefer explicit routes |
| Image optimization | Local app, not web-served | Not needed |
| Middleware | Hono handles this server-side | Not applicable |

### Alternatives Considered

| Framework | Why Not |
|-----------|---------|
| Next.js | Overkill — SSR/SSG/server components not needed, adds complexity to Electron embedding |
| Create React App | Deprecated, slow, ejection required for customization |
| Remix | Server-focused like Next.js, same issues for a desktop SPA |
| SvelteKit | Would require the team to learn Svelte, React ecosystem is more mature |

---

## 005: TanStack Ecosystem Over Mixed Libraries

**Status**: Decided
**Date**: 2026-02-09

### Decision

Adopt the full TanStack ecosystem: Router, Query, Table, and Form. Not individual pieces from different library authors.

### Reasoning

**One team, one philosophy, designed to work together.**

The core problem with mixing libraries (React Router + SWR + react-hook-form + react-table) is integration friction. Each library has its own:
- State model and lifecycle
- TypeScript approach (some type-safe, some not)
- Error handling pattern
- Caching strategy

TanStack eliminates this by providing a unified ecosystem where type safety flows from Router → Query → Table → Form.

#### TanStack Router (over React Router)

- **Type-safe routes**: Route params, search params, and loaders are all typed at compile time. A typo in a route path or param name is a TS error, not a runtime 404.
- **Search params as state**: URL search params are treated as first-class typed state — like `useState` but synced to the URL. Perfect for filters, pagination, sorting.
- **Integrated data loading**: Route loaders integrate with TanStack Query, so data prefetching happens at the routing level.
- **React Router v7 caveat**: React Router v7 added type safety, but only in "framework mode" (Remix-style). In SPA mode (which we need for desktop embedding), you don't get the enhanced features. TanStack Router is type-safe in all modes.

#### TanStack Query (over manual useEffect/fetch)

- **Caching and deduplication**: Multiple components requesting the same data get a single network call.
- **Stale-while-revalidate**: Show cached data immediately, refresh in background.
- **Automatic refetching**: `refetchInterval`, `refetchOnWindowFocus`, `refetchOnReconnect`.
- **Mutations with optimistic updates**: Built-in rollback on failure.
- **Loading/error states**: Consistent pattern across the entire app.
- **Replaces**: Manual `useEffect` + `useState` + `setInterval` polling pattern.

#### TanStack Table (over custom table implementations)

- **Headless**: Provides sorting, filtering, pagination, grouping, virtualization logic — we provide our own Tailwind-styled UI.
- **Type-safe columns**: Column definitions are typed against the data shape.
- **No lock-in**: Since it's headless, we can change the UI without touching the logic.

#### TanStack Form (over react-hook-form)

- **Zod integration**: Native adapter for Zod schemas — same schemas we use everywhere.
- **Type-safe fields**: Field names and values are typed from the form schema.
- **Framework-agnostic**: Same mental model as the rest of TanStack.

### Alternatives Considered

| Library | Why Not |
|---------|---------|
| React Router | Type safety only in framework mode; we need SPA mode for the Electron renderer |
| SWR | Less features than TanStack Query, no mutation support built-in |
| react-hook-form | Good library but separate ecosystem, TanStack Form integrates better with our Zod-first approach |
| AG Grid / DataGrid | Heavy, opinionated UI — we want headless + Tailwind |
| Redux Toolkit Query | Brings in Redux, which we explicitly avoid |

---

## 006: Desktop Runtime — Electron

**Status**: Decided (supersedes the earlier Tauri v2 selection)
**Date**: 2026-04-28

### Decision

Use Electron (driven by [electron-vite](https://electron-vite.org/) for development and [electron-builder](https://www.electron.build/) for packaging) as the desktop runtime. The API server is bundled by esbuild and started in a utility process by the Electron main process, which then loads the Studio SPA in the renderer.

### Context

The project initially adopted Tauri v2 with a Node.js sidecar binary compiled via `@yao-pkg/pkg` and spawned from a Rust `lib.rs`. In practice, this stack hit several friction points that mattered more than Tauri's bundle-size advantage:

- **Rust toolchain dependency**: Every contributor (and every CI job) had to install `rustup`, plus per-OS native build tools (Visual Studio C++ on Windows, Xcode CLT on macOS, `libwebkit2gtk` and friends on Linux). This conflicted with the project principle of minimizing contributor friction.
- **Webview inconsistencies**: Tauri uses the host OS's system webview (WebView2 on Windows, WKWebView on macOS, WebKitGTK on Linux). Behavior diverged enough — especially around large iframes used by the storyboard preview, screenshot capture, and PDF rendering — that platform-specific workarounds began to creep into the SPA.
- **Sidecar packaging complexity**: Compiling the Node.js API into a standalone binary, copying it plus WASM assets into a Tauri-recognized sidecar slot, and invoking it from Rust added build steps that were brittle and slow to iterate on.
- **Same-language backend**: The Electron main process runs Node.js, the same runtime as the rest of the stack. This eliminates the Rust glue and lets the main process start the API's esbuild bundle with `utilityProcess.fork` instead of a compiled standalone binary.
- **Mature ecosystem**: Electron's tooling (electron-vite, electron-builder, code signing for Windows/macOS, auto-update, native dialogs) is well-trodden and matches existing patterns in the codebase.

### Trade-offs Accepted

| Aspect | Tauri (previous) | Electron (chosen) |
|--------|------------------|-------------------|
| Bundle size | ~10× smaller (system webview) | Larger (~150 MB, bundles Chromium) |
| Memory | Lower | Higher (separate Chromium process) |
| Backend language | Rust | Node.js (same as the rest of the stack) |
| Webview consistency | Varies per OS | Identical Chromium on every platform |
| Build prerequisites | Rust + per-OS native toolchains | Node.js + pnpm only |
| Security model | Allowlist-based permissions | Chromium sandbox + contextIsolation/preload |

The Chromium-bundled binary size is acceptable for an installable desktop app, and consistent rendering across platforms is worth the cost given how visually rich the storyboard/preview surfaces are.

### Architecture

- **Renderer** — the Studio SPA, served by Vite in dev and from `out/renderer/` in production via electron-vite.
- **Preload** — exposes a narrow `window.electronAPI` bridge with `contextIsolation` enabled. The renderer reads the API base URL and platform helpers from this bridge.
- **Main** — starts the bundled `api-server.mjs` in an Electron utility process on a free local port, then opens windows pointing at the appropriate URLs.
- **API bundle** — produced by `apps/api/scripts/bundle-electron-server.mjs` (esbuild) plus `install-server-runtime.mjs` for runtime-only deps that can't be statically bundled (jsdom, playwright, tailwindcss, postcss, esbuild).
- **Packaging** — handled by `apps/desktop/electron-builder.js`, with NSIS (Windows), DMG (macOS), and AppImage (Linux) targets and `extraResources` for `prompts/`, `templates/`, `config.yaml`, `config/`, and `assets/`.

### Alternatives Considered

| Option | Why Not |
|--------|---------|
| Stay on Tauri v2 + Node sidecar | Rust toolchain requirement and per-OS webview drift outweighed the bundle-size win |
| Plain web app (no desktop wrapper) | Loses native file dialogs, OS integration, and offline-friendly install model |
| Neutralino / NW.js | Smaller communities, less mature signing/notarization tooling than Electron |

---

## 007: Tailwind CSS Over CSS Modules and CSS-in-JS

**Status**: Decided
**Date**: 2026-02-09

### Decision

Use Tailwind CSS utility classes exclusively for styling.

### Reasoning

- **No CSS files to manage**: Styles live in JSX, no context switching.
- **Consistent design system**: Built-in spacing, color, and typography scales.
- **Purged output**: Only used classes end up in the bundle.
- **No runtime**: Unlike styled-components or Emotion, Tailwind has zero JS runtime cost.
- **clsx for conditionals**: Clean, readable conditional class composition.

### Alternatives Considered

| Approach | Why Not |
|----------|---------|
| CSS Modules | Requires separate `.module.css` files, context switching, no design system |
| styled-components | JS runtime overhead, breaks with SSR (not our concern but still), verbose |
| Emotion | Same issues as styled-components |
| vanilla-extract | Type-safe but requires build step config, extra complexity |

---

## 008: Zod Over io-ts, Yup, and Joi

**Status**: Decided
**Date**: 2026-02-09

### Decision

Use Zod for all schema validation and type inference.

### Reasoning

- **Single source of truth**: Define a Zod schema once, infer the TypeScript type with `z.infer<>`. No duplicate interface + schema definitions.
- **Runtime + compile-time**: Validates at runtime (API boundaries) and provides compile-time types.
- **`.safeParse()`**: Non-throwing validation perfect for API error handling.
- **Composable**: Schema composition, transforms, refinements, defaults.
- **TanStack Form integration**: Native Zod adapter for form validation.

### Alternatives Considered

| Library | Why Not |
|---------|---------|
| io-ts | Functional programming style (fp-ts dependency), steeper learning curve, worse DX |
| Yup | Weaker TypeScript inference, larger bundle, less performant |
| Joi | No TypeScript inference at all, designed for Node.js server-side only |
| ArkType | Promising but less mature ecosystem, fewer integrations |

---

## 009: node-sqlite3-wasm Over better-sqlite3

**Status**: Decided
**Date**: 2026-02-09

### Decision

Use `node-sqlite3-wasm` (pure WASM SQLite) instead of `better-sqlite3` (native C binding).

### Reasoning

This directly follows from [Decision 001: Pure JS/TS Over Native](#001-pure-jsts-over-native-bindings).

- **No native compilation**: `better-sqlite3` requires `node-gyp` and a C++ compiler. `node-sqlite3-wasm` is a WASM binary that works everywhere Node.js runs.
- **Cross-platform by default**: No platform-specific prebuilds, no desktop runtime rebuild steps.
- **File system persistence**: Unlike `sql.js` (in-memory only without manual serialization) or `@sqlite.org/sqlite-wasm` (browser-only), `node-sqlite3-wasm` has a VFS that maps SQLite file operations to Node.js's `fs` API.
- **Based on SQLite 3.51.1**: Current SQLite version, actively maintained.
- **Synchronous API**: Same synchronous query pattern as `better-sqlite3`.

### Trade-offs

- **Manual cleanup required**: `node-sqlite3-wasm` is not fully garbage-collected. You must call `db.close()` when done, otherwise you risk memory leaks. This is manageable with proper lifecycle management.
- **Slightly slower than native**: WASM has ~10-20% overhead vs native C for CPU-bound operations. For our use case (book metadata, entity versioning), this is negligible.

### Alternatives Considered

| Library | Why Not |
|---------|---------|
| better-sqlite3 | Native C++ binding — violates pure JS/TS principle, causes cross-platform build issues |
| sql.js | Compiles SQLite to WASM but only supports in-memory databases. Persistence requires manual import/export of the entire DB as a binary blob — not suitable for file-based book storage |
| @sqlite.org/sqlite-wasm | Official SQLite WASM build but browser-only. Node.js support limited to in-memory databases without persistence |
| Drizzle ORM | ORM abstraction layer — adds complexity, we want direct SQL control. Could layer on top later if needed |
| Prisma | Heavy, requires code generation step, runs a Rust query engine binary (another native dep) |
| Flat JSON files | Sufficient for simple cases but entity versioning with queries (get latest version, filter by type) benefits from SQL |

---

## 010: Vitest Over Jest

**Status**: Decided
**Date**: 2026-02-09

### Decision

Use Vitest as the test runner.

### Reasoning

- **Native ESM**: Works with ES modules out of the box. Jest requires `--experimental-vm-modules` or transform configuration.
- **Vite pipeline**: Reuses Vite's transform pipeline — tests run the same code as development.
- **Faster**: Worker-thread-based execution, instant re-runs in watch mode.
- **Jest-compatible API**: `describe`, `it`, `expect`, `vi.mock` — minimal migration effort.
- **Built-in coverage**: Via c8/v8, no separate package needed.

### Alternatives Considered

| Runner | Why Not |
|--------|---------|
| Jest | ESM support still experimental, slower, requires babel/ts-jest transforms |
| Mocha + Chai | More configuration needed, no built-in mocking, dated DX |
| Node.js test runner | Too minimal, no watch mode, limited ecosystem |

---

## 011: clsx Over classnames

**Status**: Decided
**Date**: 2026-02-09

### Decision

Use clsx for conditional CSS class composition.

### Reasoning

- **~228 bytes**: Significantly smaller than classnames.
- **Same API**: Drop-in replacement, identical function signature.
- **Better tree-shaking**: ES module by default.
- **Perfect for Tailwind**: Conditional utility class patterns like `clsx("p-4", isActive && "bg-blue-100")`.

### Alternatives Considered

| Library | Why Not |
|---------|---------|
| classnames | Larger bundle (~600 bytes), CommonJS default, same API but bigger |
| Template literals | Messy for multiple conditions, no falsy value handling |
| tailwind-merge | Overkill unless we have conflicting utility classes (we shouldn't with proper component structure) |

---

## 012: shadcn/ui for UI Components

**Status**: Decided
**Date**: 2026-02-10

### Decision

Use shadcn/ui as the component library for the React frontend (Default style, Neutral base, UNICEF blue accent).

### Reasoning

- **Not a dependency**: shadcn/ui is a copy-paste system. Components are copied into `src/components/ui/`, not installed as a package. We own the code.
- **Tailwind-native**: Built entirely on Tailwind CSS. No conflicting styling systems.
- **Radix primitives**: Uses Radix UI headless primitives for accessibility (keyboard nav, ARIA, focus management).
- **Consistent design**: Pre-built Button, Dialog, Select, Input, Table, Form, Card etc. prevents subtly-different components for similar needs.
- **Customizable**: CSS variables for theming via Tailwind v4's `@theme` directive.

### Alternatives Considered

| Option | Why Not |
|--------|---------|
| Raw Tailwind only | Slower to build, more code to maintain, higher risk of inconsistent components |
| MUI / Ant Design | Heavy, opinionated, JS runtime for styling, conflicts with Tailwind approach |
| Headless UI | Fewer components, would need to build more from scratch |
| Radix directly | shadcn is already built on Radix — gives us the styled layer for free |

---

## 013: SSE for Pipeline Progress

**Status**: Decided
**Date**: 2026-02-10

### Decision

Use Server-Sent Events (SSE) for streaming real-time pipeline progress from API to frontend. The SSE connection is **always-on** — it opens when the book layout mounts and stays open until unmount. SSE events patch the TanStack Query cache directly via `setQueryData`, eliminating the need for a separate local state machine.

### Reasoning

- **One-way stream**: Pipeline progress is server→client only. SSE is purpose-built for this.
- **Native browser support**: `EventSource` API with automatic reconnection — no toggle or manual reconnect logic needed.
- **Hono built-in**: `streamSSE()` helper, zero extra dependencies.
- **Matches pipeline design**: Pipeline already emits `ProgressEvent` (discriminated union). We serialize and send.
- **Always-on eliminates race conditions**: No SSE enable/disable toggle means no missed events during connection setup. On `open` (including reconnection), a full `step-status` refetch runs to catch any events missed during the gap.
- **Cache-patching avoids dual-source bugs**: SSE events update the same TanStack Query cache that the `step-status` endpoint populates. Components read from one source via `useBookRun()`.

### Alternatives Considered

| Option | Why Not |
|--------|---------|
| Polling | Higher latency, unnecessary requests, less responsive UI |
| WebSocket | Full duplex overkill for one-way progress, more complex server setup |
| SSE with local state machine | Dual-source (SSE state + query cache) required reconciliation everywhere, caused bugs |

---

## 014: Developer Debug Panel for Pipeline Observability

**Status**: Decided
**Date**: 2026-02-10

### Decision

Add a browser-DevTools-style bottom drawer panel (toggled via `Cmd+Shift+D`) on book workflow routes for inspecting LLM logs, pipeline stats, active config, and entity version history. Also provide a dedicated popout route (`/books/$label/debug`) for detached debugging in a separate window.

### Reasoning

- **Iteration speed**: Pipeline development requires seeing exactly what's happening — prompts sent, cache hits, token usage, validation failures. This data exists in `llm_log` but was only accessible via raw SQL.
- **Zero external tools**: No need to open a separate DB viewer or log aggregator. Everything is in the browser, colocated with the pipeline output.
- **Live + historical**: SSE `llm-log` events stream during a run (summary only, no full prompts in SSE). Full prompt/response detail fetched on demand from REST endpoints.
- **Docked + detached workflows**: The bottom drawer supports in-context debugging, while `/books/$label/debug` supports dedicated multi-monitor or side-by-side debugging during long runs.
- **Cost awareness**: Token counts and estimated cost displayed per step, helping catch expensive prompts early.
- **Config visibility**: Merged config (global + book override) displayed in a structured read-only view, clarifying which settings are active.
- **Minimal footprint**: 4 REST endpoints, 1 SSE event type, and lightweight React route/components. No new dependencies.

### Alternatives Considered

| Option | Why Not |
|--------|---------|
| External log viewer | Requires switching context, additional setup, not integrated with pipeline UI |
| Browser console logging | Unstructured, lost on page refresh, no filtering/aggregation |
| Dedicated debug-only app/shell | More routing and layout complexity than needed; a single popout route is sufficient |

---

## 015: Breadcrumb Navigation Over Global Header

**Status**: Decided
**Date**: 2026-02-10

### Decision

Remove the global header bar and use per-page breadcrumb navigation instead.

### Reasoning

- **Vertical space**: A persistent header with "ADT Studio" title consumed 36-56px on every page. On a desktop app where every pixel matters for pipeline output and storyboards, this is wasted space.
- **Context-aware**: Breadcrumbs (e.g., `ADT Studio / Book Title / Storyboard`) provide navigation context that a static header doesn't — the user always knows where they are in the hierarchy.
- **Consistency**: Every page follows the same pattern: breadcrumb trail at the top, then page content. The home page uses its title as the breadcrumb root.

### Alternatives Considered

| Option | Why Not |
|--------|---------|
| Slim header (36px) | Still wastes vertical space on every page for a static label |
| Floating action button | Inconsistent with the rest of the navigation model |
| Sidebar nav | Wastes horizontal space, overkill for a 4-level hierarchy |

---

## 016: Home Page Split Layout

**Status**: Decided
**Date**: 2026-02-10

### Decision

Home page uses a 30/70 vertical split: workflow guide on the left, books list on the right.

### Reasoning

- **No dead space**: With few books, a full-width grid leaves a massive void. The workflow column fills vertical space naturally with the 5-step timeline.
- **Onboarding built-in**: New users see how the tool works without navigating to a separate help page.
- **Book list as vertical cards**: Full-width horizontal cards in a single column show all metadata (title, label, authors, publisher, language, page count) with always-visible edit/delete actions — more information density than small grid cards.

### Alternatives Considered

| Option | Why Not |
|--------|---------|
| Full-width book grid | Massive empty space with 1-2 books, workflow hidden at bottom |
| Centered content | Looks unfinished on wide screens, wastes horizontal space |
| Workflow as horizontal strip | Compact but takes away from the books section, hard to show 5 steps with descriptions |

---

## 017: Two-Level DAG Pipeline (Stage / Step Model)

**Status**: Decided
**Date**: 2026-02-19

### Decision

Organize the pipeline as a two-level DAG with a single source of truth in `packages/types/src/pipeline.ts`. The two levels are:

- **Stages** — High-level groupings visible in the UI (Extract, Storyboard, Quizzes, Captions, Glossary, Translate, Speech, Package). Stages have inter-stage dependencies forming a DAG.
- **Steps** — Atomic processing operations within a stage (e.g., `image-filtering`, `page-sectioning`, `tts`). Steps have intra-stage dependencies and can run in parallel when their dependencies are met.

### Context

Previously, the pipeline topology was duplicated in multiple places:
- A hardcoded `STEP_ORDER` array in the API step runner
- A separate `UI_STEP_ORDER` with step-to-UI mappings in the frontend hooks
- Hardcoded sub-step lists in every view component
- A flat step list in the CLI runner

Each location had its own notion of ordering, grouping, and dependencies. Adding or reordering a step required changes across 5+ files, and inconsistencies crept in.

### The `PIPELINE` Constant

```typescript
// packages/types/src/pipeline.ts
export const PIPELINE: StageDef[] = [
  {
    name: "extract",
    label: "Extract",
    dependsOn: [],
    steps: [
      { name: "extract", label: "PDF Extraction" },
      { name: "metadata", label: "Metadata", dependsOn: ["extract"] },
      { name: "image-filtering", label: "Image Filtering", dependsOn: ["extract"] },
      // ... more steps with intra-stage dependencies
    ],
  },
  {
    name: "storyboard",
    label: "Storyboard",
    dependsOn: ["extract"],   // inter-stage dependency
    steps: [
      { name: "page-sectioning", label: "Page Sectioning" },
      { name: "web-rendering", label: "Web Rendering", dependsOn: ["page-sectioning"] },
    ],
  },
  // ... more stages
]
```

Derived lookups (`STAGE_ORDER`, `STEP_TO_STAGE`, `STAGE_BY_NAME`, `ALL_STEP_NAMES`) are computed once from `PIPELINE` and exported alongside it.

### What Derives From PIPELINE

| Consumer | What it derives |
|----------|----------------|
| CLI (`packages/pipeline/src/cli.ts`) | Progress bars grouped by stage, step labels |
| DAG runner (`packages/pipeline/src/pipeline-dag.ts`) | Execution graph, parallelism |
| API step runner (`apps/api/src/services/step-runner.ts`) | Stage ordering, step groupings |
| API routes (`apps/api/src/routes/steps.ts`) | Topology for range-based execution |
| UI sidebar (`StepSidebar.tsx`) | Stage list and navigation |
| UI run cards (`StageRunCard.tsx`) | Sub-step list per stage |
| UI step indicator (`StepIndicator.tsx`) | Step ordering and labels |
| UI hooks (`step-mapping.ts`, `step-run-range.ts`) | Stage ordering, step-to-stage mapping |

### Alternatives Considered

| Approach | Why Not |
|----------|---------|
| Flat step list with hardcoded groupings | No DAG, no parallelism within groups, grouping logic duplicated everywhere |
| Config file (JSON/YAML) | Loses TypeScript type safety, requires runtime parsing |
| Database-driven pipeline | Over-engineered for a fixed pipeline, adds latency and complexity |
| Separate definitions per consumer | What we had before — led to duplication and drift |

---

## 018: Per-Book Step Run Queue

**Status**: Decided
**Date**: 2026-02-20

### Decision

When a user starts a stage run while another is already running for the same book, queue it and execute sequentially rather than rejecting with HTTP 409. The frontend serializes API calls through a promise chain to guarantee ordering matches click order.

### Context

Previously, starting a stage run while another was active returned HTTP 409 ("step run already in progress"). The individual stage views only checked if *their own* stage was running (not any stage), so the Run button appeared enabled. Clicking it called `startRun()` which wiped global progress state, then the API call failed — leaving the UI corrupted with no progress indicators.

The natural user intent is "run Extract, then run Storyboard" — this should just work without requiring them to wait for each stage to finish before clicking the next.

### Architecture

#### Backend Queue (`apps/api/src/services/step-service.ts`)

Each book has a `BookRunState = { active: StepRunJob | null, queue: QueuedStepRun[] }`. When a run is requested:

- **No active job**: Start immediately, return `{ status: "started" }`
- **Active job exists**: Push to queue, return `{ status: "queued" }`

An `executeJob()` → `drainQueue()` cycle ensures the next queued job starts automatically when the current one completes (success or failure). Stages are independent — a failure in one doesn't block the next.

#### Deferred Data Clearing (`beforeRun` callback)

Each job carries a `beforeRun` callback that clears downstream pipeline data. This runs when the job *starts executing*, not when enqueued. This is critical — if a user queues Storyboard while Extract is running, we must not clear storyboard data until Extract finishes and Storyboard actually starts. The callback is idempotent (guarded by a `ran` flag) to handle any edge cases.

#### SSE Stream Continuity

The SSE stream (`GET /steps/status`) stays open across queue transitions. A new `queue-next` event type tells the frontend when a queued run starts executing. The stream only closes when the active job finishes AND the queue is empty.

#### Frontend Promise Chain (`apps/studio/src/hooks/use-book-run.ts`)

A `runChainRef` (ref to a `Promise<void>`) serializes API calls. Each `queueRun()` call chains onto the previous promise, ensuring HTTP POSTs arrive at the server in the exact order the user clicked — even if they click rapidly. Without this, concurrent `fetch()` calls could arrive out of order due to network timing.

#### Centralized `queueRun` Context Function

All run handlers call `queueRun(options)` from `useBookRun()`. The function does an optimistic cache update (mark stage "queued", clear downstream steps via `getStageClearOrder`), then chains the API call. This is provided through `BookRunContext`, eliminating duplication and ensuring consistent behavior.

#### Query Invalidation

`queueRun` invalidates `step-status` after the API call returns (backend has already cleared downstream data). SSE events trigger targeted invalidation on `step-complete` (per-stage data queries) and full refetch on `complete` / `queue-next`.

### Key Files

| File | Role |
|------|------|
| `apps/api/src/services/stage-service.ts` | Backend queue logic, `BookRunState`, `drainQueue()`, `getStageStates()` |
| `apps/api/src/routes/stages.ts` | Route changes, `beforeRun` closure, SSE stream, `step-status` endpoint |
| `apps/studio/src/hooks/use-book-run.ts` | Unified hook: TanStack Query + SSE cache-patching + `queueRun` + promise chain |
| `apps/studio/src/routes/books.$label.tsx` | `BookRunProvider` wrapping book layout |
| `apps/studio/src/components/pipeline/stages/*` | All handlers use `queueRun` from `useBookRun()` |

### Alternatives Considered

| Approach | Why Not |
|----------|---------|
| Fix the 409 guard (disable Run button globally) | Works but poor UX — users must wait for each stage before clicking the next |
| Client-side queue only | Race conditions between tabs/reconnects, server doesn't know about ordering |
| WebSocket for bidirectional control | Overkill — SSE already handles server→client; we only need client→server ordering |
| External job queue (Bull, BullMQ) | Violates "minimize dependencies" principle, in-memory queue is sufficient for single-user desktop app |
 
---

## 019: Unified Stage Sidebar (Single Expandable Rail)

**Status**: Decided
**Date**: 2026-02-20

### Decision

The stage sidebar uses a single component with one shared DOM structure for both collapsed (icon-only) and expanded (labels visible) states. The rail overlays the pages panel on hover via CSS `group-hover` and `overflow-hidden`, with no JavaScript-driven show/hide logic for labels.

### Context

The sidebar originally had two completely separate code paths: an icon rail for when the pages panel was open, and a full labeled list for when it was closed. These diverged visually and structurally, leading to inconsistencies (different widths, different rounding, different hover states).

### Key Design Choices

- **Single DOM structure**: One `stageItems` array rendered in all modes. No conditional component swap.
- **CSS-driven expansion**: The inner panel uses `w-12 group-hover/rail:w-[220px]` with `overflow-hidden`. Labels are always in the DOM — they're clipped by width, not toggled via `display`. This prevents flash-before-collapse when using transition delays.
- **Transition delay**: `delay-150` on collapse, `group-hover/rail:delay-100` on expand. Prevents twitchy hover behavior.
- **`railCollapsed`**: The rail collapses only when `effectivePagesOpen && !isSettings`. When settings are open, the rail expands to show settings sub-tabs.
- **Fixed export button**: The export button sits outside the expanding overlay (below the `flex-1` rail area) so it doesn't resize during hover transitions.

### Alternatives Considered

| Approach | Why Not |
|----------|---------|
| Two separate components | Led to visual drift, double maintenance |
| JavaScript hover state with `useState` | Adds re-renders, harder to coordinate with CSS transitions |
| `display: none` / `inline` toggling for labels | Flashes on hover exit before the width transition starts — `overflow-hidden` clipping is smoother |

---

## 020: Stage Color System — Single Source of Truth

**Status**: Decided
**Date**: 2026-02-20

### Decision

All stage colors are defined once in `apps/studio/src/components/pipeline/stage-config.ts`. Each stage has:

- `color` — Tailwind bg class (e.g. `bg-blue-600`), used for backgrounds, icon fills, card headers, step headers
- `hex` — Same color as a hex string (e.g. `#2563eb`), used for SVG strokes (progress ring) and inline styles (top-bar button)
- `borderDark` — Border variant (e.g. `border-blue-600`), used for card outlines
- `textColor`, `bgLight`, `borderColor` — lighter variants for secondary uses

No other file should define color hex values or Tailwind color mappings for stages. Consumers look up from `STAGES` via `STAGES.find(s => s.slug === slug) ?? STAGES[0]`, eliminating hardcoded fallback colors.

### Context

Stage colors were previously scattered across multiple files: a `COLOR_MAP` in `StepProgressRing.tsx`, a `STAGE_HEX` map in `books.$label.tsx`, a `HOVER_BG_BY_COLOR` map in `StageRunCard.tsx`, and the stage config itself. Changing a color shade required updating 4+ files. After unification, changing the shade from 500→700→600 required editing only `stage-config.ts` (plus the `HOVER_BG_BY_COLOR` in StageRunCard which maps `bg-*` to `hover:bg-*` for Tailwind JIT).

### Tailwind JIT Constraint

Tailwind's JIT compiler scans source files for complete class name strings. Dynamic class generation like `` `bg-${color}-600` `` or `` `hover:${bgClass}` `` will not be detected. All Tailwind classes must appear as complete literal strings in source code.

For hover variants that depend on the stage color, use either:
- A static lookup map (e.g. `HOVER_BG_BY_COLOR` mapping `"bg-blue-600"` → `"hover:bg-blue-600"`)
- CSS custom properties with arbitrary value syntax: `style={{ '--stage-clr': hex }}` + `className="text-[var(--stage-clr)] hover:bg-[var(--stage-clr)]"`

---

## 021: Context-Aware Top Bar Button

**Status**: Decided
**Date**: 2026-02-20

### Decision

The top-right button in the sidebar header changes based on the active stage:

| Stage | Button | Action |
|-------|--------|--------|
| Book | Settings gear | Opens API key settings dialog |
| Preview | Rotate/refresh icon | Dispatches `adt:repackage` event |
| All others | Settings gear | Navigates to that stage's settings page |

The button is rendered as a round circle filled with the stage's `hex` color (via inline `backgroundColor` style), with a white icon. This provides a visual hint of which stage is active even in the header.

### Context

Previously, each stage row in the sidebar had its own settings gear or refresh button inline. This cluttered the stage list, especially when the rail was collapsed. Moving the action to the fixed header position keeps it always accessible and consistent.

---

## 022: Unified Stage/Step Status via useBookRun

**Status**: Decided
**Date**: 2026-02-20

### Decision

Replace the dual-source stage/step status system (local React state from SSE + server TanStack Query cache) with a single unified `useBookRun()` hook that treats the TanStack Query cache as the sole source of truth, patched live by SSE events.

### Context

Previously, stage/step status came from two independent sources:

1. **Local React state** (`use-stage-run.ts`) — SSE progress events populated `steps`, `subSteps`, `targetSteps` maps. Lost on page refresh.
2. **Server query cache** (`step-status` via TanStack Query) — DB `step_completions` table. Survived refresh but lagged behind SSE.

Every consumer had to consult both, with guards like `stageIsActive`, `completedNodes` fallback, manual `setQueryData` calls, and `sseEnabled` toggling with reconnection logic. Stage views each had 5-10 lines of boilerplate combining these sources. Bugs arose when the two sources disagreed — e.g., step statuses not clearing on rerun, spinners not stopping when DB said "done" but SSE said "running".

### Architecture

1. **Backend `step-status` endpoint** (`GET /books/:label/step-status`) merges `StageService.getStageStates()` (in-memory run state: running/queued/error) with DB `step_completions` (done) into a single response with per-stage and per-step states.

2. **Always-on SSE** — one connection per book, open on mount, close on unmount. No toggle, no reconnect logic. `EventSource` handles reconnection natively. On `open`, a full refetch catches any missed events.

3. **SSE patches query cache** — `step-start`, `step-complete`, `step-error` etc. directly call `setQueryData` on the `step-status` query. Sub-step progress (page X/Y) is stored in a `useRef<Map>` with a tick counter for reactivity.

4. **Single hook API** — `useBookRun()` provides `stageState()`, `stepState()`, `stepProgress()`, `queueRun()`, `error`, `isRunning`. Stage views go from ~7 lines of status boilerplate to ~2.

### Key Files

| File | Role |
|------|------|
| `apps/api/src/services/stage-service.ts` | `getStageStates()` — merges in-memory run state |
| `apps/api/src/routes/stages.ts` | Unified `step-status` endpoint, always-on SSE |
| `apps/studio/src/hooks/use-book-run.ts` | TanStack Query + SSE cache-patching + `queueRun` |
| `apps/studio/src/routes/books.$label.tsx` | `BookRunProvider` wrapping book layout |

### Alternatives Considered

| Approach | Why Not |
|----------|---------|
| Keep dual-source, fix reconciliation bugs | Fundamental complexity — every new consumer must correctly merge two sources |
| Move all state to SSE (no query cache) | Loses state on page refresh, can't preload status before SSE connects |
| Polling instead of SSE | Higher latency, unnecessary requests — SSE is already working well |

---

## 023: Visual Refinement + File-Based Debug Screenshots

**Status**: Decided  
**Date**: 2026-03-09

### Decision

Add an optional screenshot-driven visual refinement loop to storyboard rendering and AI HTML edits, and store debug screenshots as files (`books/{label}/.debug-images/{hash}.png`) rather than DB blobs.

### Context

HTML generated from page-sectioning often passes structural validation while still failing visually (overlap, unreadable text, bad responsive behavior). A second-pass visual check was needed that compares rendered HTML screenshots against the source page image.

The first implementation stored screenshots in a SQLite `debug_images` table. That increased DB size/churn and added unnecessary schema complexity for debug-only binary assets.

### Rationale

- **Quality**: Multi-iteration visual review catches layout issues structural checks miss.
- **Transparency**: Screenshot hashes in LLM logs can be resolved directly via the debug image endpoint.
- **Simplicity**: Flat files are sufficient for debug screenshots and align with the project principle "flat files > database when sufficient."
- **Operational safety**: Storyboard reruns clear debug screenshots at run start, avoiding unbounded growth.

### Key Design Choices

- Visual refinement is configured per render strategy under `render_strategies.*.config.visual_refinement`.
- The visual-review loop was extracted to a shared pipeline utility (`runVisualReviewLoop`) used by both storyboard rendering and AI edit flows.
- Debug screenshot storage moved from DB table to filesystem:
  - write: `Storage.putDebugImage(hash, data)` creates `.debug-images/{hash}.png`
  - clear: `Storage.clearDebugImages()` removes files in `.debug-images/`
  - resolve: `/api/books/:label/debug/llm-image/:hash` checks `.debug-images` first.
- Legacy `debug_images` schema artifacts are dropped on DB open (`DROP TABLE IF EXISTS debug_images`).

### Alternatives Considered

| Approach | Why Not |
|----------|---------|
| Structural validation only | Misses visual regressions and responsive layout problems |
| Store screenshots in SQLite BLOBs | Adds DB bloat/churn for debug binaries, harder cleanup |
| External object store for screenshots | Unnecessary infrastructure for local/self-hosted workflows |

<a id="adr-024"></a>

## 024: Catalog-Based Freshness from Saved Input Signatures

**Status**: Proposed

**Date**: 2026-09-11

**Updated**: 2026-10-22

**Spec**: [SPEC-0001](specs/SPEC-0001-per-section-staleness.md)

**Issues**: #735, #733, #736, #131, #619, #626

### Context

Book-wide clearing destroys unrelated output and history. A universal section
freshness flag also groups independent outputs and fits glossary/quiz text poorly.
The catalog already identifies text; some operations still require section or
neighboring context. Failed Core TTS preparation currently withholds speech text.

### Proposed Decision

Compare each output's saved input signature against relevant current content,
settings and context. Use the derived book-local text catalog and image inventory;
retain provenance, manual protection and review evidence separately. Sections
remain selection/context groups. Saves preserve output and make no provider calls.

Expose **Out of sync**, **Needs review**, **Warnings** and **Missing**, with plain explanations and one primary issue per output.
Manual content keeps a **Manual edit** label and survives ordinary runs, including
full-section easy-read processing. Attach keep/edit/explicit-replacement actions
to its warning. Successful replacement becomes generated content; retain history.
Unknown authorship stays protected. The October 16 Note 7 product decision accepts usable legacy output with no input/review evidence once on open through metadata-only Keep reviews under the shared writer lease, without generation or forced audio snapshots; later relevant changes warn again. Conflicting or malformed content is retained without automatic acceptance. Derive stage warning counts from affected
outputs; review resolves against the inputs/output shown and is reassessed on
relevant change. Bulk replacement identifies the edits and is off by default.

Requested generation may use available inputs with unresolved warnings. Missing
usable input prevents only affected work; never silently launch upstream provider
calls. Failed/missing/outdated generated Core TTS preparation uses selected display
text in the requested language, recording fallback inputs and reason. Preserve
manual speech text; disabled normalization is not a failure. This deliberately
changes the withholding policy, including failed LaTeX conversion.

Ordinary runs reuse an unchanged failed-attempt fallback and matching audio.
A never-attempted missing/outdated fallback is prepared on the next requested
preparation run unless checked for the same inputs and text. Retry preparation
explicitly attempts normalization; relevant input changes make it eligible when
requested. Mark checked resolves the fallback warning without inventing successful
normalization or manual authorship. This distinction follows the October 13
reviewer correction and SPEC-0001 §5/AC-14; the ADR remains proposed. Skip this run is temporary; pruning persists
until restored. Current output needs no extra badge.

Keep existing request caching and context-dependent batching. Merge new versions
without replacing unrelated/protected work. Validate captured inputs and target
protection/selection before publication; conflicting edits reject obsolete results.
Preserve previous playable output on failure, cancellation or rejection, and keep
physical assets referenced by history independently of disposable caches.

### Scope and Consequences

- V1 covers captions, easy-read, Translate's existing steps and Speech's existing
  steps. Storyboard freshness and Sectioning-to-Storyboard selection are deferred.
  Existing glossary/quiz catalog entries participate. Their input freshness notices
  and guarded Keep/Re-run interactions are included; changing their generation
  algorithms or adding glossary/quiz/TOC generation to catalog-scoped execution is excluded.
- Cosmetic changes do not invalidate content. Stable identity and explicit context
  are required; transport batching alone does not authorize replacing unchanged IDs.
  Cache identity differs from freshness, so no fixed cost saving is promised.
- Count expected work, including failures and omissions. Missing means no usable
  output; disabled/pruned/not-applicable work is not unfinished.
- A finished run does not prove freshness. Declared TTS fallback may be current
  with a quality warning; unresolved upstream freshness cannot be certified current.
  Resolve inherited warnings at their source and reuse unchanged downstream inputs.
- Fallback may pronounce raw notation poorly. Warnings allow later checking or
  correction; accepting content cannot invent authorship or missing files.
- Preview/export permit usable stale/review-needed content under existing gates,
  disclose included/omitted/fallback output, and add no warning-approval popup.
  Export does not resolve warnings or freshness.
- Legacy ownership may use the narrow mutually unique leaf-ID fallback specified
  in SPEC-0001's linked legacy ownership decision C2. This is an accepted compatibility
  assumption, not historical proof; whole-tree moves can mislead it. Read-time
  recovery does not write or certify freshness. Historical reconstruction and a
  repair screen are deferred; fixed-layout compatibility is retained.
- Hash representation and physical publication mechanisms remain implementation
  choices. This ADR is proposed; no runtime behavior is delivered by these docs.

#735 is partially addressed. #131's inline generation is deferred in favor of a
separate action after saving. #619 and #626 remain background/deferred.

### #1205 Storyboard extension — concrete technical proposal

The [SPEC-0001 amendment](specs/SPEC-0001-per-section-staleness.md#1205-storyboard-amendment)
adds Storyboard B1/B3/B4/B5 after independent #1204 preservation. Product source,
review status and later-work boundaries are linked there. Current output skips
before render/answer/review; explicit supported section Re-render/Regenerate is
fresh. Automatic merge/unprune and whole-page callers remain ordinary. Typed
protection, consent and fixed-tree pairing remain #1204-owned; no new control/copy
or classifier is introduced.

<a id="storyboard-accepted-cache"></a>
#### Proposed accepted-cache storage and transaction

Fresh Storyboard results and updates to already governed keys use a **private
per-page candidate session plus a versioned, book-local exact-key accepted overlay**.
Ordinary ungoverned keys retain immediate raw caching through the same injected
port. This preserves partial-call reuse and limits versioned response duplication
to keys introduced or superseded by accepted fresh actions. Alexey reviews this
narrowed design in #1309;
prototype code is not approval. The schema is in `@adt/types`, orchestration and
publication in `@adt/pipeline`/API, persistence through existing `@adt/storage`.
`@adt/llm` receives an injected `AcceptedCacheReader` and cache-access port; it
must not import storage, open the database or bypass publication. No new service
or dependency is required. All supported Storyboard entry points (stage, targeted
rerender, batch and CLI) consume the same session/acceptance contract.

| Book-local record | Identity and value |
|---|---|
| `storyboard-generation-evidence` | Versioned node keyed by `JSON.stringify([pageId, selectedWebRenderingVersion])`; [A3](specs/SPEC-0001-per-section-staleness.md#storyboard-recipe-storage) defines page/owner digests and compatibility. |
| `accepted-llm-cache` | Versioned node keyed by the exact 64-character SHA-256 request key; `{version:1, operationId, state:'accepted', value}` or `{version:1, operationId, state:'superseded'}`. Operation ID is a UUID; value is the inspectable provider result already represented in call history. |
| Private operation candidates | In-memory exact-key results/markers and expected prior-record digests for fresh requests or changes to already governed keys, shared across the page's render/retry/answer/review chain. They have no reusable visibility before acceptance. Ungoverned ordinary values are not staged. |

Lookup order and `.cache` meaning:

1. Ordinary current output/fresh-owner reuse happens **before** cache lookup.
2. If work is necessary, ordinary lookup checks the accepted exact key first.
   A valid accepted value wins over raw files. A superseded, malformed or explicit
   SQL-null overlay is a miss that suppresses raw fallback. A governed current-format
   key miss blocks all legacy fallback for that request, including unprobed legacy
   variants with different ignored caller options but the same effective key.
3. Only absence of an overlay permits existing exact/legacy raw `.cache` lookup.
   Normal validation still applies. New ordinary values and legacy promotions are
   written immediately under their exact key; invalid values are removed immediately.
   These writes are not staged or copied into versioned cache history. Raw files
   are request results, never proof of published output or permission to publish it.
4. Fresh sessions return misses for both current and legacy keys, including render,
   answers, visual review and retries, even with empty/repeated instructions.
   Consulted old keys are tracked for supersession; private results are never made
   reusable by an early successful provider call. Deterministic paths stay free.
5. Existing retry keys already include feedback; failed validation invalidates
   its attempt. A successful retry stays only under that retry key. The original
   key never receives the retry response. Each fresh read stages a superseded
   marker for that exact current/legacy key; a later exact success replaces only
   its same-key candidate. Validation failure explicitly stages markers for its
   current key and permitted legacy aliases. Invalid review revisions invalidate
   their own exact result. No marker or value reaches durable storage unless the
   complete operation is accepted. Ordinary invalidation/writes stage only for
   already governed keys; ungoverned retry keys retain immediate raw caching.
   Cost: an ordinary miss on an already governed key stages for atomic replacement,
   so that paid call repeats after page failure/cancel. This applies only to keys
   a fresh action wrote or superseded.
   A fresh record appearing during an ordinary transport is observed before write;
   the first observed expected signature remains the compare-and-swap baseline.
   Existing exact hits need no duplicate value write.

Acceptance order is one guarded SQLite transaction: revalidate frozen producer
and consumed-input guards; append the new output/tree/classification only when
required; obtain the actual selected output version; append deduplicated recipe
proof and accepted/superseded exact-key records. Compare expected prior digests
for output evidence and each affected cache key. An incompatible concurrent write
rejects the complete transaction; an identical already-accepted value is idempotent.
Acceptance persists the full JSON values of staged fresh results and changes to
already governed keys, not merely supersession metadata. It excludes ungoverned
ordinary file-cache writes, which occurred at individual-call completion. Locally,
only accepted fresh actions introduce new overlay keys; copy/part assembly transfers
existing governed records without creating records for ungoverned keys. Versioned
growth is bounded to those keys. Existing exact hits and unchanged records are deduplicated. Independent
call logs remain inspectable; this does not promise a limit on log/history size.
The same-layout boundary is a page; a layout switch retains #1204/SPEC-0003's
complete-window transaction. An output acceptance callback runs **inside** it.

There is no post-commit file-promotion step. The accepted overlay itself is the
canonical write-through for governed keys: once accepted, later supported lookups
cannot prefer older raw files. Failure, abort, stale consent/input or conflict
before commit publishes neither staged candidates nor new output/evidence. The
prior accepted output/overlay remain; successful ungoverned ordinary calls
intentionally remain reusable from raw files even after later page failure/cancel.
Cancellation after a valid raw response or cache hit preserves that completed work;
existing validation/invalidation rules still remove invalid responses. Crash before
commit rolls back staged acceptance; crash after commit reopens the accepted
output/recipe/overlay together. Test both sides
with real persisted SQLite/reopen and appropriate interruption injection. Invalid
review responses are discarded/superseded, not accepted because another revision
was valid. Logs retain real attempts, keys, validation, cancellation, spent cost
and acceptance/conflict disposition without logging credentials. Distinguish raw
hit/write/invalidation, prior accepted-overlay hit and staged work. Current page
failure cannot relabel a previously accepted hit as unconfirmed. Retry-backoff
cancellation uses the existing skipped event (no provider call, zero usage),
excluded from call/error/latency totals; scheduling/retry defaults are unchanged.

#### Copy, import, cleanup and compatibility

Default `.cache` already lives inside the book. Intact copy/archive/restore and
SQLite checkpoint retain overlay/evidence along with output; history restore reads
only the selected output version's recipe. Part assembly carries cache overlay
records in its import transaction before copying raw request files: equal accepted
values may remain; differing/malformed values or an existing superseded marker
conservatively retain/write supersession. Imported recipes are not accepted as
local output authority, and #1204's import protection is unchanged. A cache record
never proves authorship, owner identity or freshness by itself. Copy/part assembly
transfers existing governed records; it does not introduce overlay records for
otherwise ungoverned keys.

Supported destructive extraction cleanup keeps overlay masks with retained request
cache and uses existing checkpoint-before-retirement history before clearing live
output/recipe rows. Narrow Extract reset keeps its existing owned-node boundary.
Ordinary output invalidation leaves old-version recipe history, never proving
current output through an invalidated selection. Page retirement tombstones its
recipe-key current selections without
erasing evidence versions; recreated page IDs cannot reuse old-life proof.
Deleting `.cache` releases ungoverned ordinary response copies, forcing those
requests to run again when current output cannot be reused. Published output,
recipes, fresh-governed overlay history and independent call logs remain; this
does not promise an all-cache purge. Explicit overlay invalidation retains a null or
superseded marker while corresponding legacy files can exist. A complete purge
must remove both files and overlay under the writer boundary; deleting only masks
while keeping old files is not a supported cleanup operation. Cache growth/retention
policy beyond these existing cleanup paths is not added here.

Existing overlay records, including malformed/tombstoned or unreleased prototype
records, remain authoritative. Their v1 shape cannot prove operation origin, so
do not heuristically delete or reclassify them. New ordinary sessions never expand
the overlay to ungoverned keys. This compatibility rule preserves existing masks;
it does not adopt all-ordinary versioned caching for new work.

**No-cache boundary:** inspected Studio/API Storyboard routes and the pipeline CLI
expose no general `--no-cache`/request-cache-disable option. This amendment adds
none. Omitting the pipeline's programmatic `cacheDir` uses the existing book-local
default; an injected Storyboard cache port still governs lookup. At the low-level
LLM client only, providing neither `cacheDir` nor `cacheAccess` disables request
caching; that is not a supported Storyboard fresh-action substitute. Deleting
`.cache` removes raw files only: ordinary work may still hit the accepted overlay,
and current output still skips before lookup. Existing explicit section Re-render
is the supported bypass and retains success-only acceptance. No UI toggle or
blanket no-cache run is implied.

Older/generic clients that read raw `.cache` directly do not understand the accepted
overlay. No downgrade editing/lookup guarantee is claimed; supported Storyboard
callers must all use the port. Neither stale raw files nor an imported cache record
may silently overwrite an accepted current output. Required changed/missing work
can still incur calls, and deliberate fresh trials intentionally do. This is
accepted-output reuse, not a promise of zero cost for every replay.

#### Storyboard alternatives and rationale

- Reusing `OutputMetadata.input` would put catalog-shaped proof on page payloads
  and require content versions for evidence-only updates. The chosen side node
  binds selected rendering versions and partial fresh owners independently, while
  keeping existing catalog/source-warning contracts unchanged. A parallel full
  source document copy is unnecessary; persist digests and retain inspectable inputs.
- For fresh or governed keys, in-place raw-file overwrite exposes a response before
  output acceptance and can destroy the prior accepted entry on failure. Ordinary
  ungoverned calls deliberately retain immediate caching so completed calls survive
  later failure/cancel without duplicating every response into versioned storage.
  Staged files plus post-commit promotion
  leave a database/file crash gap requiring a durable journal and replay. Generation
  pointers can solve that gap but add file-generation lifecycle/cleanup machinery.
  The chosen SQLite overlay shares the existing output transaction, makes recovery
  atomic and keeps raw fallback explicit. Its tradeoff is duplicated response data
  for fresh-governed keys in book history/archives and no guarantee for older
  direct-file readers.

The proposal settles storage semantics in this amendment rather than leaving a
mechanism menu to implementation. If it cannot obtain technical agreement here,
slice 2b waits for a reviewed follow-up amendment. Storage location alone adds no
new product approval question. Broad B2/B6/B7 and B8 concurrency/sampling/stopping
remain deferred as recorded in SPEC-0001; B8's exact retry-key rule is existing
behavior pinned by regression.

### #1205 B6 generator extension — proposed

The in-review [SPEC-0001 B6 amendment](specs/SPEC-0001-per-section-staleness.md#1205-b6-amendment)
narrows one statement above for Quizzes, Glossary and TOC only: the deferral of B6 in the
Storyboard extension. The V1 exclusion still holds: generators stay outside catalog-scoped
execution, their generation algorithms and C1 input review (including each
generator's baseline rule) are unchanged, and no request-cache or accepted-cache change is
made. Before generation, an ordinary run compares each AI unit (a quiz page group, the
glossary document, the TOC document) with accepted generation evidence written only by a
successful generation publication, and reuses matching units without a call or content
version. Evidence is versioned book-local metadata bound to unit identity and accepted
content, never proof of authorship; missing evidence means ordinary work. Reused quizzes, and
AI quizzes that are no group's evidenced quiz, keep their identities, which is the identity-policy change recorded in SPEC-0002's #1205 B6
reconciliation and `docs/QUIZ_IDENTITY.md`. Explicit replacement and its caching are unchanged.
Storage shape remains an implementation choice under technical review. This ADR stays proposed;
no runtime behavior is delivered by these docs.

### Alternatives Considered

- Whole-stage execution: fallback only with disclosed scope and the same protection,
  warning, text-fallback and physical-artifact guarantees; no claim of precise scope.
- Universal section snapshots: too coarse for independent outputs and non-section IDs.
- Raw entity versions: incorrectly treat cosmetic saves as content changes.
- General dependency engine: unnecessary for fixed input rules on existing steps.
- Blocking unresolved inputs or requiring fallback approval: interrupts usable work;
  V1 continues with explicit warnings and preserves user control over replacement.

---

<a id="025-sectioning-mode-changes-preserve-content-and-gate-rendering"></a>

## 025: Sectioning generation preferences, scoped reset and per-page publication

**Status**: Decided
**Date**: 2026-09-22
**Spec**: [SPEC-0003](specs/SPEC-0003-sectioning-modes.md)
**Issues**: #708

### Context

By Page generation was fixed by #692. The previous B1 proposal imposed persisted
cardinality/lifecycle gates, blocking manual editing and older books; it also
withheld ordinary Storyboard pages until a whole run completed. The September 30
and October 12 product reviews supersede those policies. The owner authorized
amendment and implementation, not specification approval.

### Decision

By Page constrains generation/cache validation only. Preferences are informational;
ordinary Sectioning fills missing pages. Explicit exact-version replacement also
confirms a scoped, version-preserving active Storyboard reset before generation.
That scope includes editable step-by-step activities: their exact version appears
in consent, reset deactivates it with history retained, and an editor saves against
its draft-captured version. Shared source tracking marks retained generator output
for review when reset changes its actual input.
The reset is a database transaction; failed generation retains prior authored
Sectioning and history while reset Storyboard remains missing. Ordinary rendering
publishes each page's HTML/tree transaction immediately. Only a real layout switch
requires whole-window all-success publication. Shared ownership/coverage, not
mode bookkeeping, governs output usability and completeness.

### Consequences

Reuse SPEC-0001/0002 admission, versioning, ownership and freshness. Retain shared
cross-process protection instead of adding/replacing it with a second lock; retain
necessary journal/crash recovery and fail closed on ambiguous SQLite ownership.
The November 2 owner-authorized correction extends that same lease to every SQLite
connection and statement lifetime after a live-reader/startup recovery race was
reproduced. Same-process database borrowing grants no writer authority; registered
database paths plus proven owner death bound mutex recovery. Uncoordinated older
processes are outside this concurrency guarantee. The amended SPEC-0003 contract was approved on November 18, 2026.
The November 11 correction makes reservation and capability publication atomic.
Verified dead reservations use an exclusive successor chain and root revalidation;
completion retires the root atomically before cleanup. Anonymous legacy evidence
remains fail-closed. This closes process-death windows within the same shared gate.
Sectioning ordinary-AI replacement and fixed-pair active retention from SPEC-0002
are refined only as documented in the amended spec. Full CLI resume belongs to
SPEC-0010; B2 remains deferred. Reconcile onto merged SPEC-0001/0002 on develop,
retaining the ratified mutually unique leaf/fixed-layout compatibility projection,
pre-edit owner snapshots, current writer recovery and validated configuration
receipts. Unknown rendered-owner omission stays qualified. SPEC-0002 approval
does not approve this ADR or SPEC-0003.

See [the amended contract](specs/SPEC-0003-sectioning-modes.md) and its
[original acceptance-criteria mapping](specs/SPEC-0003-sectioning-modes.md#original-acceptance-criteria-mapping).
The owner authorized verified exact-byte restoration with an immutable damage
audit as a narrow physical-recovery exception; arbitrary historical editing is
still forbidden. Recovery is not generation approval. Missing integrity objects are not
recreated as proof of uninterrupted history; a durable schema-14 marker records
detectable continuity loss. Part merge validates source proof before mutation
and carries retired identities as non-current reservations with source provenance.
Exact witness payloads are compressed with the existing Node runtime; scoped SQL
and incremental snapshot hashing bound inspection overhead. On 2026-11-04 the
owner delegated the sequential older-build compatibility decision. The selected
amendment captures readable, previously untracked identity rows once on first
open, atomically with tracking installation and a durable completion marker.
It changes no content, current selection, assets or freshness. Malformed rows
remain unverified; existing proof and tracked changed incarnations are never
automatically blessed. Later older-writer records still need explicit checkpoints,
and repair/regeneration remain explicit. Captured identity reservations survive
sequential old delete/clear without a SQL refusal after file deletion. This does
not undo intentional asset removal or recover records created and removed wholly
by an older runtime; existing noncooperating-concurrency limits remain unchanged.
The specification defines byte witnesses, tuple continuity, transactional audit,
stale editor protection and the explicitly authorized exception; schema-14
readers remain compatible. Verification does not grant human or release acceptance.
The amended decision is approved; human PR acceptance remains separate.

The November 15 packaging amendment tolerates missing content resources,
unreadable content styles and characters the output format cannot represent when
the resulting bundle can still open. Build, cache reuse and download apply the
same policy. Missing resources produce named warnings that survive cache hits;
unreadable EPUB page content is warned about and retained. Required runtime files,
path confinement, package origin and ownership proof remain mandatory. Under D2,
loss of persistent book identity refuses formatted export while retaining live
Preview, project backup and existing artifacts; no new fresh-export workflow is
implied.

On November 17 the owner authorized explicit **Recover a copy** for stranded
books with unverifiable/legacy lock evidence. It refuses known-live owners,
copies to a distinct label, checks source stability and the copied SQLite
database, quarantines lock evidence in the copy and records an audit. An
incomplete copy remains hidden and unusable. The original book and locks are
untouched; no timeout unlock or claim of safe noncooperating concurrency is added.
The owner subsequently accepted strict refusal for a same-host live PID without
verifiable process-incarnation evidence, including possible PID reuse after a
reboot and current macOS/Windows leases. Timestamps are not sufficient authority
to recover a copy. This is an explicit narrow limitation, not an unresolved
implementation decision or a guarantee that all reboot leftovers are recoverable.
Valid explicit configuration repairs preserve invalid prior YAML byte-for-byte
inside the book and conservatively revoke readiness. They do not regenerate or
reset content. Reset itself is a SQLite transaction with lifecycle-file
invalidation: failed SQL can leave readiness stale, but cannot mark old content
current or remove history. [@gbergengruen approved these amendments on November 18](https://github.com/unicef/adt-studio/pull/884#pullrequestreview-5957765294); PR acceptance remains open.

Cold Library summaries defer Storyboard proof construction and explicitly report
unverified output. This adopts review option (b), avoids a new persistent cache,
and retains full validation on book access and guarded Preview/export routes.
Recovered copies retain project/history identity as continuations; project ZIPs
retain audit and quarantined lock evidence, including recorded host/PID fields.

The November 23 Extract re-run amendment (#1214, approved in #1215 on
2026-11-26) adds one deletion exception to entity versioning. Retry and
Replace of an extraction delete Extract's own nodes, their history and
Extract's image files, and that
history cannot be restored. It applies only to an Extract-only book: one that
holds no Sectioning or later output, current or historical, no downstream attempt
record, media, part ledger or imported source. The request must name the
extraction and carry a content token, so an edit or upload made after the
confirmation was shown refuses it. Studio confirms Replace with a dialog that
names what is discarded and that it cannot be restored. A part keeps the
pipeline identity its coordinator merges against, or Retry is refused before
anything is discarded. The alternative before the amendment, a new book from the
same PDF, kept none of that history either. Resume deletes nothing. Every book
with downstream work keeps the refusal above; re-extraction under downstream
work remains with SPEC-0010.

### Alternatives Considered

| Approach | Why not |
|---|---|
| Persisted By Page cardinality/lifecycle gates | Invalidates intentional editing and blocks usable older books. |
| Retain incompatible HTML actively after confirmed Sectioning regeneration | Reassigns historical ownership/indexes and makes incomplete work appear current. |
| Whole-book publication for every Storyboard run | Withholds successful pages and discards work after unrelated failure. |
| Replace shared writer gate with in-process-only serialization | Does not coordinate supported prerequisite writers. |

---

## 027: Prompt overrides use writable roots and versioned selections

**Status**: accepted
**Date**: 2026-09-22
**Spec**: [SPEC-0011](specs/SPEC-0011-prompt-persistence.md)
**Issues**: #629

### Context

Prompt versions currently share locations with bundled resources, and callers can disagree about the effective model variant. Save, reset and restore need consistent concurrency and history semantics across supported packaging modes.

### Decision

Keep bundled prompts read-only. Save immutable prompt versions in book-local or writable global override roots, and publish conflict-checked versioned selections for Save, Reset and Restore. An active book-family edit wins across models; otherwise resolve exact-model global/bundled candidates then generic fallback. Book Use default inherits applicable globals, global Use default returns shipped text, and both retain history. Use the same resolver in editor/API/agent/CLI paths.

### Consequences

Clients must supply selection revisions and preserve drafts on conflict. Migration and writer contention must not prevent startup, valid committed reads or stage/CLI runs from coherent committed inputs. Global recovery is exposed in Settings → Prompts. Recover proven-dead ownership without time-based lock theft and provide preservation-first recovery for ambiguous ownership. Reset retains history; failed pointer publication cannot activate orphan versions. Migration and deployment roots must be explicit, while template lookup remains tied to bundled resources. No prompt database or new permission system is introduced.

Accepted with [technical approval](https://github.com/unicef/adt-studio/pull/887#pullrequestreview-6445677276) and [product approval](https://github.com/unicef/adt-studio/pull/887#pullrequestreview-6449051737) at `6b78db760`. The recording revision received [technical reapproval](https://github.com/unicef/adt-studio/pull/887#pullrequestreview-6465484149) at `f6ac8f60b` and merged in #887. No implementation acceptance is implied. The spec owns 19 criteria and the recorded clarifications. Packaged Windows steps 1–5/6a gate D merge (Sandbox/VM acceptable); before release require real-PC/in-app-update evidence and combined D+S step 6b. Installer-only rescue needs its own upgrade evidence. Concrete layout remains provisional; checkers land with implementation.

### Alternatives Considered

| Approach | Why Not |
|---|---|
| Only add UI labels to existing bundled-directory writes | Does not solve read-only installations, conflicts or destructive reset. |
| Move prompt persistence to a new database service | Adds a migration and another source of truth without a need. |

---

## 028: Per-element authored fields with no catalog home live in their own versioned node

**Status**: proposed
**Date**: 2026-09-23
**Spec**: [SPEC-0014](specs/SPEC-0014-per-element-audio.md)
**Issues**: #890

### Context

SPEC-0014 needs content the *user* authors per element — a spoken script. The obvious home is the
text catalog, because that is the node every downstream speech step already reads. The catalog,
however, is **derived from the rendered HTML**: `buildTextCatalog` rebuilds it on every run, so any
entry that did not come from the HTML is dropped. Measured on a seeded book, an injected entry was
present after `prepareCoreTtsCatalog` and `generateSpeechFile`, then **deleted** by the next
`buildTextCatalog`. Full measurements:
[`docs/experiments/890-element-audio-survival.md`](experiments/890-element-audio-survival.md).

That reason — the catalog is *derived*, not authoritative — holds on **every** branch. SPEC-0001
(#879, merged 2026-10-22) changed *how* invalidation works (`clearNodesByType` no longer deletes
non-catalog rows and skips `CATALOG_OUTPUT_NODES`), but it kept the catalog derived. It also
introduced `OutputMetadata { source: "ai" | "manual" }` for **generated outputs** (`text-catalog`,
`core-tts-catalog`, `tts`, `word-timestamps`), which is a different thing from an authored *input*
that has no generated home.

### Decision

**A per-element field the user authors, which has no home in the derived catalog, lives in its own
versioned `node_data` artifact and is kept out of every clear/delete list.** The artifact is the
authoritative store for that input; it is not a generated output, so it does not carry the
`source: "ai" | "manual"` provenance that describes generated outputs.

### Consequences

- **Easier.** Authored work is not lost to catalog rebuilds; rollback comes free from `putNodeData`
  versioning (Core Principle 2), and no schema migration is needed because `node_data.node` is free
  `TEXT`.
- **Harder.** Authored content is decoupled from the tree it describes, so it needs an explicit
  lifecycle: orphans are kept by default (SPEC-0014), and the artifact must be registered wherever
  node names are enumerated (`RestorableNode`, `VersionedStep`, `PipelineNodeName`,
  `NODE_CACHE_RESOURCES`).
- **Invariant created.** Every new authored artifact must be *deliberately* kept out of the clear
  lists and the destructive storage primitives. SPEC-0014 adds the registry row in
  `docs/INVARIANTS.md` together with its checker.
- **Constrains future design.** "Put it in the catalog and let the pipeline carry it" is not an
  available shortcut for user input the catalog does not derive.

### Alternatives Considered

| Approach | Why Not |
|----------|---------|
| Store the script in `text-catalog` / `text-catalog-translation` | Measured: deleted by the next `buildTextCatalog`, which rebuilds from the rendered HTML |
| Add a field to `ContentNodeData` in the sectioning tree | `page-sectioning` is itself rebuilt/cleared, and text ids renumber by position (SPEC-0014 Non-goals) |
| Rely on `source: "manual"` provenance inside a catalog output | That marks a *generated* output as manually edited; the catalog still does not derive a script that is not in the HTML |

---

## 030: Preserve Selected TTS Output on Failure

**Status**: accepted
**Date**: 2026-10-12
**Spec**: [SPEC-0018](specs/SPEC-0018-gemini-tts-resilience.md)
**Issues**: #846

### Context

A TTS provider can fail deterministically or return unusable audio.  Substituting a
different configured provider, model, or voice makes a failed request look successful but
changes the narrator the user selected and obscures the cause.  Empty audio can likewise
overwrite a usable recording unless failure handling is explicit.

### Decision

On TTS synthesis failure, ADT preserves the selected provider, model, and voice and
reports the failure; it does not silently substitute another provider, model, or voice.
Previously valid audio remains unchanged unless the user explicitly starts a successful
replacement generation.

### Consequences

Users may need to adjust settings or retry after a provider failure, but their selected
output and provenance remain trustworthy.  Future TTS implementations must make any
intentional provider/model/voice change explicit and user-visible.

### Alternatives Considered

| Approach | Why Not |
|---|---|
| Cross-provider or model fallback | Produces different narration without user consent and hides actionable provider behavior. |
| Overwrite failed output with a placeholder | Risks replacing usable audio and falsely signals successful generation. |

---

## Decision Log Summary

| # | Decision | Chosen | Over |
|---|----------|--------|------|
| 001 | Binding strategy | Pure JS/TS + WASM | Native C/C++ bindings |
| 002 | Package manager | pnpm | npm, yarn |
| 003 | HTTP server | Hono | Express, Fastify |
| 004 | Frontend build | React + Vite (SPA) | Next.js, CRA |
| 005 | Frontend ecosystem | TanStack (Router, Query, Table, Form) | React Router, SWR, react-hook-form |
| 006 | Desktop runtime | Electron (electron-vite + electron-builder) | Tauri v2 sidecar |
| 007 | Styling | Tailwind CSS | CSS Modules, styled-components |
| 008 | Validation | Zod | io-ts, Yup, Joi |
| 009 | Database | node-sqlite3-wasm | better-sqlite3, sql.js |
| 010 | Testing | Vitest | Jest |
| 011 | Class utility | clsx | classnames |
| 012 | UI components | shadcn/ui | MUI, Headless UI, raw Tailwind |
| 013 | Progress streaming | Always-on SSE with cache-patching | Polling, WebSocket, SSE with local state machine |
| 014 | Debug panel | Bottom drawer + REST + SSE | External viewer, console logs |
| 015 | Navigation | Breadcrumb per page | Global header, sidebar |
| 016 | Home layout | 30/70 split (guide + books) | Full-width grid, centered content |
| 017 | Pipeline model | Two-level DAG (Stage / Step) | Flat step list, config file, per-consumer definitions |
| 018 | Concurrent stage runs | Per-book queue with promise chain serialization | 409 rejection, client-only queue, external job queue |
| 019 | Stage sidebar | Single expandable rail with CSS hover | Two separate components, JS-driven hover |
| 020 | Stage colors | Single source in stage-config.ts | Scattered hex/class maps across files |
| 021 | Top bar button | Context-aware per stage | Per-stage inline buttons in sidebar |
| 022 | Stage/step status | Unified `useBookRun()` with SSE cache-patching | Dual-source (local SSE state + query cache) |
| 023 | Visual QA + debug screenshots | Screenshot-based refinement + file-backed debug images | Structural-only validation, DB BLOB storage |
| 024 (proposed; #1205 Storyboard draft) | Freshness and regeneration | Catalog input signatures; supplied Storyboard reuse/fresh decisions under concrete amendment review | Whole-stage clearing, universal stale flags, retry answers aliased under another request |
| 025 (proposed) | Sectioning generation preferences and publication | Scoped versioned reset; ordinary per-page publication; shared ownership and coverage | Persisted mode gates, automatic replacement, all-run buffering |
| 027 (accepted) | Prompt persistence | Writable book/global roots, immutable selections and revision-checked mutations; recoverable writer ownership | Bundled-directory writes, destructive Reset, database replacement |
| 028 | Per-element authored fields with no catalog home | Dedicated versioned artifact, never a catalog output | Store in the derived text catalog |
| 030 | TTS failure output | Preserve selected provider/model/voice; report failure | Silent fallback or placeholder replacement |

---

## ADR template

Copy the block below to the end of the ADR list (before the Decision Log Summary) when a
spec changes a standing decision. One page at most.

This file has **two** hand-maintained indexes, and a new ADR must appear in both:

1. The **Table of Contents** at the top.
2. The **Decision Log Summary** table at the bottom.

The heading continues the existing numbering in this file's own style — `## NNN: Title`,
matching the existing numbered entries above. Retrospective ADRs use the same shape, dated when the
decision was actually taken, with a note that it is recorded after the fact.

See [SPEC_DRIVEN_DEVELOPMENT.md §6](SPEC_DRIVEN_DEVELOPMENT.md#6-adrs) for when an ADR is
needed at all.

```markdown
## NNN: <Decision, As A Statement>

**Status**: proposed | accepted | superseded by NNN
**Date**: YYYY-MM-DD
**Spec**: [SPEC-NNNN](specs/SPEC-NNNN-short-slug.md)
**Issues**: #...

### Context

What forced the decision. Evidence, constraints, the dispute if there was one.

### Decision

One or two sentences. What we will do.

### Consequences

What becomes easier, what becomes harder, what invariant this creates or changes.

### Alternatives Considered

| Approach | Why Not |
|----------|---------|
| ... | ... |
```
