# @adt/runtime

The React + Jotai chrome that hydrates around each book page. Built with
esbuild for production (emits `assets/adt/base.bundle.{local,min}.js`) and
Vite for dev iteration with HMR.

## Running the dev preview

The Vite dev server (`pnpm --filter @adt/runtime dev`, port `5174`) renders
the chrome on top of packaged books read from the repo's `books/` folder:
any `books/<label>/adt/index.html` is listed. Package a book in Studio (or
copy a packaged one there), then start the server and open
`http://localhost:5174/`, which lists the books found. Editing any chrome
component HMR-replaces it without losing playback or glossary state.

### Configuration

| Variable | Default | What it controls |
|---|---|---|
| `ADT_PREVIEW_BOOK` | unset | Book label to open directly instead of the chooser |
| `ADT_PREVIEW_PAGE` | `index` | Page opened for a book (`<page>.html`, falls back to `index.html`) |

### How it works

| URL | Source |
|---|---|
| `/` | Book chooser, or a redirect to `ADT_PREVIEW_BOOK` |
| `/<label>/<page>.html` | `books/<label>/adt/<page>.html`, with the production bundle scripts stripped and Vite's dev runtime injected |
| `/<label>/<any other file>` | Served as-is from `books/<label>/adt/` (assets, `assets/interface_translations/*`, `content/*`, images, audio) |
| `/src/*`, `/@vite/*` | Vite dev runtime |

The `bookDevServerPlugin` middleware in `book-html.plugin.ts` does this.
Interface catalogs are served from the book's own copy
(`books/<label>/adt/assets/interface_translations/`), made when the book was
packaged; re-package the book (or copy the catalogs in) to see catalog edits.

### Interface catalogs

The chrome's strings live in
`assets/adt/interface_translations/<lang>/interface_translations.json`, one
flat `{ key: text }` file per language, with `${name}` placeholders. `en` is
the source. `t(key, vars, fallback)` shows the locale's value, else the
caller's English `fallback`, else the raw key; there is no fallback to the
`en` catalog. So a key added to `en` must be added, translated, to every
catalog in the same change: `src/features/language/interface-catalogs.test.ts`
fails when a catalog is missing a key, has one `en` no longer has, leaves a
value empty or changes a placeholder, and when the runtime calls `t`/`tr`
with a literal key that `en` lacks.

## Production build

```bash
pnpm --filter @adt/runtime build
```

Emits to `<monorepo>/assets/adt/`:
- `base.bundle.local.js` — IIFE for `<script src="...">` in book pages
- `base.bundle.min.js` (+ `.map`) — minified ESM
- `tailwind_css.css` — Tailwind v4 entry the per-book pipeline uses as input
- All `public/*` files (sounds, fonts, favicons, etc.)

`apps/api/scripts/bundle.mjs` and
`packages/pipeline/src/package-web.ts:buildJsBundle` both delegate to this
script's `build.config.mjs`.
