# SPEC-0011 C (#1367): targeted quiz prompt capture: verification

**Scope:** `POST /books/:label/quizzes/generate-one` (Studio's "Add quiz") in `apps/api/src/routes/quizzes.ts`.

**Out of scope, unchanged:**
- the Quizzes stage, which already captures through `captureQuizPromptInput`;
- the quiz recipe and reuse evidence (SPEC-0001 B6);
- quiz identity, placement, protected-quiz and capacity rules;
- prompt resolution and capture, and prompt-input schemas.

## Contract
SPEC-0011 requires:
- one resolution algorithm, including targeted edits (L162);
- capture once at admission (L168);
- a corrupt or unstable required input fails only the affected operation, before any provider call (L220, M11).

C reports that failure as `PromptInputUnavailableError`, with code `PROMPT_INPUT_UNAVAILABLE`: 404 for `missing`, 409 for `unreadable`. The targeted glossary call already behaves this way.

The capture uses the existing `quiz_generation` task identity and prompt name (`quiz_generation.prompt`, otherwise `quiz_generation`), through the helper the stage already uses. No identity or schema is added.

## Behavior before this change
The route built a disk prompt engine over the book and prompts roots for each request.

Already correct, and unchanged:
- A book prompt saved through the prompt routes was sent.
- The request ran on `quiz_generation.model`.
- The LLM client resolves and renders the prompt once, before its retry loop, so retries already share one render.

The route is synchronous, so the request is its own admission. This change makes no claim about a race between admission and execution.

Not correct: a selected prompt with a literal include that no root provides failed during rendering as a generic 500 (`RenderError: ENOENT`). The provider was not called and the quiz history was not changed. Only the outcome was untyped.

## Change
- The route now calls `captureQuizPromptInput(appConfig, quizConfig, { book, prompts })`, with legacy precedence.
- A capture request that is unresolved, or that reports a missing include, throws `PromptInputUnavailableError(…, "missing")`. This is the same refusal other admitted callers use.
- The captured engine is passed to `createLLMModel`.
- The capture runs after every existing check, including the capacity check, so existing error precedence is unchanged. The existing checks are:
  - body validation;
  - stage idle;
  - base version;
  - protected quizzes;
  - editing language;
  - rendered pages;
  - capacity.
- Unchanged:
  - model, effort, credentials, signal, retries and timeout;
  - the call log and cache directories;
  - the save transaction's rechecks;
  - placement and id allocation;
  - manual and protected quizzes;
  - step completion.

## Tests
`apps/api/src/routes/quiz-generate-one-prompt-capture.integration.test.ts` covers one case. It uses:
- the real quiz, prompt and error-handler routes;
- the real `generateQuiz` and the real LLM client;
- a mocked provider transport (`fetch`, an `ollama:` model);
- a temp book with three rendered pages and one manual quiz.

| Step | before | this change |
|---|---|---|
| Control: a book prompt saved through the prompt API is sent on the quiz model. "Add after" inserts an AI quiz and keeps the manual quiz unchanged. | pass | pass |
| A saved prompt with a literal include that no root provides → 404 `PROMPT_INPUT_UNAVAILABLE` (`missing`, the include's name). No provider call; the quiz history is unchanged. | fail (500; no provider call, history unchanged) | pass |

The existing quiz scope, identity and reuse tests pass unchanged.

## Commands and results
Run on `fix/1367-targeted-quiz-capture` at develop `ade42635c`. The vitest runs use the root config's `api` project settings.

| Command | Result |
|---|---|
| `pnpm install --frozen-lockfile --offline` | exit 0 |
| `tsc --build packages/types packages/llm packages/pdf packages/storage packages/pipeline packages/agents` | exit 0 |
| first probe of the same case, route unchanged | exit 1: expected 404, received 500 |
| the test above, route unchanged | exit 1: expected 404, received 500 |
| the test above, this change | exit 0: 1/1 |
| `quiz-target-scope.integration.test.ts` | exit 0: 4/4 |
| `quiz-identity-regressions.test.ts` | exit 0: 45/45 |
| `quiz-generation-reuse.test.ts` | exit 0: 30/30 |
| strict `tsc --noEmit` on `quizzes.ts` and the new test | exit 0 |

**Not run:** a full suite, and CI.

## Limits
- Only the literal missing-include case is demonstrated.
- The following are not exercised, and no claim is made about them:
  - an unreadable selected prompt (409);
  - a missing top-level prompt;
  - a dynamic include target (`{% include some_variable %}`), which is not refused at admission.
- The refused request's quiz history is checked. No broader claim is made about other book files. A successful request still appends the LLM call log and may write the LLM cache.
- AC-12 provenance is not recorded for this consumer. Quizzes added this way carry no prompt evidence (SPEC-0001 B6 Add policy). AC-12 remains incomplete here.
