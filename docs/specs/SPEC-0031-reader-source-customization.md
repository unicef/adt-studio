---
id: SPEC-0031
title: Reader customization as versioned source overrides — visual designer and preview
status: in-review # draft | in-review | approved | in-progress | implemented | verified | superseded
owner: "@zignaggo"
approvers: []
issues: ["#1292"]
prs: ["#1288"]
adr: ""
created: 2026-11-25
updated: 2026-12-27
---

> Number: SPEC-0031. First filed as SPEC-0027 on 2026-11-25; renumbered on
> 2026-12-11 because #1253 (Studio accessibility) already holds SPEC-0027.

## Branches this spec builds on

| Branch | Base | Content | Status |
|---|---|---|---|
| `feature/reader-source-customization` | `origin/develop` @ `463ee2341` | Implementation of phases 3 and 5; the spec itself is proposed in its own PR | PR #1288 |
| `feature/book-chat` | `origin/develop` @ `463ee2341` | Book assistant chat on the ADT agent loop | **Separate.** Not part of this spec since D12 |
| `feature/ai-chat` | old base `ff2e940` | First chat prototype, mixed with an unrelated UI redesign | **Set aside** |
| `feature/custom-reader-ui` | `develop` (older) | Form-based Reader step that saved to `config.yaml` | **Set aside.** Its idea returns as the visual designer, stored as a versioned reader source file (D12) |

## Problem (with evidence)

Authors need to change how the reader (the `apps/adt-runtime` chrome) looks for each
book.

- **Develop has no customization at all.** The packaged bundle is always the
  prebuilt `assets/adt/base.bundle.*` (`packages/pipeline/src/packaging/web.ts`,
  `buildJsBundle`).
- **The form approach was tried and set aside.** It was a fixed list of settings on
  `feature/custom-reader-ui` (commits `c0465ea4e` and `8dbd9f19b`).
  - The first commit alone was **92 files, +5,118 lines** for one fixed set of
    settings (colour tokens, radius, font, dock and panel layout).
  - An author still couldn't change a component's markup, spacing, icon or
    arrangement.
  - Each new setting costs a schema change, runtime support, a Studio control and
    strings in 6 locales.
  - It saved to `config.yaml`, which is overwritten on save
    (`apps/api/src/services/book-service.ts`, `updateBookConfig`). It had no
    history, which breaks principle 2.
- **No shared default.** There is no default the author can edit once for every
  book.

Most of what code-level customization needs already exists:

- `esbuild`, shipped beside the API in Electron and Docker.
- The per-book Tailwind build (`packages/pipeline/src/tailwind.ts`).
- The live preview route that serves `base.bundle.*` dynamically
  (`apps/api/src/routes/adt-preview.ts`).
- Versioned entities with restore (`node_data` and `node_current`, the `/versions`
  restore route, `VersionPicker`).
- Device frames (`storyboard/components/style-editor/device-frames`).

## Goals

- G1. A **visual designer** in the Reader step: a live preview where the author
  changes the theme, colours, fonts, sizes, layout and reader tools. Every save is a
  version the author can roll back.
- G2. A **global default** that applies to every book without a customized version
  of a file. Each book can override any file. Not reachable by a user until
  phase 8: until then nothing outside code writes the global layer.
- G3. The effective files are **compiled into the book**: the packaged bundle runs
  the customized reader.
- G4. Customized code can import **only the libraries already installed** in
  `apps/adt-runtime`.

**What ships after #1288.** The designer must work in the desktop app and in Docker
(AC-40). The installers and the Docker image carry the reader source only from
phase 9, so after #1288 only a development checkout can design the reader. Until
phase 9 lands, an installed build hides the Reader entry for a book that follows
the global layer; for a book customized elsewhere the entry is shown and opens the
unavailable screen (AC-41). This is user-facing scope and needs product sign-off.

## Non-goals

Binding for every implementation PR of this spec.

- **No new dependencies.** Overrides can't add npm packages.
- **No file editor in Studio (D12).** No explorer, Monaco editor, compare or
  history UI over the reader source, per book or global.
- **No chat reader tools and no inspect mode (D12).** They need a later amendment.
- **No sandbox.** Author code runs in the shipped reader with the same trust as the
  book's own HTML. The import allowlist limits what the build resolves. It isn't a
  security boundary.
- **No editing of book content** through this feature. Page HTML, sections and
  activities keep their own tools. The WebPub `activities.bundle.local.js` is out of
  scope.
- **No browser-side TypeScript type checking.** Errors come from esbuild.
- **No branching or merging model** beyond per-file versions.
- **No customization in `ADT_RESOURCES_ZIP` (pkg sidecar) mode.** It has no esbuild
  and reports the feature as unavailable.
- **No concurrent multi-user editing.** Stale writes are rejected; changes aren't
  merged automatically.
- **No `reader_ui` in `config.yaml`.** The design lives in `src/reader-ui.json`,
  a reader source file (D12).

## Proposed design

### Options considered

| Option | Idea | Rough cost | Verdict |
|---|---|---|---|
| A. Form of settings | `reader_ui` settings in `config.yaml`, extended over time | ~40–90 files per batch of settings | Tried on `feature/custom-reader-ui` and set aside: no history, no shared default |
| B. Theme slots | Extract presentational components behind a slot API; themes override slots | One-time refactor of ~60 components plus a stable slot API, then the compiler | Every new slot is API work |
| **C. Source overlay** | The book stores only the runtime files it changed; the build resolves book, then global, then base | Compiler + plugin (~1 module), 2 entities, 5 API routes, the Reader step | **Chosen.** Versioned, shared default, compiled into the book. The visual designer writes one file of it (D12) |

### Decisions

Decisions D1, D2, D5 and D10 were set by @zignaggo on 2026-11-25; D12 on
2026-12-03.

- **D1 — Layered overlay, chosen per book.**
  - A book that **follows the global layer** (every book until its first
    customization) uses the global version of a file if there is one, else the
    base source.
  - A **customized book** uses its own version of a file if it has one, else the
    base source. It ignores the global layer entirely.
  - The base is the shipped runtime source and is read-only.
- **D2 — Everything under `src/` is addressable.** The API reads and writes any
  file under the runtime's `src/`. Nothing outside `src/` is reachable: no
  `package.json`, build config or `node_modules`. Studio writes only
  `src/reader-ui.json` (D12).
- **D3 — Per-book storage is a new `node_data` entity, `reader-source`.**
  - `item_id` is the `src/`-relative path.
  - `data` is `{ content, baseHash, deleted? }`.
  - A tombstone (`deleted: true`) hides a file without deleting rows.
  - Saves are guarded by `baseVersion`.
  - Being in the book `.db`, overrides travel with export and import (principle 1).
- **D4 — The global layer is file-based and versioned.**
  - **Location:** `<BOOKS_DIR>/.reader-source/files/<src path>/NNNNNN.json`. Each
    file holds `{ content, baseHash, deleted? }`. Versions are created with an
    exclusive write and never rewritten.
  - **Latest version:** the highest number.
  - **Writer:** `writeGlobalVersion`, guarded by `baseVersion`. No route calls it
    between D12 and phase 8, which brings back one global write route (AC-39).
- **D5 — Any customization detaches a book from the global layer.**
  - A global change reaches every book that follows the global layer, at its next
    build or preview.
  - **Detach.** The first save in a book that follows the global layer copies every
    current global override into the book as `reader-source` versions, then applies
    the edit. The book keeps exactly what it showed before and becomes
    self-contained (principle 1). Later global changes no longer reach it.
  - **Mode entity.** Whether a book follows the global layer is a versioned
    `reader-source-mode` entity (`item_id` `book`, `{ followsGlobal }`). No row
    means it follows the global layer.
  - **Follow global again.** This writes `{ followsGlobal: true }`. The book's
    `reader-source` rows are kept and ignored. A later save detaches the book
    again: book files missing from the global layer get tombstones, and global
    files are copied over.
  - **Bundle record.** Packaging records the layer and version of every compiled
    override in the bundle's `config.json` (`readerSource`), so a shipped bundle
    states exactly what it contains.
- **D6 — Drift detection.** `baseHash` is the hash of the base file the override derives
  from. A global override copied into a book keeps its `baseHash`. A mismatch with the
  current base marks the file *outdated* in the tree response. Studio has no compare
  UI (D12).
- **D7 — Imports allowlist.**
  - **Allowed:** bare imports listed in `apps/adt-runtime/package.json`
    `dependencies` (any subpath), and `@adt/types/*`.
  - **Rejected with an error naming the import:** any other bare import, `node:*`,
    absolute paths, and relative paths escaping `src/`.
- **D8 — One shared build definition.** The esbuild options in
  `apps/adt-runtime/build.config.mjs` move to a shared module. The default build and
  the per-book build use it unchanged.
- **D9 — Component source tags.** The compiler plugin appends
  `Component.__adtSource = { path, line }` to capitalized components (including
  `memo` and `forwardRef`), in every bundle, and fills `globalThis.__adtSources`.
  The chrome error boundary uses them to name the failing file (AC-28).
- **D10 — Clean start on develop.** No code from `feature/custom-reader-ui` is
  carried over.
  - The Reader step is a Studio sidebar entry beside Preview. It is UI only and
    adds no `PIPELINE` stage or steps.
  - Studio reuses the storyboard device frames for the preview.
- **D12 — Visual designer only; no file editor, no chat (2026-12-03, @zignaggo).**
  - The Reader step is the visual designer. Its design is saved as
    `src/reader-ui.json` (`@adt/types/reader-ui`), a `reader-source` file, so every
    save is a version and it travels with the book.
  - The Studio file editor (explorer, Monaco tabs, compare, history, revert) is
    removed, for books and for the global layer (Settings → Reader).
  - The chat foundation and the chat reader tools are not part of this spec. This
    branch no longer builds on `feature/book-chat`.
  - The API keeps only the routes the Reader step calls: tree, file, save,
    follow-global and compile. History, base, revert, restore, compile with
    drafts (and the in-memory draft builds) and every global layer route are
    removed. Every version stays in the `.db` (principle 2); restoring one needs
    a later amendment with its UI.
  - Phase 8 brings back one global write route for the designer's global mode
    (resolved 2026-12-17, AC-39).
  - A status route is added for installations without the reader source
    (resolved 2026-12-27, AC-41).

### Compiler — `packages/pipeline/src/reader-runtime/compile.ts`

```ts
compileReaderRuntime({ baseSrcDir, overlay, cacheDir }): Promise<
  | { ok: true; hash: string; esm: string; iife: string; files: CompiledFile[] }
  | { ok: false; hash: string; errors: Array<{ path: string; line: number; column: number; message: string }> }
>
```

- **Inputs:** `overlay` is `Map<path, content>`, already merged across the book and
  global layers by the caller. The function has no side effects beyond the cache
  directory, so pipeline purity is kept.
- **esbuild plugin:**
  - `onResolve` for relative and `@/` imports checks the overlay, then the base.
  - `onResolve` for bare imports applies D7.
  - `onLoad` injects the D9 tags.
- **Cache:** `hash = sha256(base runtime version ‖ sorted overlay)`. Output is cached
  in `<book>/.cache/reader-runtime/<hash>/`. This is derived output, not an entity.
  A new build keeps only the three most recently used builds of the book
  (`KEPT_READER_BUILDS`), and project exports leave `.cache/reader-runtime` out.
- **Empty overlay:** `buildJsBundle` keeps copying the prebuilt bundles.

### CSS

- The compiled bundle is written into `adtDir/assets`. `buildTailwindCss` already
  scans `adtDir/**/*.js` through `@source`, so utility classes used only in
  overrides are generated.
- The Tailwind input becomes the **effective** `src/styles/globals.css` instead of
  `assets/adt/tailwind_css.css`. `buildPreviewTailwindCss` also scans the compiled
  bundle.
- **The stylesheet override never runs code on the host (2026-12-11).** Tailwind
  loads the JavaScript named by `@plugin` and `@config` while it compiles, and
  `@source`, `@reference` and `@import` read files from disk. An overridden
  `globals.css` may only `@import "tailwindcss"` and `@import "tw-animate-css"`
  (what the base uses); `@plugin`, `@config`, `@source`, `@reference`,
  `@tailwind` and escaped at-rule names are rejected. The check runs on save
  (400), on compile (an error on `styles/globals.css`), and inside
  `buildTailwindCss` / `buildPreviewTailwindCss`, which compile the very PostCSS
  AST that was checked. The build-time check is the one that matters: rows can
  arrive with an imported book without passing through a save.

### Packaging

- `computePackagingInputHash` includes the overlay hash, and
  `PACKAGING_FORMAT_VERSION` is bumped.
- A compile failure fails the packaging step with the error list. The book never
  silently falls back to the default reader.

### Distribution (validated by a spike)

Compiling at runtime needs the base runtime source, `@adt/types/src` and the
runtime's `dependencies` on disk next to the API.

- **Location:** the compiler looks for the runtime (`src/`, `build-options.mjs`,
  `package.json`) at `<webAssetsDir>/../adt-runtime`, then at
  `<webAssetsDir>/../../apps/adt-runtime` (the development checkout).
  - It must never be inside `webAssetsDir`, which packaging copies into every book.
  - The path is resolved with `realpath`, so a symlinked or junctioned install also
    works.
- **Option A (preferred):** copy the runtime to `assets/adt-runtime/` at build
  time. Install the runtime deps through `install-server-runtime.mjs` and the
  Dockerfile npm step, the same way jsdom and playwright are installed.
- **Option B (fallback):** at runtime-build time, emit one pre-bundled ESM "vendor"
  file per allowed library, and have the plugin resolve bare imports to those files.

The spike (#1493) records installer size delta, Docker image size delta and
cold/warm compile time, then picks one option. That choice amends this section, and
phase 9 implements it: the designer must work in the desktop app and in Docker
(AC-40).

Until phase 9 lands, Docker and the desktop app ship `assets/` only, and the tree,
file, save and compile routes answer 503. The status route never does: it answers
`{ available, followsGlobal }`, and Studio hides the Reader entry when the reader
source is not available and the book follows the global layer (AC-41). For a book
customized elsewhere the entry stays and opens a screen saying that this
installation cannot design the reader. Packaging that book fails with a clear error
(it never falls back to the default reader, see Packaging), so the screen offers
Reset to default (AC-42); `follow-global` does not need the reader source.

### API (`apps/api/src/routes/reader-source.ts`)

Paths are validated with `resolvePathWithin` against the runtime `src/` (D2).

| Route | Purpose |
|---|---|
| `GET /books/:label/reader-source/tree` | Effective tree with per-file layer (`base`, `global`, `book`), `outdated` and `followsGlobal` |
| `GET /books/:label/reader-source/file?path=` | Effective content + layer + version + `baseHash` + `headVersion` |
| `PUT /books/:label/reader-source/file` | `{ path, content, baseVersion }` → new version; 409 when the version is stale; 400 when `reader-ui.json` fails `ReaderUiConfig` or `styles/globals.css` uses a rejected at-rule |
| `GET /books/:label/reader-source/status` | `{ available, followsGlobal }`. It reads only the mode entity and never answers 503, so Studio can decide whether to show the Reader entry (AC-41) |
| `POST /books/:label/reader-source/follow-global` | → `reader-source-mode` version with `followsGlobal: true` |
| `POST /books/:label/reader-source/compile` | → `{ ok, hash, errors }` for the saved overlay. It reads the book and fills the derived cache only, so it skips the writer lease like the other preview POSTs and works while a pipeline run holds the book |

### Preview

- The Reader step compiles the saved overrides (`compile`) whenever
  the effective tree changes, and reloads the iframe once a new build is ready.
- Unsaved design changes reach the preview over `postMessage`
  (`adt-studio/reader-ui`) and apply without a rebuild. The runtime asks for the
  current draft with `adt-runtime/reader-ui-ready` after boot.
- `adt-preview` serves `assets/base.bundle.*` from the saved overlay build, or the
  prebuilt bundle when the book has no overrides. Tailwind CSS is regenerated for the build
  being served.
- The reader chrome root is wrapped in an error boundary. A runtime error there
  keeps the page content readable and reports `{ path, message }` to Studio, which
  shows it above the preview.

### Studio UI (Reader step)

- **Visual designer (2026-11-29, @zignaggo):** the live preview (device frames)
  with a palette whose "Toolbar" and "Panels" chips are dragged (Pragmatic drag and
  drop) onto drop zones over the preview: the toolbar to the top, bottom, left or
  right edge; panels to a left or right drawer, or back to a floating popover, with
  an Overlay/Push switch. The palette can be moved by its header or with the arrow
  keys.
- **Options drawer:** theme presets, colours (light and dark), font and Google font,
  text size and icon size in px, corners, toolbar order, panel style, hidden reader
  tools, and the settings readers may change themselves. It has a search.
- **Toolbar:** whether the book uses the default reader or its own design,
  **Reset to default**, reload preview (spins while compiling) and **Options**.
- **Saving:** Save and Discard live in the shared floating save bar, like every
  other step, so leaving with unsaved changes goes through the same guard. Edits
  made while a save is running stay in the draft.
- **Reset to default (2026-12-11, @zignaggo):** clears the draft; saving it calls
  `follow-global` instead of writing an empty `reader-ui.json`. The book's rows
  stay (principle 2) and are ignored, the tree is back on the base, the package
  has no `readerSource` and ships the prebuilt bundle. The next save detaches the
  book again (D5). There is no separate "follow the global reader" control (D12).
- **Readers' own toolbar choice (2026-12-11, @zignaggo):** a book whose design sets a
  layout ships that layout, and Settings has no Toolbar section. A book without a
  designed layout keeps the reader's Toolbar section (position, width, alignment),
  as before this spec.
- **Unavailable installations (2026-12-27, @zignaggo):** where the reader source is
  not available, the Reader entry is hidden for a book that follows the global
  layer (AC-41). For a customized book the step says that this installation cannot
  design the reader and offers **Reset to default** (AC-42). It asks for
  confirmation, because there is no draft to discard and the design cannot be
  brought back in that installation. It then calls `follow-global`, so the book
  packages with the default reader. If the global layer itself has overrides,
  packaging still needs the reader source; nothing writes that layer before
  phase 8.
- **i18n:** every string goes through Lingui in `en`, `pt-BR`, `es`, `fr`, `sq` and `uk`.

## Impact map

- **Changed by this spec:**
  - `packages/pipeline/src/reader-runtime/*` (new), `packaging/web.ts`,
    `tailwind.ts`, `fonts-bundle.ts` (Google font for the reader).
  - `packages/types` (reader source schemas and the `reader-source` and `reader-source-mode` node names, `reader-ui` schema and CSS builder).
  - `apps/adt-runtime/build.config.mjs` → the shared build module; the chrome error
    boundary; `reader-ui` runtime (live draft, toolbar and panel layout, dock
    drawer).
  - `apps/api/src/routes/reader-source.ts` (new), `adt-preview.ts`.
  - `apps/studio/src/components/pipeline/stages/reader/*` (new), `stage-config.ts`
    (sidebar entry).
- **Still to change (distribution, phase 9):**
  `scripts/install-server-runtime.mjs`, `bundle-server.mjs`, `Dockerfile`.
- **Invariants:**
  - Entity versioning: a new authored entity, never overwritten.
  - `docs/INVARIANTS.md` gets a row for it. No stage rerun or clear list may delete
    `reader-source`, and the check is a source scan like row 11.
  - Layer rule: Studio imports only `@adt/types`.
- **Schema and data:** a new node name and a bumped `PACKAGING_FORMAT_VERSION`. No
  migration, since no book holds reader customization today.
- **Docs:**
  - In #1288 (phase 7): `docs/ARCHITECTURE.md` (the book tree and the
    `.cache/reader-runtime` cache), `AGENTS.md` (`<BOOKS_DIR>/.reader-source`) and
    the `docs/INVARIANTS.md` row.
  - With phase 9: `AGENTS.md` (the externals and the runtime source shipping).
  - `docs/SECURITY_MODEL.md` is still planned: it gets the note that author code
    runs unsandboxed when it exists.
- **Collisions:**
  - SPEC-0004 (style guide and Styles panel), for the reader-vs-page theming
    boundary.
  - `feature/ai-chat` and `feature/custom-reader-ui` are set aside and must not be
    merged on top of this work.

## Acceptance criteria

A box is ticked by the implementation PR that carries its tests: #1288 for
AC-6…AC-38, AC-41 and AC-42, the phase 8 PR for AC-39 and the phase 9 PR for AC-40.

**Compiler and packaging**
- [ ] AC-6: An effective file resolves book version, else global version, else base; a tombstone at a layer falls through to the next one.
- [ ] AC-7: A bare import not in the runtime `dependencies` or `@adt/types/*` fails the compile with an error naming the import; `node:*`, absolute paths and relative paths escaping `src/` fail the same way.
- [ ] AC-8: Syntax and resolve errors are returned as `{ path, line, column, message }` with `src/`-relative paths.
- [ ] AC-9: With no overrides, the packaged `base.bundle.min.js` and `base.bundle.local.js` are byte-identical to the prebuilt ones.
- [ ] AC-10: Compiling the same base and overlay twice returns the cached output without invoking esbuild.
- [ ] AC-11: A Tailwind class used only in an override appears in the packaged `tailwind_output.css`; the effective `globals.css` is the Tailwind input.
- [ ] AC-12: The packaging input hash changes when any effective file changes; a compile failure fails packaging with the error list and writes no bundle.
- [ ] AC-13: The packaged `config.json` lists each overridden file with its layer and version.

**Storage, layers and versioning**
- [ ] AC-14: Saving a file writes a new `reader-source` version (MAX+1) and never updates a row in place.
- [ ] AC-15: A save with a stale `baseVersion` is rejected with 409 and writes nothing.
- [ ] AC-17: A file whose `baseHash` differs from the current hash of its base file is reported `outdated`.
- [ ] AC-18: Any path under `src/` can be read and written; paths outside `src/` or escaping it are rejected (400/403).
- [ ] AC-19: No stage rerun or clear list deletes `reader-source` rows (source-scan invariant test).
- [ ] AC-20: A global change reaches a book that follows the global layer and never reaches a customized book; the first save in a book copies the current global overrides into it; "follow global again" makes the global layer apply again without deleting book rows.

**Preview**
- [ ] AC-26: `adt-preview` serves the saved overlay build and its CSS, and the prebuilt bundle when the book has no overrides.
- [ ] AC-28: A component that throws during render in the reader chrome leaves the page content visible and reports `{ path, message }` to Studio.

**Studio**
- [ ] AC-32: The Reader step shows the live preview with the layout palette, the Options drawer and Reset to default, with Save and Discard in the shared floating save bar; a saved design is one new `reader-source` version of `src/reader-ui.json`; Studio has no file editor (D12).
- [ ] AC-33: All new Studio strings exist in `en`, `pt-BR`, `es`, `fr`, `sq` and `uk` with no empty `msgstr`.
- [ ] AC-34: The design file is validated by its schema: an invalid saved file shows the defaults with a warning, and text and icon sizes are px within their ranges. A save of `reader-ui.json` that fails the schema is rejected with 400.

**Host safety and housekeeping (review of 2026-12-11)**
- [ ] AC-35: A `styles/globals.css` override with `@plugin`, `@config`, `@source`, `@reference`, `@tailwind`, an escaped at-rule or an `@import` other than `tailwindcss` / `tw-animate-css` is rejected on save (400), reported by compile, and never loads a module in preview or packaging, including when the row was stored without a save.
- [ ] AC-36: A new compiled reader build leaves at most `KEPT_READER_BUILDS` builds in the book's cache; project exports leave `.cache/reader-runtime` out; a book without overrides compiles nothing.
- [ ] AC-37: `compile` answers while a pipeline run holds the book's writer lease.
- [ ] AC-38: Reset to default, once saved, makes the book follow the global layer again; edits made while a save runs stay in the draft.

**Global mode (phase 8; resolved 2026-12-17)**
- [ ] AC-39: The visual designer has a global mode. Saving there writes a new global-layer version of `src/reader-ui.json`, guarded by `baseVersion` and never rewritten. A book that follows the global layer shows it at its next preview or build; a customized book does not change.

**Installed builds (resolved 2026-12-27)**
- [ ] AC-40: In the packaged desktop app and in the Docker `app` image, the Reader step opens the designer, a saved design compiles, and the book packages with the customized reader.
- [ ] AC-41: In an installation without the reader source, `GET /reader-source/status` answers `{ available: false, followsGlobal }` instead of 503. The sidebar and the book overview have no Reader entry for a book that follows the global layer, and show it for a customized book, where it opens the unavailable screen.
- [ ] AC-42: In an installation without the reader source, the unavailable screen of a customized book offers Reset to default behind a confirmation. It calls `follow-global`: the book follows the global layer again, its `reader-source` rows are kept, and it packages with the default reader.

**Withdrawn by D12** (not in this spec; a later amendment may bring them back)
- AC-1…AC-5: chat foundation (`feature/book-chat`).
- AC-16: revert and restore of a book file (routes removed).
- AC-21: reset of a global file (routes removed).
- AC-22…AC-25: chat reader tools.
- AC-27: CSS-only stylesheet swap for edited source files (only the file editor used it).
- AC-29…AC-31: inspect mode.

## Test plan

| AC | Level | Test file | Test title |
|----|-------|-----------|------------|
| AC-6 | unit | `packages/pipeline/src/__tests__/reader-runtime.test.ts` | `AC-6: a book follows the global layer until customized; tombstones fall back to the base`; `AC-6: a global tombstone falls back to the base, and a stale global write is rejected`; `AC-6 / AC-10: compiles an override into the bundle and reuses the cache` |
| AC-7 | unit | same | `AC-7: rejects imports outside the runtime dependencies` |
| AC-8 | unit | same | `AC-8: reports syntax errors with src-relative path, line and column` |
| AC-9 | API | `apps/api/src/routes/package-reader-source.test.ts` | `AC-9: a book without overrides ships the prebuilt bundles unchanged` |
| AC-10 | unit | `reader-runtime.test.ts` | `AC-6 / AC-10: compiles an override into the bundle and reuses the cache` |
| AC-11 | API | `package-reader-source.test.ts` | `AC-11 / AC-12 / AC-13: compiles overrides, styles their classes, records them and fails on broken source` |
| AC-12 | API | same | same |
| AC-13 | API | same | same |
| AC-14 | unit | `reader-runtime.test.ts` | `AC-14: every save appends a version` |
| AC-15 | unit + API | `reader-runtime.test.ts`; `apps/api/src/routes/reader-source.test.ts` | `AC-15: a stale base version is rejected and nothing is written`; `AC-15: a stale save returns 409` |
| AC-17 | unit + API | same | `AC-17: an override keeps the base hash it was made from`; `AC-17: an override made from an older base is outdated` |
| AC-18 | API | `reader-source.test.ts` | `AC-18: any src path is writable; paths outside src are rejected` |
| AC-19 | API | `reader-source.test.ts` | `AC-19: reader-source is never in a clear list or a clear call` |
| AC-20 | unit + API | `reader-runtime.test.ts`; `reader-source.test.ts` | `AC-20: customizing detaches the book, and following the global layer again keeps its rows`; `AC-20: a global save reaches a following book until it is customized` |
| AC-26 | API | `apps/api/src/routes/adt-preview-reader-source.test.ts` | `AC-26: the preview serves the saved overlay build and its CSS, and the prebuilt bundle without overrides` |
| AC-28 | unit | `apps/adt-runtime/src/app/ChromeErrorBoundary.test.tsx` | `AC-28: a throwing chrome keeps the page content and reports the path to Studio` |
| AC-32 | unit + manual | `apps/studio/src/components/pipeline/stages/reader/components/LayoutDnd/*.test.ts`, `lib/*.test.ts`; verification notes below | — |
| AC-33 | CI | `i18n` job in `.github/workflows/ci.yml` | — |
| AC-34 | unit + API | `packages/types/src/__tests__/reader-ui.test.ts`; `apps/studio/src/components/pipeline/stages/reader/lib/size-value.test.ts`; `reader-source.test.ts` | `AC-34: a reader design that fails its schema is rejected with 400 and writes nothing` |
| AC-35 | unit + API | `packages/pipeline/src/__tests__/reader-stylesheet.test.ts`; `reader-source.test.ts`; `adt-preview-reader-source.test.ts`; `package-reader-source.test.ts` | `AC-35: the test plugin runs when Tailwind compiles it unguarded`; `AC-35: a @plugin line in the override never loads its module, in preview or packaging`; `AC-35: a stylesheet that could load code is rejected with 400 and writes nothing`; `AC-35: a stored stylesheet with @plugin is reported and never loads its module in the preview`; `AC-35: packaging a book whose stylesheet has @plugin fails without loading the module` |
| AC-36 | unit | `reader-runtime.test.ts`; `apps/api/src/services/zip-util.test.ts` | `AC-36: keeps only the most recently used builds of a book`; `AC-36: project backups keep the LLM cache and leave out compiled reader builds` |
| AC-37 | API | `reader-source.test.ts` | `AC-37: compiles while a pipeline run holds the book` |
| AC-38 | unit | `apps/studio/src/components/pipeline/stages/reader/hooks/use-reader-ui-draft.test.tsx` | `AC-38: keeps edits made while a save is running`; `AC-38: Reset to default puts a customized book back on the default reader instead of saving an empty design` |
| AC-39 | unit + API | lands with phase 8 | — |
| AC-40 | script + manual | lands with phase 9: a packaging test that the desktop bundle and the Docker `app` image carry the runtime source; the designer checked on a built installer and a built image | — |
| AC-41 | API + unit | `reader-source.test.ts`; `apps/studio/src/components/pipeline/stages/reader/hooks/use-reader-status.test.tsx`; `apps/studio/src/components/pipeline/StageSidebar.test.tsx` | `AC-41: status answers without the reader source`; `AC-41: status … gives …` (four cases); `AC-41: the Reader entry is hidden without the reader source unless the book is customized` |
| AC-42 | API + unit | `reader-source.test.ts`; `apps/studio/src/components/pipeline/stages/reader/components/ReaderUnavailable.test.tsx` | `AC-42: follow-global answers without the reader source and keeps the book's rows`; `AC-42: the unavailable screen resets a customized book to the default reader after confirmation` |

## Rollout

Each phase is revertable on its own. Phases 3, 5 and 7 land together in PR #1288;
this spec is reviewed in its own PR (#1393).

**Review budget exception.** #1288 is +9,667/−330 at `5593a0082`, against the
budget of about 1,000 changed lines per PR (SDD §9). Of those, 2,724 are the six
translation catalogs and 1,550 are tests; about 5,400 are source. Phases 3 and 5
were built together, before this spec had its own PR, and the designer cannot be
exercised without the compiler, storage and routes under it. @gbergengruen reviewed
the PR whole twice, so it is not split. Phases 8 and 9 each get their own PR within
the budget.

| Phase | Branch | Content | ACs |
|---|---|---|---|
| 1 | experiment (#1493, by 2027-01-08) | Spike: compile the runtime with an overlay from shipped source in Electron and Docker; record sizes and times; pick distribution option A or B and amend this spec | — |
| 2 | spec PR | This spec, reviewed and approved | — |
| 3 | `feature/reader-source-customization` | **In PR #1288:** compiler + plugin + shared build module + `reader-source` entity + global layer storage + API routes + packaging. Shipping the runtime with the installers is phase 9 | AC-6…AC-15, AC-17…AC-20 |
| 5 | same | **In PR #1288:** Reader step: visual designer, Options drawer, live preview, error boundary; the Reader entry hidden where the reader source is not available, and Reset to default on the unavailable screen | AC-26, AC-28, AC-32…AC-34, AC-41, AC-42 |
| 7 | same | **In PR #1288:** docs: the `reader-source` row in `docs/INVARIANTS.md`, `<BOOKS_DIR>/.reader-source` in `AGENTS.md`, the book tree and `.cache/reader-runtime` in `docs/ARCHITECTURE.md`. `docs/SECURITY_MODEL.md` is still planned and gets its note when it exists. The externals and the runtime source shipping in `AGENTS.md` land with phase 9 | — |
| 8 | own PR, after #1288 | Global mode in the visual designer: one global write route and the Studio entry | AC-39 |
| 9 | own PR, after the phase 1 finding | Distribution: ship the runtime source per the chosen option (`install-server-runtime.mjs`, `bundle-server.mjs`, `Dockerfile`); the designer works in the desktop app and in Docker, and the Reader entry is shown there | AC-40 |

Phases 0, 4 and 6 (chat foundation, chat reader tools, inspect mode) were withdrawn
by D12.

Until phase 8 lands, nothing outside code writes the global layer, so G2 is not
something a user can reach.

Until phase 9 lands, only a development checkout can design the reader. Docker and
the desktop app hide the Reader entry, except for a book customized elsewhere
(AC-41). The spec is not `implemented` before AC-40 passes.

- **Revert story:** with no overrides the bundle is byte-identical to today (AC-9).
  Reverting phase 5 removes the Reader step and leaves saved overrides compiling.
  Reverting phase 3 drops them from the next package, and the `reader-source` rows
  stay in the `.db`, unused.
- **No feature flag:** the feature is inert until a file is overridden.

## Phase 5 verification notes — 2026-11-25 (local dev build)

These notes checked the file editor, which D12 removed on 2026-12-03. They are kept
for the API behaviour they exercised.

- A draft edit to `styles/globals.css` compiled, and the preview showed the change.
- A draft syntax error in `boot.tsx` listed `boot.tsx:132:16 Unexpected end of
  file` above the preview and kept the last version that compiled in the preview.
- **Checked in the UI since D12:** the visual designer was exercised in a local dev
  build by @zignaggo and in two reviews of #1288 by @gbergengruen. Not checked on a
  packaged build; that is AC-40.

## Implementation notes — phase 5

- **What the preview serves.** `adt-preview` serves the saved overlay build, else
  the prebuilt bundle, always `no-store`. Its Tailwind input
  and scan follow the build being served.
- **`headVersion`.** File responses carry it: the latest stored version in the
  editing layer, tombstones included. The design save sends it as `baseVersion`.
- **Component index.** Component tags also fill `globalThis.__adtSources`, so the
  chrome error boundary can map React's component stack to a file and line.

## Resolved decisions

**2026-11-25 (@zignaggo).** @zignaggo, the spec owner, chose to start implementation
before the spec PR review.

1. **Global layer:** a book with any customization stops following the global layer
   entirely (D1, D5).
2. **Form branch:** `feature/custom-reader-ui` is set aside. This work starts from
   develop (D10).
3. **Editable scope:** all of `src/` is addressable through the API (D2).

**2026-12-03 (@zignaggo).** The chat and the file editor are removed from this work. The
Reader step is the visual designer only (D12).

**2026-12-11 (@zignaggo, after review).** The spec is renumbered SPEC-0031. Reset to
default uses `follow-global`. Readers keep their Toolbar section in books without a
designed layout. Installations without the reader source show the Reader step as
unavailable, and packaging a customized book there still fails.

**2026-12-17 (default applied).** A UI for the global layer: the visual designer
gets a global mode that saves the same `src/reader-ui.json` to the global layer
(phase 8, AC-39). Settings → Reader and the global routes were removed by D12, so
until phase 8 nothing outside code writes the global layer.

**2026-12-27 (@zignaggo, after review).** The designer must work in the desktop app
and in Docker; this is an acceptance criterion (AC-40), delivered by phase 9 after
the spike (#1493). #1288 merges first and hides the Reader entry in installations
without the reader source, except for a book customized elsewhere (AC-41). There
the unavailable screen offers Reset to default, so the book can be packaged with
the default reader (AC-42). Product sign-off is requested on this PR.

## Open questions

Each has a default that applies if it isn't answered by its date.

1. **Distribution option A or B.** Owner @zignaggo, by 2027-01-08, decided by the
   phase 1 finding (#1493).
   Default: A, unless the installer grows more than ~60 MB.
