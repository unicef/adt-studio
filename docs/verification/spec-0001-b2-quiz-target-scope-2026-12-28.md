# SPEC-0001 B2 / #1205 — quiz generate-one requested-scope route acceptance (2026-12-28)

Bounded acceptance evidence for **one route**, `POST /books/:label/quizzes/generate-one`, under
[#1205](https://github.com/unicef/adt-studio/issues/1205) (successor to
[#735](https://github.com/unicef/adt-studio/issues/735)). It adds one API test file and this note and
changes no application code. It does **not** complete B2 and does not close #1205.

- **Base:** `develop` at `b9229ae39`.
- **Added:** `apps/api/src/routes/quiz-target-scope.integration.test.ts` (4 cases) and this note.

## Criterion and bounds

- SPEC-0001 A2 decision **B2**: "Requested scope narrower than actual work requires truthful
  disclosure … broader capability/fallback work is later." The
  [A6 later-work ledger](../specs/SPEC-0001-per-section-staleness.md#a6-full-source-coverage-and-later-work-ledger)
  keeps broad all-stage adapters, selected-item scope and truthful fallback as later B2 work, and
  lists "Quizzes group context" among the stage capabilities still to be covered.
- #1205 acceptance: selected work changes only the intended outputs, and unaffected content and
  versions stay unchanged.

This note covers only what this route does today with a valid fixture. It does not define the
all-stage selection or fallback contract, disclosure wording, B6 generator reuse, B7 downstream
integration or any UI. #735's whole-stage fallback is not exercised: this route has no fallback.

## What the tests exercise

The tests send real HTTP requests through the Hono quiz routes to real book storage (SQLite) and run
the real `generateQuiz`. `generateQuiz` is wrapped with `vi.fn` only to record the batch it receives.
The provider's `generateObject` is a stub returning a fixed answer, so **no external provider is
called**. Fixture: pages `pg001`–`pg005`, each with Sectioning and a rendering; page-number order
matches storage order, so no reading-order semantics are asserted (open #777 changes that ordering).
Seeded quizzes: `qz001` (AI, at `pg001`), `qz002` (AI, at `pg003`), `qz003` (manual, at `pg005`).

| Case | Request | Asserted behavior |
|---|---|---|
| Requested pages, separate anchor (`after`) | `pageIds [pg003, pg002, pg003]`, `afterPageId pg001`; `pg004` unselected | One generator call; its batch is `[pg002, pg003]` (deduplicated, page order). The provider `page_texts` contain only those two pages and the context mentions neither `pg004` nor `pg001`. One new quiz `qz004` with `afterPageId pg001`, `pageIds [pg002, pg003]`, `source: ai`. `qz001`–`qz003` deep-equal their seeded form except `quizIndex` (renumbered `0..3`). `generatedAt`, `language` and `pagesPerQuiz` are retained. Exactly one book-level `quiz-generation` version is appended; prior version rows are deep-equal. `web-rendering`/`page-sectioning` version rows of all five pages are deep-equal. |
| `replace` at an anchor holding only an AI quiz | `pageIds [pg002]`, `afterPageId pg001`, no `replaceQuizIds` | Batch `[pg002]`. `qz001` is removed from current output and remains in history; the new quiz is `qz004`. `qz002` (on a page outside this request) and `qz003` are retained apart from `quizIndex`. One version is appended; prior rows and page node rows are deep-equal. |
| Narrowing: book page without a current render | `pageIds [pg002, pg003]`, `afterPageId pg005` (`after`); `pg002` is a book page whose current rendering is a JSON-null invalidation version (history retained) | Batch `[pg003]` only, and provider `page_texts` contain only `pg003`; no unselected page is substituted. The new quiz is stacked after `qz003` at `pg005`; existing quizzes are deep-equal. |
| No requested page with a current render | `pageIds [pg002]` after all renderings are invalidated | 400 before any `generateQuiz` or provider call; quiz history is unchanged. |

"Deep-equal" means the version rows returned by storage compare equal in payload and version
number. It is not a file-byte comparison of the database.

Protected (manual) replacement naming and an explicitly reset page are already covered by
`manual-edit-survival.test.ts` and `quiz-identity-regressions.test.ts`; they are not repeated here.

## Commands and results (final candidate)

Node 22.23.2, pnpm 10.32.1, `pnpm install --offline --frozen-lockfile` (exit 0).

| Command | Result |
|---|---|
| `vitest run --project api apps/api/src/routes/quiz-target-scope.integration.test.ts` | exit 0, 4/4 passed |
| `vitest run --project api apps/api/src/routes/quiz-identity-regressions.test.ts apps/api/src/routes/quizzes.test.ts apps/api/src/routes/quiz-id-lifecycle.test.ts apps/api/src/routes/manual-edit-survival.test.ts` | exit 0, 4 files, 121/121 passed |
| `tsc -p <temporary config extending the root tsconfig, including only the new test, strict, noEmit>` | exit 0, 0 errors (`apps/api` excludes `*.test.ts` from `tsc --build`) |
| `tsc --build` (the body of `pnpm typecheck`) | exit 0 |

The related suites and `tsc --build` ran on an earlier revision of the new test. Since then the
test has changed only in comments, titles, and the request of the narrowing case (the non-page id
was removed). The new test and its strict compile were re-run on the final candidate (exit 0, 4/4;
exit 0). The related suites do not import the new test file.

Not run: the full suite, real books, provider calls, a browser.

## Observed gaps (not changed here)

These need decisions from the owner of `apps/api/src/routes/quizzes.ts`; this note proposes no fix.

1. **Nonexistent placement anchor is accepted.** `afterPageId` is not checked against the book's
   pages. A temporary probe (not part of this candidate) sent `afterPageId: "pg-does-not-exist"` with
   the same stubbed provider: HTTP 200, one stubbed `generateObject` call, and the quiz was
   published with that anchor at `quizIndex 0`, because an unknown page sorts as page number 0. The
   ordering code is also changed by open #777.
2. **Unknown requested page ids are admitted.** `pageIds` are not checked against the book's
   pages. An earlier revision of this test requested `pg999` (not a book page) together with
   `pg002`/`pg003` and observed it silently dropped under HTTP 200. That is observed current
   behavior, not an approved contract; the case was removed and no case in this candidate requires
   it. The policy is owned separately, together with gap 1.
3. **Silent narrowing.** Requested pages without a current render (and, per gap 2, unknown ids)
   are dropped without being reported. The response shows the admitted set only through the new quiz's
   `pageIds`. Whether and how to disclose this is unsettled; the A6 ledger leaves selected-item
   scope and truthful fallback as later B2 work without specifying this route.
   The tests found **no widening** for the valid fixture above. Widening of a narrower request
   (actual work larger than requested) was not observed and is not separately tested.
4. **Eligibility differs from the stage run (source reading only).** This route does not apply the
   whole-stage batcher's `quizSectionTypes` or pruned-section eligibility. This may be intended for
   explicit selection; it is not shown to be a defect and is untested.
