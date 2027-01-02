# SPEC-0011 C (#1367): hard-default render prompt identity: verification

**Scope:** `packages/types/src/prompt-inputs.ts` only: a typed prompt-input task for the hard-default web render, plus focused producer tests in `packages/llm/src/__tests__/hard-default-render-prompt-input.test.ts`.

**Out of scope, unchanged:** the producer (`packages/llm/src/prompt-inputs.ts`), `resolveRenderStrategyIdentity` and every consumer (web rendering, the render-section tool, Storyboard publication), and evaluated (answer/review) phase provenance.

**Dependency:** stacked on #1567 (image-generation prompt identity), which adds the book-operation task this follows. It is a prerequisite for the consumer change and is not useful alone.

## Contract
When no render strategy is selected, web rendering falls back to the LLM render: prompt `web_generation_html`, model `default_model`, else the built-in default model, and no answer prompt or visual refinement. Its call-log task type is `web-rendering`. Before this change, no prompt-input task could name it: `web-rendering` failed the step-key pattern ("unknown step task"), and `render_strategies.<name>` would name a strategy that does not exist.

## Change
- `HardDefaultRenderPromptInputTask = z.enum(["web-rendering"])`. It is a separate enum, not a book operation: the hard default runs inside the web-rendering step.
- Added to `PromptInputTask` (the request) and to `CapturedPromptInput.task` (the record).
- Request refines:
  - legacy precedence only before D;
  - model source `default` only: there is no own pin and no inheritance.
- A book root is required; the existing "only setup tasks have no book root" refine already enforces this.
- The value is never a strategy name. Callers must take this identity from the web-rendering resolver, not construct it.

## Tests (actual capture, bundled prompts, temporary book)
- The enum is exactly `["web-rendering"]`.
- `captureTaskPromptInput` with a configured model distinct from the built-in default:
  - a bundled model variant: the record selects the variant file and keeps its `promptModelId`;
  - the base prompt model: the record selects the flat base file, and `promptModelId` is null.

  In both cases the record has task `web-rendering`, legacy precedence, source `default`, tier `prompts-dir`, a `content.sha256` equal to the file's bytes, and it parses as `CapturedPromptInput`.
- A no-read derive from a static `capturePromptSources` capture:
  - it equals the reading producer's record, and its `closureDigest` equals the capture's;
  - after the variant file is rewritten on disk, re-deriving makes zero filesystem calls and returns the same record, whose `sha256` still matches the originally captured bytes.
- Refused, for both produce and derive:
  - an `own` model source;
  - a `task` model source;
  - the activity task `activity-rendering`.
- Refused for produce: namespace precedence and `book: null`.

## Verification
- `tsc --build packages/types packages/llm`: exit 0.
- `vitest run --project packages` on the new test and `packages/llm/src/__tests__/prompt-inputs.test.ts`: 2 files, 43 tests passed.
- Strict no-emit typecheck of the new test file: exit 0.
- Before the schema change, the new test failed 4 of its 8 tests. The 4 that passed were the refusals, which already held then.
- A separate uncommitted run of the actual web-rendering resolver checked the configured variant model and the base model. The resolver picks the configured model, and `resolveRenderStrategyIdentity` still returns null: that consumer change is pending. Its capture then derives the same `web-rendering` records as above.

## Not verified
- The consumer path from transport to version to reader. It depends on the `resolveRenderStrategyIdentity` change, which is not in this change.
- The full test suite.
