# Issue #1201: real-provider Translate verification

This is bounded regression evidence for [PR #1286](https://github.com/unicef/adt-studio/pull/1286), not human approval or release certification. Elias's decision supplied by Kemal on 6 December requires a real-book Translate run before merge and confirms that this fix needs no new product decision. No public URL was supplied for that decision.

The production code exercised was `ea353f9b2120c55a46260b0cf49d1752eb767058`, based on `a9e7d35495924c0caf5c69a4a4b9b7af65d858e6`. The subsequent local changes add duplicate-language regression cases and this evidence only. Refreshed `develop` was `3fef211880b89ce42c23abc5502a809f900b730e`; its intervening change removes the unused extraction-admission helper and does not touch Translate. This run did not test a merged candidate against that newer base.

## Real-book run

| Item | Observed evidence |
|---|---|
| Provenance | Existing local `books/momograde1`, **Momo and the Leopards**, 20 extracted pages, English. All 321 files were copied byte-for-byte before changing only the copy's run configuration. PDF, extraction, Sectioning, Storyboard, cache and history were retained. No synthetic catalog or content was inserted. |
| Isolation | Dedicated worktree's ignored `.local-docs/1201-readiness-20261206/books/momograde1`; API bound to `127.0.0.1:3186` with `BOOKS_DIR` pointing exclusively to the copy. Server stopped after the run. |
| Workflow | Actual API server, `POST /api/books/momograde1/stages/run` with `{ "fromStage": "translate", "toStage": "translate" }`; HTTP 200. Actual SSE and repeated `GET /step-status` requests captured live progress. No provider stub or synthetic transport response. |
| Provider/model | Anthropic, requested `anthropic:claude-opus-4-6`; all three provider responses reported `claude-opus-4-6`. Used the existing desktop Anthropic credential without printing or persisting its value. This model is the repository's Anthropic provider default. |
| Controlled workload | Concurrency **2**, target languages `fr`, `es`, `sq`, unchanged batch size 50, translation retries 0. Core TTS preparation transformations and image translation disabled in the copy. |
| Source membership | The existing derived catalog had 46 entries. The normal Translate rebuild produced **42 current nonempty entries** from the copied source. Each language required one eligible window: **3 windows total**. |
| Time | API request to received terminal completion: **28,295 ms**, 6 December 2026, approximately **10:31:54–10:32:22 UTC** (11:31:54–11:32:22 Europe/Belgrade). |
| Live progress | SSE emitted `0/3`, `1/3`, `2/3`, `3/3`; persisted `GET /step-status` exposed all four values. `1/3` and `2/3` were visible while the remaining request was pending. |
| Request overlap | Pass-through fetch telemetry recorded request starts at `10:31:54.720Z` and `.723Z`; their responses completed at `10:32:03.150Z` and `10:32:02.884Z`. The third began at `10:32:02.977Z`. **Peak 2** concurrent real provider requests. |
| Provider/cache accounting | **3 real HTTP requests, 3 successful LLM log records, 0 application cache hits, 0 retries/splits**. Three new application cache artifacts. Provider usage: **4,740 input tokens, 2,080 output tokens, 0 cache-read tokens**. No billed currency amount was returned; none is inferred. |
| Publication | Terminal SSE `complete`; catalog-translation `step-complete`. Exactly **one version per language**, each with **42 nonempty AI translation entries**, with IDs and order matching the rebuilt source. |
| Preservation | All **124 pre-existing node-data tuples** in the copy retain their exact data hashes. All **321 files in the original book** retain their exact pre-run hashes. Existing accessibility history remains; the ordinary run added its normal invalidation tombstone in the copy. |

The copy and actual request/progress/publication records are retained locally under `.local-docs/1201-readiness-20261206/`: `provenance.json`, `source-manifest-before.json`, `historical-tuples-before.json`, `run-request.json`, `run-summary.json`, `events.ndjson`, `step-status.ndjson`, `provider-requests.ndjson`, `publication-verification.json`, `source-membership-verification.json`, and `new-cache-artifacts.json`. These book-containing artifacts are intentionally not committed.

## Source review and regression checks

The source review checked the changed batching helper, API/CLI adapters, semaphore and cancellation behavior against SPEC-0001 AC-8, AC-9, AC-16 and SPEC-0002 Decision 11 / AC-2. Fixed windows remain before eligibility filtering; result order follows source windows; retries/splits retain one window count; protected/unknown entries and prior versions remain retained; exact source/target publication guards remain in place. No new production defect was confirmed in this pass. This is the implementing agent's source review, not independent human approval.

The coordinator raised duplicate `output_languages` as a possible lost-progress / double-publication regression. Both actual callers already normalize locales and deduplicate with `Set` **before** calling `getTargetLanguages`: API `runTranslateStep`, and CLI `getOutputLanguages`. The concern is resolved by that existing behavior. Two additional configuration cases were already prepared during the investigation; they pass through the real API and CLI runner paths with `[fr, fr, es, es]`, proving six windows, live totals, one publication per language, and the shared request limit. No production change or new language policy is required.

Current local checks:

- Focused Vitest: **5 files, 35 tests passed** (including the two duplicate-language cases), 9.32 seconds. Files: catalog-translation concurrency, catalog execution/cache, API integration, CLI translation DAG, and Studio retained-progress hook.
- `pnpm typecheck`: passed.
- `git diff --check`: passed.

The prior full local suite, lint, runtime typecheck and strict locale compile remain documented in the PR for `ea353f9b`; they were not repeated for test/documentation-only additions. Hosted CI is a separate check of the published head, not these unpushed additions.

## Limits and review gates

- This smaller real book has one window per language. It demonstrates real shared concurrency and live progress; within-language multi-window concurrency, retry/split behavior, cancellation, stale-source rejection and manual/unknown translation preservation are exercised by the controlled regression suites, not this successful real-provider run.
- This book had no prior translation versions or manual translation entries. The real run proves retention of existing book history, not live-provider replacement/restore behavior.
- No claim about the reported 102-page book, measured speedup versus the old implementation, linguistic acceptance, browser/Electron interaction, export, or release builds.
- Requested Claude Code `claude-fable-5-1` and explicit `opus` reviews remain **pending sign-in**. Neither was run or counted as a review. The coordinator's Fable 5.2 planning attempt failed authentication before review. Model identity must be verified from actual CLI output when resumed; no model substitution is authorized.
- Alexey (`@rechkunov`) is the required technical reviewer. Agent checks do not replace his review. No merge, self-approval or release action was performed.
- Kemal's later publication hold controls all further remote mutations. The real-run evidence, extra tests and revised PR body remain local until that hold is lifted.
