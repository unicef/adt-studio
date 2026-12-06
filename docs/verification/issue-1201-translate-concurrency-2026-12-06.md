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

## Claude Code review reconciliation

The coordinator ran the explicit `opus` alias read-only against candidate `c727f5355fe5ab3c55e4ebbebd1146e1538b254a`. Both system initialization and assistant-message metadata report **`claude-opus-5-5`**; the stream ends with a successful result. The actual review found **no confirmed defects** and raised the following concerns. Its original text and raw output are retained locally, with this reconciliation kept separately.

1. **Non-cancellation failure across languages: behavior confirmed, no established contract violation.** A failed language retains its old output. Other independently admitted languages can finish all their queued windows and publish before the stage reports an error. This differs from the immediately preceding serial implementation; it is not global fail-fast cancellation. SPEC-0001 §4 requires preservation and guarded collection publication but does not establish a global all-language rollback policy. The new actual API/runner regression injects a non-retryable HTTP 400 into French while Spanish has pending windows: the 70 protected French entries and their previous version remain identical; all three Spanish windows finish within concurrency two and publish exactly one 120-entry version; the stage waits for them, reports error, and never emits `step-complete`. Progress is `0/4 → 1/4 → 2/4 → 3/4`. The changed API integration file passes **7 tests**. No new global cancellation policy was introduced.
2. **Opening-wave ramp: confirmed scheduling difference, unmeasured high-concurrency risk retained for human review.** The pre-regression flat API batch loop at `ff64067017d0e8f965000dd833f455cb41c251b4` used the existing helper's 100 ms opening-wave ramp. The current inner batch pool has no ramp; API language admission explicitly uses `rampMs: 0` so all language totals are registered promptly. The shared semaphore caps concurrency but does not stagger connections. Both callers still pass their existing optional `rate_limit` limiter into the LLM model, and cache misses acquire it before provider calls. That limiter starts with a full token bucket, so it is not a replacement for TLS startup staggering. The real-provider run demonstrated concurrency two only, not the default 32. No connection-reset failure was reproduced here; no paid benchmark or speculative throttle was added. Alexey should assess this explicit residual risk before merge.
3. **Progress after failure: expected computation reporting while draining.** The corrected unit-test citation is `packages/pipeline/src/__tests__/catalog-translation-concurrency.test.ts:53–78`, not line 482 in the reviewer output. The new runner case also demonstrates that continuing progress never becomes a success event for the failed stage.

The reviewer correctly limits CLI evidence to its isolated Translate executor/DAG fixture; it does not certify existing-book CLI resume or add API-style publication guards to that runner. Cancellation transport fixtures deliberately ignore abort while pending to verify draining; real transports can abort sooner. These limits remain explicit.

The independent **`claude-fable-5-1`** review of the same candidate also found **no confirmed production defect**. Its system and assistant-message model identifiers both match the requested full identifier, and its result completed successfully. Neither review had tool permission denials. Fable independently raised the sibling-language failure/cost observation; the existing target-conflict integration case now also asserts that a changed French target retains its new manual version while Spanish publishes one complete version. A source change rejects both languages. Both conflict cases pass after that assertion was added.

Fable's other observations remain explicit limits: if a language throws before its initial total callback, aggregate progress can remain absent while the failing run drains; a request holds its shared slot over retry/backoff, preserving the bound but potentially lowering throughput; and the real-provider run has only one window per language. The early-total case is a source-traced hypothesis, not a reproduced ordinary app-run defect. None justifies a new progress, throttling or global cancellation feature in this regression. The coordinator separately verified the candidate head and real-provider model telemetry, addressing the reviewers' inability to check Git or perform the live run themselves. Subsequent local changes are tests and documentation only, so the reviewed production code and real-provider evidence remain unchanged.

## Limits and review gates

- This smaller real book has one window per language. It demonstrates real shared concurrency and live progress; within-language multi-window concurrency, retry/split behavior, cancellation, stale-source rejection and manual/unknown translation preservation are exercised by the controlled regression suites, not this successful real-provider run.
- This book had no prior translation versions or manual translation entries. The real run proves retention of existing book history, not live-provider replacement/restore behavior.
- No claim about the reported 102-page book, measured speedup versus the old implementation, linguistic acceptance, browser/Electron interaction, export, or release builds.
- Both requested Claude Code reviews are complete and advisory, with actual model identities verified above. No duplicate consultation or model substitution was started. Agent reviews do not constitute human approval.
- Alexey (`@rechkunov`) is the required technical reviewer. Agent checks do not replace his review. No merge, self-approval or release action was performed.
- Kemal's later publication hold controls all further remote mutations. The real-run evidence, extra tests and revised PR body remain local until that hold is lifted.
