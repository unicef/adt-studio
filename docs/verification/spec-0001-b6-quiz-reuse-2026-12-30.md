# SPEC-0001 B6 (#1205) — Quiz group reuse — 2026-12-30

Change evidence for the Quiz consumer of the
[B6 generator reuse amendment](../specs/SPEC-0001-per-section-staleness.md#1205-b6-amendment)
and its [SPEC-0002 reconciliation](../specs/SPEC-0002-manual-edit-preservation.md#1205-b6-reconciliation).
Base `b7850fa7e` (TOC consumer merged). This change ticks no checkbox and does not move SPEC-0001
to `verified`. Glossary, TOC, page gathering, batching, eligibility filtering and reading order
are untouched.

## Units and decisions

A unit is one `batchPages` batch, formed before protected filtering, exactly as the generator
forms it. Each run decides every unit from one prepared read (`prepareQuizRun`) of the selected
quiz version:

1. **protected**: its complete page set equals a manual or unknown-authorship quiz's
   `pageIds` (SPEC-0002 Decision 8, unchanged, decided before any receipt is read);
2. **reuse**: exactly one valid receipt names the group, and its recipe equals the current one;
3. **work**: anything else, including zero valid receipts, several valid receipts naming
   different quizzes, a missing prompt capture or an unidentifiable backend.

A receipt is valid when its `quizId` is a current `ai` quiz, its stored `content` digest equals
that quiz's content, and its captured ordered `group` equals the unit's group. Position,
recency and `pageIds` never select a quiz. The quiz of the single valid receipt is the group's
**evidenced quiz**.

Only work units are sent to the model (`generateAllQuizzes` gained an optional `batches`
input; omitted, it batches and filters as before). The generator returns exactly one quiz per
batch or throws, so there is no model-returned empty group.

## Evidence storage

| Record | Identity and value |
|---|---|
| `quiz-generation-evidence`, item `quizId` | `QuizGroupEvidence { version: 1, kind: "group", quizId, group, content, recipe }` |
| `quiz-generation-evidence`, item `empty` | `QuizEmptyEvidence { version: 1, kind: "empty", quizVersion, recipe }`: one book-level item; `quizVersion` is the version its publication wrote |

Both are strict Zod schemas in `packages/types/src/quiz.ts`, kept in ordinary versioned
`node_data` with no schema migration. `content` is the digest of every quiz field except
`quizIndex` (a normalized position). IDs are never reused, so one receipt per `quizId` is
enough.

Receipts are written only by a successful ordinary publication, in the same C1 publication
transaction as the quiz version: one per newly generated `ai` quiz of a work unit with a
non-null recipe, and the empty receipt when the run had no unit. GET, PUT, restore, Keep,
Add Quiz (both placements, including Replace on a batch-equal group) and request-cache hits
write none.

## Recipe (`packages/pipeline/src/quiz-generation-evidence.ts`)

Per unit, `quizGroupRecipe` digests:

- the definition version and the ordered group;
- membership settings: `pages_per_quiz` and the quiz section types;
- the request: language context, the page texts as the generator collects them, language,
  prompt name, retry limit;
- the SPEC-0011 captured prompt identity (`captureQuizPromptInput` → `captureTaskPromptInput`,
  task `quiz_generation`, legacy precedence: name, prompt model, resolved name, content
  sha256, closure digest). The run renders exactly these bytes: the captured engine is
  passed to the model, and the step no longer creates a live prompt engine;
- the model id and `fingerprintStructuredTextRequest(…, { schema: quizLLMSchema },
  { timeout: false })`, the same projection TOC uses.

Not compared: timeouts, `quizIndex`, `generatedAt`. The prompt is captured only when at least
one unit is unprotected; a capture failure fails the run before any provider call. An
unresolvable backend gives a null recipe: the unit is work and writes no receipt.

The empty recipe is the definition version and an empty group list. With no group, the
generator makes no request and reads no prompt, model or setting (B6.3 consumed inputs).

## Outcomes and publication

- **All units reused or protected:** no content version and no provider call.
  `retainQuizRun` runs one transaction. It applies the caller's version guard (the API's
  edit-version check), rechecks every reused binding and the C1 source receipt, and then
  applies quiz's B6.6 C1 rule: the baseline is recorded only when there is no protected group,
  and written only when the stored state differs. A protected-only no-op keeps today's C1
  behaviour and writes no receipt.
- **Any work:** after generation, one `publishSourceGeneration` transaction runs the version
  guard, rechecks reused bindings, saves through `saveQuizOutput(…, "replace", retention)` and
  writes receipts. Failure, a changed source or a changed selected version publishes nothing
  and keeps the prior output and evidence.
- **Retention:** every current `ai` quiz is kept byte-for-byte except a work unit's evidenced
  quiz. Kept quizzes are reused quizzes and extras: Add Quiz results, legacy quizzes without a
  receipt, an AI alternative beside a protected quiz, and a quiz whose receipt became invalid.
  The retired quiz stays in history. Regenerated quizzes get fresh IDs from the existing
  history-wide allocator, so no retired ID becomes current. Extras get no stamping or
  relabelling.
- **Page insertion or removal** shifts later groups (existing batching). The former quizzes of
  those groups no longer match a current group, so they are no group's evidenced quiz and stay
  active beside the regenerated quizzes until the author deletes or replaces them (B6.5 items 5
  and 12; B6.7).
- **Order** (mixed publication): walk the current active order. Keep each protected, reused or
  extra quiz in place. Replace each retiring evidenced quiz in place by its group's new quiz.
  Append quizzes for groups with no evidenced quiz. Then apply the existing stable `afterPageId`
  page-order sort. A new quiz therefore lands after quizzes already anchored on its page. This
  is regressed in a shared-anchor case (Add-after quiz on the same page as a regenerated group).
- **No eligible page (empty):** nothing is generated and no group regenerates, so every
  current quiz is kept (before this change, AI quizzes were dropped). The publication appends
  the book-level empty receipt: the empty recipe and, as proof of that actual publication, the
  quiz version it wrote. A later empty run reuses it, with no version or evidence write, when
  the receipt's recipe matches, its named version exists in history with output, and a quiz
  version is selected. The receipt is not bound to the selected version, so an author Save
  (PUT) or a restore keeps reuse. An invalidated (absent) selection is never certified by it
  and is published once more. Retained AI extras and protected quizzes do not affect it: an
  empty unit set regenerates and retires nothing. A legacy empty or no-eligible-page set with
  no receipt is published once, with no model call, and is reused from then on.
- **Unresolvable current IDs** (duplicate or invalid quiz or option IDs): `prepareQuizRun`
  lets the existing `withResolvedQuizIds` throw its typed `QuizIdentityError`, before any prompt
  read, provider call or write. The step fails through the existing step-error path, as GET and
  PUT already refuse such sets. Every quiz (extras, manual, unknown), version and receipt stays
  as stored; nothing is repaired, stamped or retired. Previously this path regenerated and
  dropped non-protected quizzes.

`saveQuizOutput` without the new optional `retention` argument behaves exactly as before.
Generate-one (Add after, Replace) is unchanged and writes no receipt.

## Runners

`runQuizzesStep` (API) and the DAG `quiz-generation` executor use the same helpers. Like TOC,
the DAG has no selected-version guard and runs only on a fresh book (`runFullPipeline` still
refuses existing books), so its reuse branch is reached in tests only by stubbing extraction
admission and the scheduler. No CLI reopen, preservation or resume guarantee is added.
Frozen inputs follow the existing admitted snapshot: global prompt or config changes during a
run are not seen by that run, and the next run's recipe differs.

## Commands (Node 24.13.0, pnpm 10.32.1, offline frozen install in this checkout)

```
pnpm tsc --build                                                         # exit 0
npx vitest run --no-file-parallelism \
  apps/api/src/routes/quiz-generation-reuse.test.ts                     # 23 passed
npx vitest run --no-file-parallelism \
  packages/pipeline/src/__tests__/quiz-generation-evidence.test.ts      # 9 passed
npx vitest run --no-file-parallelism <7 focused files, listed below>    # 7 files, 182 passed
npx tsc -p <temp config listing the 4 new/changed test files>           # 0 errors in the 2 new files; the 2 re-scoped files
                                                                         # keep their 10 base diagnostics (same lines as base;
                                                                         # not a strict-clean claim for those files)
```

Focused correction set: `quiz-generation-reuse`, `quiz-identity-regressions`,
`manual-edit-survival`, `quiz-id-lifecycle`, `quizzes` (API), and `quiz-generation-evidence`,
`quiz-generation` (pipeline). The wider 15-file set below passed 283/283 on the first candidate
and was not rerun after the corrections.

Affected set: `quiz-identity-regressions`, `manual-edit-survival`, `quiz-id-lifecycle`, `quizzes`,
`quiz-target-scope.integration`, `quiz-generation-reuse`, `toc-generation-reuse`,
`authorship-boundaries`, `source-generation.integration` (API), and `quiz-generation`,
`quiz-generation-evidence`, `dag`, `source-generation-state`, `cli-authorship`,
`content-id-reservation.integration` (pipeline).

Before the change, the first AC-29 and Add-after cases failed: the unchanged rerun made a
second set of provider calls, and the Add-after quiz was dropped. Before the corrections, the
new corrupt-identity case failed (the run completed instead of refusing) and the PUT/restore
empty case failed (versions 3, evidence 2 instead of 2 and 1); both pass after them. The
cancellation case passed before and after: the abort check in the existing publication guard
already stopped it. On the initial 21-case candidate, dropping the recipe comparison
failed 10 route cases; restoring it passed all 21. The correction added two route cases.

**Re-scoped existing tests.** Their old expectations encoded the regeneration churn that the
approved amendment removes. Only those expectations changed:

- `manual-edit-survival` AC-4: the repeated-rerun case now expects the first run to generate
  only the unprotected group, and the second run to make zero calls with an identical GET. The
  AI neighbour beside a protected quiz is kept unchanged, including after a no-eligible-page
  run.
- `quiz-identity-regressions`: fresh-ID-on-rerun and rollback cases clear the evidence node
  first, so they still prove fresh allocation without usable evidence. The no-eligible-page
  case expects one empty publication that keeps the AI quiz. The audio case expects reuse. The
  old "can regenerate corrupt imported identities" case is replaced by a refusal case (a manual
  quiz, a clean extra and a duplicated AI pair): the run throws the identity error, with zero
  provider calls and unchanged history and no evidence.
- `quiz-generation-reuse` AC-36: the legacy-empty step now starts from a book with no empty
  receipt, since an existing receipt correctly keeps reuse across a new selected version.

## Acceptance coverage (Quiz parts only)

| Criterion | Covered by |
|---|---|
| AC-29 | unchanged rerun: 0 calls, 0 versions, quiz and option IDs and order identical, C1 current, LLM log rows only for real calls. Catalog keys derive from those IDs and are not separately asserted |
| AC-30 | prompt bytes, model, retry limit, language and section types regenerate; an equal-value config and a timeout-only change do not; recipe unit test covers page text and backend |
| AC-31 | a text change on one page regenerates only its group, with a never-used ID; an eligible page inserted before group k regenerates k and later only. Protected groups are unchanged (mixed case). Translation and recording files of reused AI quizzes are not separately asserted (their IDs are unchanged and no version is written) |
| AC-33 | PUT edit of one quiz plus reorder → next unchanged run makes 0 calls and 0 versions and PUT writes no evidence; on an evidenced empty book, a PUT adding a manual quiz → next run 0 calls, 0 versions, 0 evidence writes |
| AC-36 (quiz) | legacy empty published once (no call), then reused; reuse survives a PUT and an HTTP restore; an invalidated selection is published again; one eligible page regenerates |
| AC-37 | legacy AI quizzes without receipts regenerate beside, stay as extras, then reuse; GET, PUT, Add (both placements) and version selection write no evidence |
| AC-38 (partial) | the HTTP restore route (empty case) and a storage selection (group case) write no evidence, and reuse then follows only the binding; cancellation through `POST /stages/cancel` during a deferred model call keeps output, evidence and history, and the next run regenerates only the changed group; a failing run guard stops both retain and publication before any write (unit); failure keeps output and evidence; a source change during the call publishes nothing; Keep writes no evidence and does not certify. Not covered: non-source input changes mid-run (frozen admitted snapshot) |
| AC-39 (quiz) | `quizzes.test.ts` (SPEC-0002 AC-16 quiz half, generate-one Replace) passes unchanged; no new control, route or string |
| AC-40 (quiz) | DAG-written receipts accepted by the API run and the reverse; LLM log shows exactly the real calls |
| AC-41 | single receipt selects only its quiz beside an equal-`pageIds` extra; two valid receipts or none fail closed; Add after (no batch) and Add Quiz → Replace write no evidence; extras kept in all-reuse and mixed runs; a group whose evidenced quiz was replaced is generated beside it |

## Limits and remaining work

- Every criterion stays unchecked. The Glossary parts (AC-32, 34, 35, 42, and the glossary halves
  of the others) are open.
- Membership shift keeps former quizzes active beside regenerated ones (see above), as approved.
- A book with unresolvable current quiz identities cannot run Quizzes until its data is fixed
  outside this change; no repair is offered.
- No real provider, real book, packaged desktop run or full suite.
- CI and the implementation PR number are pending.
