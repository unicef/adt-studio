# SPEC-0002 D3 (#1041) — saved-empty TOC Run confirmation — 2026-12-28

Existing-spec implementation of [SPEC-0002](../specs/SPEC-0002-manual-edit-preservation.md)
Decision 5 / AC-6 for the deferred D3 follow-up. Base `b9229ae39`. No API, schema,
worker or shared-hook change. This note is change evidence only; it does not tick
spec checkboxes, move the spec to `verified` or certify a release.

## Finding reproduced before the change

Every stored TOC with no entries opens the TOC view's run card. That card queued
`{ fromStage: "toc", toStage: "toc" }` directly. It did not read protection, open the
confirmation or send `replaceManual`/`protectedReplacements`. For a manual or
unknown-authorship document the worker correctly emitted `step-skip` and wrote
nothing, so the Run silently did nothing. A mounted probe (real `TocView`,
`StageRunCard` and confirmation hook; HTTP client mocked) recorded
`dialog: false, getStepStatus calls: 0` and that ordinary queue body for both cases.
`TocLandingPage` already forwarded the shared confirmation's consent. It is shown
only when no TOC document exists.

## Change

- `TocView` routes its run card through the existing `useStageRunConfirmation`
  (stage `toc`), like `SectioningView`. Run reads `step-status` again, names the
  saved version and opens the existing AC-6 confirmation line. Cancel sends nothing.
  A failed protection read disables Run and offers Retry.
- When a stored document has no entries, the card says so:
  - manual or unknown authorship: shows the authorship badge and says the document
    is kept as saved, Preview/export show it empty, and re-running replaces it only
    after confirmation while history keeps it;
  - AI authorship: says the last generated table of contents has no entries and
    Preview/export show it empty until it is regenerated;
  - missing document: no extra text.
- Two new strings, translated in `en`, `pt-BR`, `es`, `fr`, `sq` and `uk`.

Unchanged: the shared confirmation hook, worker, admission, the Preview/export
projection (every stored empty TOC stays `[]` with no inferred headings) and the
pending-draft handling.

## Evidence

| Case | Mounted Studio | HTTP and worker (`generateToc` mocked) | Real browser |
|---|---|---|---|
| Missing | no text, ordinary run | not listed; ordinary run generates and publishes `ai` | not run (see limits) |
| Empty AI | explanation, no dialog, ordinary run | not listed; Preview `[]`; ordinary run publishes `ai` v+1 | no dialog; body has no consent; v3 `ai`; Preview `[]` |
| Empty manual | dialog; Cancel queues nothing; Confirm queues `replaceManual` + v4 | listed; ordinary run makes no `generateToc` call or write, Preview `[]`; stale version → 409; named consent publishes `ai`, old version kept in history | dialog; Cancel sends no request, still v2; Confirm body names v2; v3 `ai`; v1–v2 kept |
| Empty unknown | same as manual | same as manual | same as manual |
| Consent freshness | names the version read on click (v5), not the earlier one (v4) | queued stale consent was already covered (`manual-edit-survival.test.ts`) | — |
| Pending draft | an empty unsaved draft survives Cancel and a queued confirmed run, with no Save | — | — |

Commands, run from the repository root with Node 22.23.2 and pnpm 10.32.1:

```
pnpm install --offline --frozen-lockfile
npx vitest run apps/studio/src/components/pipeline/stages/toc/ \
  apps/studio/src/components/pipeline/components/retained-stage-views.test.tsx \
  apps/studio/src/components/pipeline/components/StageRunCard.test.tsx \
  apps/studio/src/components/pipeline/stages/sectioning/SectioningView.confirmation.test.tsx \
  apps/studio/src/components/pipeline/components/LandingPageShell.authorship.test.tsx   # 7 files, 49 passed
npx vitest run apps/api/src/routes/manual-edit-survival.test.ts \
  apps/api/src/routes/toc-reading-order.test.ts                                          # 2 files, 61 passed
pnpm typecheck                                                                           # pass
pnpm lint                                                                                # 0 errors (2 existing warnings in unrelated files)
pnpm --filter @adt/studio extract                                                        # 0 missing in all locales
pnpm --filter @adt/studio build                                                          # pass
```

Strict test typing: the standard `tsconfig.json` files exclude tests. Local
`noEmit` configs extended `apps/studio/tsconfig.json` and `apps/api/tsconfig.json`
with `composite: false`, an empty `include`/`exclude` and only the changed test
files (plus Studio's `vite-env.d.ts` and `routeTree.gen.ts` ambient declarations),
run with `pnpm exec tsc -p <config> --pretty false`:

- `TocView.empty-run.test.tsx` and `TocView.compatibility.test.tsx`: no errors.
- `TocView.recovery.test.tsx`: 3 errors (TS18046/TS2698/TS2571 at lines 43, 44, 74).
  The unchanged base file reports the same 3 errors (one line earlier), so the
  change adds none.
- `manual-edit-survival.test.ts`: 109 errors, identical to the unchanged base
  file. All are at or before line 1219; the new `#1041` case (from line 1224) has
  none. One untyped `step-status` read in the new case was typed as
  `AuthoredReplacement[]` during this check; the case was re-run (4 passed).

The strict compile therefore exits 2 because of these existing test typing
errors. No new or changed test line adds an error.

Browser check: the API (`apps/api`, `tsx src/index.ts`) and the Studio Vite dev
server ran on local ports with a temporary `BOOKS_DIR` and synthetic three-page
books: empty `manual`, unknown and `ai` TOCs, two saved versions each. The
config's default model pointed at a local provider endpoint that was deliberately
unreachable. Playwright (Chromium) opened each book's TOC step and clicked the
real Run control, recording `POST /stages/run` bodies and reading `GET /toc`,
`adt-preview/content/toc.json` and version history through the API. Extract-mode
generation on these books had no headings to send; the API log recorded no
LLM call. It published an empty `ai` document. The card then showed the AI explanation, not
a claim that entries were generated.

## Limits

- No real book, provider or paid generation. The browser run's successful
  replacement used extract mode with no headings, so its new document is empty. A
  non-empty generated replacement and the failure/cancellation paths are covered
  only by the HTTP tests with `generateToc` mocked at the pipeline boundary (no
  LLM client, cache, prompt or provider exercised): this file's new case and the existing
  success-only/cancel and stale-queue cases.
- The missing-TOC landing page is unchanged. `LandingPageShell.authorship.test.tsx`
  covers its TOC consent. `TocLandingPage` forwarding that consent was checked by
  reading the source; it had no browser run.
- Run All and other multi-stage entry points are unchanged and out of scope.
- One platform (macOS, arm64); Electron packaging not exercised.
- Existing strict-typing errors in the two older test files were not fixed (outside this slice).
