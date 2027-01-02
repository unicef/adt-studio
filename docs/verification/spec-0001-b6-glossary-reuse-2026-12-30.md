# SPEC-0001 B6 (#1205) — Glossary whole-document reuse — 2026-12-30

Change evidence for the Glossary consumer slice of the
[B6 generator reuse amendment](../specs/SPEC-0001-per-section-staleness.md#1205-b6-amendment)
and the glossary clause of the
[SPEC-0002 B6 reconciliation](../specs/SPEC-0002-manual-edit-preservation.md#1205-b6-reconciliation).
Base `3fef57f6a` (includes the TOC consumer #1529 and the targeted-term prompt capture #1532).
This slice ticks no checkbox and does not move either spec to `verified`. Quizzes are untouched;
the Quiz consumer is separate and not on this base.

## Behaviour

The unit is the whole glossary; there is no per-batch reuse. An ordinary Glossary run reuses the
selected glossary, with no adapter request, no provider call and no content version, when:

- the selected glossary version exists and is not invalidated;
- some receipt parses, has the current recipe and names a glossary version that exists in
  history with output;
- every current non-pruned `ai` term appears in that receipt's accepted set with equal ID and
  accepted generated content: exactly the fields the generator produces (`glossaryLLMSchema`:
  word, definition, variations, emojis).

Author-attached media is not generated content and is not compared. An image attached in the
view (which keeps the term `ai`) and a sign-language video assignment are carried by ID and keep
reuse. Author additions, manual edits, deletions and prunes keep reuse, and so do
unknown-authorship terms. An `ai`-labelled term whose content differs from every accepted set regenerates. The
receipt is not bound to the selected version, so an unrelated Save or restore keeps reuse when
the binding holds. An invalidated selection (null version) is never revived by an old receipt.
A legacy empty glossary without a receipt publishes once with no call; later runs reuse it.

A successful generated publication writes the receipt (the published `ai` set) in the same C1
publication transaction as the glossary version. Nothing else writes one: GET, Save, restore,
Keep and request-cache hits do not. On reuse, one transaction runs the API's selected-version
guard, rechecks the binding and the C1 source receipt (existing "Source inputs changed" error),
then applies Glossary's C1 rule (record on every successful run), writing the baseline only if
the stored state differs.

## Protection (SPEC-0002 reconciliation, B6.5 items 2 and 6)

`mergeGeneratedGlossaryWithManualItems` now keeps unknown-authorship (absent `source`) terms
exactly as stored: word, definition, ID, image and sign-language video assignment (by ID).
A generated term with the same word neither replaces nor duplicates the unknown term. An unknown
pruned term stays pruned and is no longer stamped `ai`. Manual terms behave as before. Pruned
words are sent as excluded words as before. No `source` is stamped and the save path is unchanged.

## Evidence storage

| Record | Identity and value |
|---|---|
| `glossary-generation-evidence` | Versioned node, item `book`; `GlossaryGenerationEvidence { version: 1, glossaryVersion, recipe, items: [{ id, content }] }` (`packages/types/src/glossary.ts`). Appended only; ordinary `node_data`, no schema change. |

## Recipe (`packages/pipeline/src/glossary-generation-evidence.ts`)

The recipe is built from one prepared read (`prepareGlossaryRun`: `getPages`, the existing
`collectPageTexts`, and the selected glossary). Generation consumes that same page-text list
through a new optional `pageTexts` parameter on `generateGlossary`. Without it, the default
(collect from storage) and the targeted generate-one route are unchanged. The recipe contains:

- the definition version and the ordered `{pageNumber, text}` list;
- when a request is made, also:
  - the batch size (fixed batch membership), the request context (language context, amount,
    user instructions, seed-term words), the full seed terms (they are pinned into the output),
    the language, prompt name, retry limit and token limit;
  - the SPEC-0011 captured prompt identity (`captureTaskPromptInput`, legacy precedence: name,
    prompt model, resolved name, content sha256, closure digest). The run renders exactly these
    bytes;
  - the model ID and `fingerprintStructuredTextRequest(…, { timeout: false })` with the
    glossary schema and token limit. It holds no secrets.

Not compared: pruned (excluded) words (B6.5 item 6, the only approved exception), `generatedAt`,
`pageCount` and timeouts. With no page text the generator makes no request and reads no prompt,
model or setting. The recipe is then the empty text list, the consumed set. If the backend
identity cannot be resolved, no receipt is written and the run is ordinary work.

Stored glossary data that does not parse is refused before any prompt read, provider call or
write. The refusal uses the glossary GET route's existing messages ("Stored glossary data is
invalid/corrupted for book: …"). There is no repair or destructive fallback.

Both runners use the same helpers: `runGlossaryStep` and the DAG `glossary` executor. The DAG
executor passes no selected-version guard, as for TOC. As for TOC, the DAG's backend fingerprint
is built without request-header provider credentials, which the API run passes, so the AC-40
parity proof covers runs without header credentials only. `runFullPipeline` still refuses an
existing book, so its reuse branch is reached in tests only by stubbing the existing extraction
admission and scheduler. No CLI reopen, preservation or resume guarantee is added.

## Glossary view (B6.7)

- An `ai` term shows "Generated by AI" and a manual term "Added manually", as before. An unknown
  term shows "Legacy · protected" as its icon label and as the shared `AuthorshipBadge`; the
  string already existed in every locale.
- "Manual only" becomes "Protected only". It lists manual and unknown terms, excludes `ai`
  terms, and combines with search and the All/Active/Pruned filter as before. Its count covers
  unpruned protected terms, so pruning or removing the last one resets and disables the filter.
  So the count can be lower than the rows listed under Pruned or All, and once every protected
  term is pruned the filter is disabled and reset even with the Pruned filter selected (the
  approved reset behaviour).
- Removed strings, no longer accurate: the filter's two enabled-state tooltips and its own empty
  title ("No manual terms yet"). The generic empty titles apply instead. The disabled tooltip is
  unchanged. "Protected only" is the only new string, translated in `es`, `fr`, `pt-BR`, `sq`
  and `uk`. Removed messages stay as obsolete `#~` catalog entries, following the catalogs'
  practice.
- Display writes no `source`.

## Commands (Node 24.13.0, pnpm 10.32.1, offline frozen install)

```
pnpm tsc --build                                                      # exit 0
npx vitest run --no-file-parallelism \
  packages/pipeline/src/__tests__/glossary.test.ts \
  packages/pipeline/src/__tests__/glossary-identity.integration.test.ts \
  packages/pipeline/src/__tests__/glossary-generation-evidence.test.ts \
  apps/api/src/routes/glossary.test.ts \
  apps/api/src/routes/glossary-prompt-inputs.integration.test.ts \
  apps/api/src/routes/glossary-target-scope.integration.test.ts \
  apps/api/src/routes/glossary-generation-reuse.test.ts \
  apps/api/src/routes/manual-edit-survival.test.ts                   # 8 files, 137 passed
npx vitest run apps/studio/src/components/pipeline/stages/glossary \
  apps/studio/src/components/pipeline/components/retained-stage-views.test.tsx
                                                                      # before the edit: 4 files, 19 passed; after: 5 files, 22 passed
pnpm --filter @adt/studio extract                                     # exit 0, 0 missing in every locale
pnpm --filter @adt/studio compile                                     # exit 0
pnpm lint                                                             # 0 errors (2 existing warnings in unrelated storyboard files)
pnpm typecheck                                                        # exit 0
```

Before the change the five existing glossary files passed 51 tests. After it, those five plus
`manual-edit-survival` pass 110, with their assertions unchanged. The new test files type-check
under strict settings with no diagnostics. The "corrupted" refusal is not covered by a test.

Before the change, the first two route cases failed: the unchanged second run made a second
provider call, and a same-word generated term overwrote an unknown term's definition and
relabelled it `ai`. The mounted Q2 test (3 cases) fails against the previous view and passes
after. A mutation that compares accepted terms by ID only (ignoring content) failed the
changed-`ai`-content case; restoring the code passed all 22 route executions.

The receipts above (137 backend, UI 22, catalogs, lint, browser) are from the reviewed candidate
before the review correction below; the correction touches no UI, catalog or other runner file.

## Review correction (AC-33, author-attached image)

The accepted-content digest included `imageId`, which the generator never produces. Attaching a
picture to an `ai` term in the view (saved with `source` still `ai`) therefore made the next
ordinary run call the provider and regenerate. `termDigest` now covers only the generated fields.
One new route case, through the real PUT route:

- attach an image to an `ai` term, then run an ordinary run: 0 provider calls, no content version,
  no receipt appended, and the term keeps its ID, `ai` label and image;
- then a definition edit relabelled `manual`, as the view saves it, then run an ordinary run:
  again 0 calls, no version and no receipt; history keeps every version.

Before the one-field fix this case failed (`[calls, versions, receipts]` was `[2, 3, 2]`, expected
`[1, 2, 1]`); after it, it passes.

```
pnpm tsc --build                                                      # exit 0
npx vitest run --no-file-parallelism \
  apps/api/src/routes/glossary-generation-reuse.test.ts \
  packages/pipeline/src/__tests__/glossary-generation-evidence.test.ts
                                                                      # 2 files, 28 passed
```

The route file has 14 test declarations (13 single cases and one 10-row parameterized AC-30
case), 23 executions in all; the earlier counts of 22 were executions. Both changed test files
type-check under strict settings with no diagnostics.

Browser check: the API (`tsx src/index.ts`) and the Studio Vite dev server ran on local ports
with a temporary `BOOKS_DIR` and one synthetic book whose glossary held `ai`, manual, unknown and
unknown-pruned terms. A default model on an unreachable local provider meant no provider call
was possible. Playwright (Chromium, English) showed one label each for "Generated by AI", "Added
manually" and "Legacy · protected", plus the badge, and "Protected only" with count 2.

| View | Terms listed |
|---|---|
| Active | `ai`, manual, unknown |
| Protected only | manual, unknown |
| Protected only + Pruned | unknown-pruned |
| Protected only + All | manual, unknown, unknown-pruned |
| Protected only + search | only the matching unknown term |

The view sent no write request, and the stored version and sources were unchanged afterwards.
The servers were stopped and the temporary directory was removed.

| Criterion (Glossary part) | Covered by |
|---|---|
| AC-29 | unchanged rerun: 0 calls, 0 versions, one LLM log row, not a cache hit, C1 recorded; the request's token limit equals the fingerprinted one |
| AC-30 | page text, prompt bytes, model, retry limit, amount, user instructions, seed terms, language regenerate; an equal-value config save and a timeout-only change do not; recipe sensitivity (unit) |
| AC-33 | an author add, delete and prune keep reuse; an image attached to an `ai` term (still `ai`) and a definition edit relabelled `manual` keep reuse with 0 calls, no version and no receipt; a changed `ai`-labelled term regenerates |
| AC-34 | a prune alone does not invalidate; a later source change sends the pruned word and keeps it pruned |
| AC-35 | unknown and manual terms keep ID, text, image and sign-language video; same-word unknown not overwritten; unknown pruned term not stamped |
| AC-36 | legacy empty without a receipt publishes once with no call, then reuses; reuse survives a Save and an HTTP restore; an invalidated selection republishes |
| AC-37 | legacy `ai` glossary without a receipt regenerates once, then reuses |
| AC-38 | restore follows only the content binding and writes no evidence; failure and cancellation keep output and evidence; a mid-call source change publishes nothing; Keep writes no evidence and does not certify; operation admission (B6.5 item 10): during a deferred provider call a global prompt save (`PUT /prompts/glossary`), a default-model save (`PUT /config/default-model`) and a retry-limit change in the global config leave the call's model, retry limit and rendered prompt on the admitted values, and the run publishes; the next requested run regenerates with the saved values, and a following unchanged run reuses (`AC-38 / B6.11: an admitted operation keeps its captured prompt, model and settings through global saves; the next requested run uses the saved inputs`) |
| AC-40 (Glossary) | DAG-written receipt accepted by the API run and the reverse; one LLM log row per real call |
| AC-42 | mounted test and browser check: provenance labels, "Protected only" list, count and combinations, reset on pruning the last protected term, no `source` written by display or Save |

## Not covered

- Every criterion stays unchecked. Their Quiz and TOC parts are covered by the Quiz (#1534, #1540)
  and TOC (#1529, #1539) consumers and their own verification notes.
- AC-38 operation admission is shown for the prompt, the default model and the retry limit;
  other consumed settings and provider options are captured by the same configuration read but
  are not exercised mid-run. Book-level changes during a run are refused by the book writer.
- The DAG glossary executor reads its configuration at its own step, as the API runner does;
  that is shown by the Quiz DAG case only, not by a glossary case.
- The browser check used English only. Other locales are covered by the catalogs (0 missing),
  not by a browser run.
- No real provider, real book or packaged desktop run; no full suite.
- Implementation PR: #1538, approved by @rechkunov and merged as `75e5c7b65`.
