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
  quiz and an obsolete evidenced quiz (below). Kept quizzes are reused quizzes and extras: Add
  Quiz results, legacy quizzes without a receipt, an AI alternative beside a protected quiz, an
  edited quiz and a quiz whose receipt became invalid or is ambiguous. A retired quiz stays in
  history. Regenerated quizzes get fresh IDs from the existing
  history-wide allocator, so no retired ID becomes current. Extras get no stamping or
  relabelling.
- **Obsolete evidenced quizzes** (B6.5 item 12, amended after review of #1534): a current `ai`
  quiz whose single valid receipt (content digest matches) names a captured group that is no
  current batch retires to history with no successor. Page insertion, removal or pruning and a
  `pages_per_quiz` or section-type change shift the groups (existing batching), so the former
  quizzes retire and the changed or new groups regenerate with fresh IDs. A protected batch is still a current batch,
  so its AI alternative is not obsolete. Two valid receipts for one captured group, an edited
  quiz or a quiz without a receipt never authorize retirement. A former receipt certifies only
  a current quiz, so a retired ID is not made current again when its group returns. A run
  whose only change is such a retirement (the remaining batches unchanged, as when a page of
  one-page groups is pruned) publishes once through the same no-generation publication path,
  with no provider call and no group receipt; when no group remains, that publication appends
  the empty receipt (AC-36), even if an earlier valid one exists. Publication rechecks each
  retirement's receipt (B6.5 items 5, 10 and 12; B6.7).
- **Order** (mixed publication): walk the current active order. Keep each protected, reused or
  extra quiz in place. Replace each retiring evidenced quiz in place by its group's new quiz.
  Append quizzes for groups with no evidenced quiz. Then apply the existing stable `afterPageId`
  page-order sort. A new quiz therefore lands after quizzes already anchored on its page. This
  is regressed in a shared-anchor case (Add-after quiz on the same page as a regenerated group).
- **No eligible page (empty):** nothing is generated and no group regenerates, so every
  current quiz is kept except obsolete evidenced quizzes, which retire because no group is a
  current batch (before this change, all AI quizzes were dropped). The publication appends
  the book-level empty receipt: the empty recipe and, as proof of that actual publication, the
  quiz version it wrote. A later empty run reuses it, with no version or evidence write, when
  the receipt's recipe matches, its named version exists in history with output, and a quiz
  version is selected. The receipt is not bound to the selected version, so an author Save
  (PUT) or a restore keeps reuse. An invalidated (absent) selection is never certified by it
  and is published once more. Retained AI extras and protected quizzes do not affect it: an
  empty unit set regenerates nothing (obsolete evidenced quizzes still retire, as in any run). A legacy empty or no-eligible-page set with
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
Inputs follow operation admission (SPEC-0001 B6.5 item 10) in both runners: global prompt,
model or config saves during an operation are not seen by it, its receipt names the admitted
inputs, and the next operation's recipe differs. The DAG quiz, glossary and TOC executors read
their configuration at their own step, not once for the pipeline. No snapshot spans a
multi-stage run.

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
  AI neighbour beside a protected quiz is kept unchanged. After a no-eligible-page run the
  protected, unknown and receipt-less quizzes are kept and the evidenced `qz004` retires (B1
  re-scope, below).
- `quiz-identity-regressions`: fresh-ID-on-rerun and rollback cases clear the evidence node
  first, so they still prove fresh allocation without usable evidence. The no-eligible-page
  case expects one empty publication that keeps the AI quiz. The audio case expects reuse. The
  old "can regenerate corrupt imported identities" case is replaced by a refusal case (a manual
  quiz, a clean extra and a duplicated AI pair): the run throws the identity error, with zero
  provider calls and unchanged history and no evidence.
- `quiz-generation-reuse` AC-36: the legacy-empty step now starts from a book with no empty
  receipt, since an existing receipt correctly keeps reuse across a new selected version.

## Obsolete evidenced retirement (review of #1534, item B1)

Integrated on `develop` 30a33a259 (merge commit, no rebase). Same Node and pnpm.

```
pnpm tsc --build                                                         # exit 0
npx vitest run --no-file-parallelism <5 files: quiz-generation-reuse, quiz-identity-regressions,
  manual-edit-survival (API), quiz-generation-evidence, quiz-generation (pipeline)>
                                                                         # baseline before change: 161 passed
                                                                         # after: 168 passed
npx vitest run --no-file-parallelism \
  apps/api/src/routes/toc-generation-reuse.test.ts \
  apps/api/src/routes/glossary-generation-reuse.test.ts                 # 45 passed (shared helpers unaffected)
npx tsc -p <temp config listing the 3 changed test files>               # same diagnostic count as the merge base
                                                                         # for each file (route 12, manual-edit-survival
                                                                         # 107, unit 0); none on new lines
```

Before the change, 4 new route cases and 1 new unit case failed: with 6 eligible pages,
`pages_per_quiz` 2→3 left 5 active quizzes instead of 2; pruning one of 4 single-page groups
wrote no version; the DAG prune case likewise. After it, `pages_per_quiz` 2→3→2→4 gives 3, 2, 3
and 2 active ordinary quizzes, each with an ID never used before, and the prior quizzes are in
history; the prune case retires the obsolete quiz with no provider call and one version, keeps
the other quizzes byte-for-byte (only `quizIndex` renumbers), writes no evidence (groups remain,
so no empty receipt) and leaves C1 current; a repeated run then makes no call and writes no
version. Controls keep a manual edit, an Add-after quiz and a receipt-less AI quiz through the
membership change; unit cases keep edited, unknown, manual, receipt-less and ambiguous (two
valid receipts) quizzes and do not treat a protected batch's group as obsolete. Making the rule accept several valid receipts
failed the ambiguous control; the source was then restored byte-for-byte.

Re-scoped: the existing AC-31 insert case (the former quiz of the shifted group now retires)
and the `manual-edit-survival` no-eligible-page step (the evidenced `qz004` now retires; the
protected, unknown and receipt-less quizzes stay).

## Reused-quiz asset binding (AC-29, AC-31)

Acceptance addition: [#1540](https://github.com/unicef/adt-studio/pull/1540).

One route case in `quiz-generation-reuse.test.ts` ("a reused evidenced AI quiz keeps its catalog
keys, stored translation and recording through unchanged and mixed runs") runs on `develop`
`cc8debaee`. It uses the same real run route and offline adapter as the other cases.

- **Setup.** Two single-page groups generate evidenced AI quizzes `qz001` and `qz002`. The real
  `buildTextCatalog` gives the keys for `qz001`: `qz001_que`, then `qz001_o0` to `qz001_o2`, each
  with its `_exp` explanation. Through existing storage interfaces the test adds:
  - two `text-catalog-translation` `fr` versions, the second with a row for every key;
  - a manual `tts` `en` entry for `qz001_que`;
  - the recording file `audio/en/qz001_que.mp3`.

  The quiz itself is not touched, so it stays `ai` and evidenced.
- **Unchanged run.** No provider call, no quiz version, and the evidence rows are identical. The
  catalog subset for `qz001`, the translation and speech versions (current and history) and the
  recording bytes are all unchanged.
- **Mixed run (page 2 text change).** Exactly one call, for `pg002`, and the active IDs become
  `qz001`, `qz003`. `qz001` is unchanged and is in a new version. The earlier receipts stay
  as prefixes of their item histories, one receipt is added, and `qz002` remains in history.
  Only the reused subset of the catalog is compared exactly:
  - the `qz001` keys are identical;
  - `qz002` keys are absent;
  - `qz003` keys are present.

  The translation and speech rows and the recording bytes are unchanged, and every translated
  or recorded key is still an active catalog key.

This is new coverage of existing behaviour, and it passed when first run. A temporary
mutation of the built `packages/pipeline/dist/quiz-generation-evidence.js` set `reuse` to
false. Under it, the case failed on the call count. A temporary copy without the call,
version and evidence assertions then failed on the reused catalog keys (expected the `qz001`
keys, got none). The dist file was restored (same SHA-256) and the copy deleted.

```
pnpm install --offline --frozen-lockfile                                 # exit 0
pnpm tsc --build                                                         # exit 0
npx vitest run --no-file-parallelism \
  apps/api/src/routes/quiz-generation-reuse.test.ts                     # before: 27 passed; after: 28 passed
npx tsc -p <temp config listing only this test file; base copy from cc8debaee>
                                                                         # 12 diagnostics, codes, columns and
                                                                         # messages identical to base; none in
                                                                         # the added lines (not a strict-clean claim)
```

## Acceptance coverage (Quiz parts only)

| Criterion | Covered by |
|---|---|
| AC-29 | unchanged rerun: 0 calls, 0 versions, quiz and option IDs and order identical, C1 current, LLM log rows only for real calls. For a reused evidenced AI quiz, its catalog keys and text from the real `buildTextCatalog`, stored translation rows (current and history), speech manifest (current and history) and recording bytes are unchanged (asset-binding case below) |
| AC-30 | prompt bytes, model, retry limit, language and section types regenerate; an equal-value config and a timeout-only change do not; recipe unit test covers page text and backend |
| AC-31 | a text change on one page regenerates only its group, with a never-used ID; an eligible page inserted before group k regenerates k and later only, and the former quiz whose group no longer exists retires to history. Protected groups are unchanged (mixed case). In a mixed run (asset-binding case below), the reused group keeps its catalog keys, translation rows, speech manifest and recording bytes, all still bound to active catalog keys, while the regenerated neighbour gets new keys |
| AC-33 | PUT edit of one quiz plus reorder → next unchanged run makes 0 calls and 0 versions and PUT writes no evidence; on an evidenced empty book, a PUT adding a manual quiz → next run 0 calls, 0 versions, 0 evidence writes |
| AC-36 (quiz) | legacy empty published once (no call), then reused; reuse survives a PUT and an HTTP restore; an invalidated selection is published again; one eligible page regenerates |
| AC-37 | legacy AI quizzes without receipts regenerate beside, stay as extras, then reuse; GET, PUT, Add (both placements) and version selection write no evidence |
| AC-38 | the HTTP restore route (empty case) and a storage selection (group case) write no evidence, and reuse then follows only the binding; cancellation through `POST /stages/cancel` during a deferred model call keeps output, evidence and history, and the next run regenerates only the changed group; a failing run guard stops both retain and publication before any write (unit); failure keeps output and evidence; a source change during the call publishes nothing; Keep writes no evidence and does not certify; operation admission (B6.5 item 10): during a deferred provider call a global prompt save (`PUT /prompts/quiz_generation`), a default-model save (`PUT /config/default-model`) and a retry-limit change in the global config leave the call's model, retry limit and rendered prompt on the admitted values, and the run publishes; the next requested run regenerates with the saved values, and a following unchanged run reuses (`AC-38 / B6.11: an admitted operation keeps its captured prompt, model and settings through global saves; the next requested run uses the saved inputs`). Other consumed settings and provider options are captured by the same configuration read but are not exercised mid-run. DAG: a default-model save (real route) and a retry-limit change made after pipeline admission and before the quiz operation (a scheduler-stub hook in place of an earlier operation) are used by that operation's request, and an API run on the same inputs reuses its receipt (`AC-38 / B6.5 item 10 (DAG): …`); red on the earlier base, where the executor used the pipeline-start configuration. |
| AC-39 (quiz) | `quizzes.test.ts` (SPEC-0002 AC-16 quiz half, generate-one Replace) passes unchanged; no new control, route or string |
| AC-40 (quiz) | DAG-written receipts accepted by the API run and the reverse; LLM log shows exactly the real calls |
| AC-41 | single receipt selects only its quiz beside an equal-`pageIds` extra; two valid receipts or none fail closed; Add after (no batch) and Add Quiz → Replace write no evidence; extras kept in all-reuse and mixed runs; a group whose evidenced quiz was replaced is generated beside it; obsolete evidenced quizzes retire (membership 2→3→2→4, prune with no call, DAG prune) while manual, Add-after, receipt-less, edited and ambiguous quizzes stay; a protected batch's group is not obsolete |

## Limits and remaining work

- Every criterion stays unchecked. The Glossary parts (AC-32, 34, 35, 42, and the glossary halves
  of the others) are covered by the Glossary consumer (#1538) and its own verification note, not
  here.
- Membership shift retires only obsolete evidenced quizzes (see above). Edited, Add Quiz,
  legacy and ambiguously evidenced quizzes from an earlier grouping stay active until the
  author deletes or replaces them.
- A book with unresolvable current quiz identities cannot run Quizzes until its data is fixed
  outside this change; no repair is offered.
- No real provider, real book, packaged desktop run or full suite.
- The Quiz consumer landed in #1534, after the TOC (#1529) and Glossary (#1538) consumers.
  This does not close #1205 or B6 as a whole.
- The asset-binding case covers one reused quiz, one translation language, one manual
  recording and synthetic stored rows. Translate and Speech are not run, and no
  provider-generated asset, other language, export or membership variant is covered.
- The human review's optional no-group empty-receipt controls are not part of the
  committed coverage.
