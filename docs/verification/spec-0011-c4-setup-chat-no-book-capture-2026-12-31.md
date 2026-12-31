# SPEC-0011 C4: the Add Book assistant's chat captures its prompt input without a book (2026-12-31)

This note records local evidence for one bounded C4 unit of [#1367](https://github.com/unicef/adt-studio/issues/1367).
The base is develop `31c0d27f6`.

SPEC-0011 says that "pre-book setup uses global + bundled roots; only an owned book contributes a
book root". It also requires that calls already in flight keep the bytes they captured. Before this
change, the shared frozen-input producer (`captureTaskPromptInput`) required a book root, so the
setup chat could not use it. It rendered through a live prompt engine instead.

This change adds an explicit no-book request shape, and the chat now captures one frozen input per
question. It uses legacy precedence only. D stays disabled. No AC is closed.

## What changed

- **Schema** (`packages/types/src/prompt-inputs.ts`).
  - A new setup task, `"setup-chat"`, joins the task union. Its value is the chat's existing
    call-log step identity (`SETUP_CHAT_LOG_STEP`). It is not a step.
  - `roots.book` may be an explicit `null`. Omitting it is still rejected.
  - Two refinements tie these together:
    - `book: null` is valid exactly when the task is a setup task. Every other task still requires
      a book root.
    - A request without a book root must use legacy precedence.
- **Producer** (`packages/llm/src/prompt-inputs.ts`).
  - With no book root, capture runs over the prompts root alone, under the existing legacy
    precedence.
  - The record carries:
    - namespace status `no-book-root`, an existing status;
    - selection tier `prompts-dir`;
    - both book observations `not-observed`;
    - a null projection.
  - No book root is fabricated, and no book path is read.
  - Requests with a book root are unchanged, including the revision formula. A `null` book reaching
    a namespace-only path raises `PromptInputRequestError`. The schema refinement already rejects
    that case first.
  - `sourceId` keeps the resolver's `<rootIndex>:<relpath>` form. With no book root, the prompts
    root is index `0`, so a `sourceId` alone does not imply a tier. The record's `tier` does.
    `prompt.ts` is unchanged.
- **Setup chat** (`apps/api/src/routes/setup-chat.ts`).
  - Model construction now calls `captureTaskPromptInput` once per question, with:
    - task `SETUP_CHAT_LOG_STEP`;
    - the effective setup model, with source `own` when `setup_assistant_model` is set and
      `default` otherwise;
    - `roots: { book: null, prompts }`;
    - legacy precedence.
  - The model renders the frozen engine. A retry within the question sends the captured bytes, and
    the next question captures again.

### Error path (compatibility)

`makeModel` already runs inside the route's `try`. A capture error therefore follows the existing
failure path:
1. The question ends as `failed`, so it is given back.
2. The route returns `502 { error: formatProviderError(err) }`, which falls back to the error's
   message.
3. No provider call is made.

Before this change, a missing prompt surfaced from the live engine during the first render. That
was also before any provider call, inside the same `try`. The status and the give-back are the
same. One message text changes:

| Case | Before | After |
|---|---|---|
| Missing prompt | `Prompt template not found: setup_look_chat` | `Prompt not found: setup_look_chat` |
| Unreadable prompt | (none) | `Prompt setup_look_chat could not be read. Fix or restore the saved prompt, then retry.` |

There is no new UX policy. This path was checked by reading the source, not by a test.

## Tests

- **Producer** (`packages/llm/src/__tests__/prompt-inputs.test.ts`): three cases.
  - Capture uses the prompts root alone. A file in a would-be book directory is ignored, and the
    record claims no book evidence (status, tier, observations, projection). A global base edit wins
    under legacy precedence when the model has no variant.
  - Frozen bytes still render after a later edit, and a fresh capture sees that edit with a
    different revision.
  - A request without a book root is admitted only for a setup task under legacy precedence. Each
    of these is rejected before any filesystem access:
    - a step task with `book: null`;
    - a setup task with a book root;
    - an omitted book root;
    - namespace precedence.
- **Route** (`apps/api/src/routes/setup-chat-prompt-parity.test.ts`): the existing in-process Hono
  fixture now also records the real producer's captures.
  - The first landed case asserts one capture per question, with its model source and tier.
  - A new case covers retries and recapture:
    1. Question 1's first provider reply is invalid, and during that call a newer global version is
       written. The question makes two provider calls but only one capture, and both calls carry
       the first version's bytes.
    2. Question 2 captures again, with the new version and a different revision, and sends only the
       new bytes.
  - The books directory holds only the shared setup cache throughout.

The provider is an offline stub. No paid provider, real PDF, real book or secret was used.

## Results

| Check | Result |
|---|---|
| Baseline probes on base (first audit) | 3 passed. They assert that base rejects a request without a book root and rejects `book: null`. These are expected rejections, not runtime bugs. |
| Producer tests | 22 passed (19 existing + 3 new) |
| Route fixture, with the change | 4 passed |
| Route fixture against the base route (throwaway swap, restored and hash-checked) | 2 failed: no capture was recorded. The 2 cases without capture assertions passed. |
| Strict compile (`strict`, `noEmit`, explicit list: both prompt-inputs files, the producer test, `setup-chat.ts`, the route fixture) | exit 0 |
| `tsc --build` of types, llm, pipeline, agents and api | exit 0 |
| Consumer regressions, packages project (llm prompt-inputs; agents render-strategy provenance; pipeline sectioning parity, easy-read, glossary evidence, quiz, toc) | 9 files, 107 tests passed |
| Consumer regressions, api project (setup-chat parity, setup-chat, prompts, glossary prompt-inputs integration, glossary, pages) | 6 files, 247 tests passed |
| `git diff --check` | clean |

Retry stability was already present on base. The LLM client renders once per `generateObject`, and
its retries reuse that render. The new route case discriminates on the capture, not on the retry
bytes alone. A first version that asserted only the bytes also passed on base, and it was replaced.

## Residuals

- The setup recommendation route (`POST /api/setup-recommendation`) still renders through a live
  engine. It does not adopt the producer.
- Not done: whole-run freezing, namespace mode for setup, D, and persisting the captured record.
  The record is built but not stored.
- Not checked:
  - the inspectable call log's content;
  - the effective-content cache key;
  - a request through the API server's own `PROMPTS_DIR`/`CONFIG_PATH` derivation;
  - Studio or the desktop app;
  - a real provider;
  - Windows path behaviour.
- The full test suite and `pnpm typecheck` were not run.
- C4, C1–C6 and D remain open.
