# SPEC-0011 C4 — the Add Book assistant's chat resolves global and bundled prompts without a book: evidence and residuals (2026-12-30)

Local evidence for one bounded C4 unit of [#1367](https://github.com/unicef/adt-studio/issues/1367),
on develop `519e68d74`. SPEC-0011 requires that "pre-book setup uses global + bundled roots; only
an owned book contributes a book root", with transport captures from actual entry points that
include setup. No AC is closed. Legacy precedence only; D stays disabled. This is evidence only:
no production code changes.

## What the source does

The chat route (`POST /api/setup-recommendation/:id/chat`, `apps/api/src/routes/setup-chat.ts`)
builds its model with a prompt engine over the supplied shared prompts root alone:
`createPromptEngine([path.resolve(promptsDir)])`. The model is `setup_assistant_model`, else
`default_model`, else the built-in default. The chat reads no book root and no book state. Under
legacy precedence within that root, a global edit of the model's variant comes first, then the
bundled variant, then a global edit of the base template, then the bundled base template.

Before this change, no test reached this path. The existing route tests replace the model, and the
recommendation tests replace the readings, so neither observed the model or the prompt bytes sent.

## Test

`apps/api/src/routes/setup-chat-prompt-parity.test.ts` calls the actual chat route in-process
through Hono. Real: the route, its model construction, the prompt engine, and the LLM client,
cache and rendering. Isolated: the credential check (replaced so no key is needed) and the
provider transport (an offline stub that records the model and the bytes sent). No paid provider,
real PDF, real book or secret is used.

The supplied root is a copy of the bundled templates, with global edits written as the API writes
them (a version file plus `.current`). The working directory has its own prompts with decoy edits.
The books directory starts empty.

- **Effective setup model with a variant edit.** `setup_assistant_model` differs from
  `default_model`, and the supplied root has global edits of both the variant and the base
  template. The provider receives the setup model and the variant edit. The base edit and the
  decoy are not sent.
- **No setup model.** With the same edits, the provider receives `default_model`, which has no
  variant edit, and the base edit.
- **No global edits.** The provider receives the bundled template text, and the decoy is not sent.

In every case there is one provider call and the response is 200. The books directory holds only
the shared setup cache afterwards, so no book state is created.

## Results

| Check | Result |
|---|---|
| New test | 3 passed |
| Discrimination check (throwaway copy giving the route a working-directory-relative root) | 3 failed: every case sent the decoy edit |
| Strict compile (`strict`, `noEmit`, explicit file list: the test and `setup-chat.ts`) | exit 0 |
| Setup regressions: `setup-chat`, `setup-recommendation`, plus this test | 3 files, 35 tests passed |

## Residuals

- The route is called in-process. Not covered: a request through the API server's own
  `PROMPTS_DIR` and `CONFIG_PATH` derivation, Studio, or a real provider.
- The setup recommendation route (`POST /api/setup-recommendation`) is not exercised at the
  transport, including `ADT_SETUP_RECOMMENDER_MODEL`. Its source also passes only the supplied root.
- Not checked: the inspectable call log's content and the effective-content cache key.
- This does not adopt the frozen captured-input producer, enable namespace mode or activate D.
- C4, C1–C6 and D remain open.
