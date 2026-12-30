# SPEC-0011 C4 — Add Book's PDF reading resolves global and bundled prompts without a book: evidence and residuals (2026-12-30)

Local evidence for one bounded C4 unit of [#1367](https://github.com/unicef/adt-studio/issues/1367),
on develop `8b5d6805a`. It is the recommendation half of the setup requirement. The chat half is
recorded in [spec-0011-c4-setup-chat-prompt-root-2026-12-30.md](spec-0011-c4-setup-chat-prompt-root-2026-12-30.md).
SPEC-0011 requires that "pre-book setup uses global + bundled roots; only an owned book
contributes a book root", with transport captures from actual entry points that include setup. No
AC is closed. Legacy precedence only; D stays disabled. This is evidence only: no production code
changes.

## What the source does

`POST /api/setup-recommendation` (`apps/api/src/routes/setup-recommendation.ts`) takes its model
from `ADT_SETUP_RECOMMENDER_MODEL`, else the config's `default_model`, else the built-in default.
It builds a prompt engine over the supplied shared prompts root alone and caches answers in
`<BOOKS_DIR>/.cache/setup-recommender`. It profiles and renders the PDF, then runs both readings
(page labels and questions) through that model. No book is created.

Before this change, no test reached the provider through this route. The route tests replace
`recommendSetup`, and the reading tests use a fake model with their own prompt engine.

## Test

`apps/api/src/routes/setup-recommendation-prompt-parity.test.ts` posts a synthetic 4-page blank PDF
to the actual route in-process through Hono. Real: PDF profiling and page rendering,
`recommendSetup` and both readings, the prompt engine, and the LLM client, cache and rendering.
Isolated: only the provider transport (an offline stub that records the model and the bytes sent).
The route has no separate credential check. No paid provider, real PDF, real book or secret is used.

`ADT_SETUP_RECOMMENDER_MODEL` is set to a model different from the config's `default_model`. The
supplied root is a copy of the bundled templates. It has global edits (a version file plus
`.current`, as the API writes them) of the questions prompt for that model's variant and for the
base template. It has no edit of the page-labels prompt.

One case. The response is 200 and there are two provider calls, both with the
`ADT_SETUP_RECOMMENDER_MODEL` model:

- the questions call sends the global variant edit, not the base edit;
- the page-labels call sends the bundled template.

The test also writes decoy edits under a spied working directory and asserts that no call sends
them. That assertion proves nothing: this route passes its root to the prompt engine without
resolving it, and file reads use the real working directory, so the decoy is never readable. The
test does not show that a decoy in the working directory would be ignored.

Afterwards the books directory holds only the shared setup cache, which has entries, so no book
state is created.

## Results

| Check | Result |
|---|---|
| New test | 1 passed |
| Discrimination check (throwaway copy giving the route the relative root `prompts`, which resolved to the repository's bundled prompts) | 1 failed: the questions call carried the bundled text without the supplied root's variant edit. This shows the result depends on the supplied root's edit, not only on the bundled templates. It does not show that a decoy is reachable |
| Strict compile (`strict`, `noEmit`, explicit file list: the test and `setup-recommendation.ts`) | exit 0 |
| Setup regressions, API: `setup-recommendation`, `setup-chat`, `setup-chat-prompt-parity`, plus this test | 4 files, 36 tests passed |
| Setup regressions, pipeline: `setup-recommender-prompts`, `setup-recommender-run` | 2 files, 9 tests passed |

## Residuals

- The fallback when `ADT_SETUP_RECOMMENDER_MODEL` is unset (to `default_model`, then the built-in
  default) is not tested. It is read from the source only.
- Whether a prompt edit in the working directory could reach this route is not tested.
- The route is called in-process. Not covered: a request through the API server's own
  `PROMPTS_DIR` and `CONFIG_PATH` derivation, Studio, or a real provider.
- Not checked: the content of the call log kept for the book and the effective-content cache key.
- This does not adopt the frozen captured-input producer, enable namespace mode or activate D.
- C4, C1–C6 and D remain open.
