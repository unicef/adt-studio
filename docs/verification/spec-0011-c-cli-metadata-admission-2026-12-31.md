# CLI Metadata operation prompt admission

One bounded C unit of #1367.

Source base: `c52793502`. Requirement: SPEC-0011 prompt persistence, "Stage and CLI runs use valid committed selections". A required prompt that is corrupt or unreadable must be reported, with the precise operation and recovery action, before its provider calls, and prior output must be preserved.

## Source finding

The CLI Metadata executor makes one `generateObject` call. The LLM client resolves and renders the prompt once, before its retry loop. Every attempt, and the cache key, use those rendered messages. So one Metadata operation already sent stable bytes; this change does not correct drift.

The gap was the error boundary. With the shared live engine, a missing prompt failed before the provider with the untyped `Prompt template not found: <name>`. A selected template that could not be read failed with a raw filesystem error naming neither the prompt nor a recovery action.

## Behavior

Before the provider call, the Metadata executor reads its one prompt request's static dependencies once: the selected file and its literal include targets, never the whole prompt namespace. It uses the same roots, task model and base prompt model as the live engine:

- roots: the book prompts dir, then the prompts dir;
- prompt and task model: `metadata.prompt`, `metadata.model`, falling back to `default_model`;
- base prompt model: `base_prompt_model`.

This mirrors the image-translation admission (#1559).

- A static closure renders from those bytes.
- A prompt whose include target is known only at render time keeps the existing live render, unchanged. Because the client renders once before retrying, that operation's messages are still stable.
- A read failure of the static dependencies is `PromptInputUnavailableError` with reason `unreadable`.
- An unresolved prompt or a missing literal include is reason `missing`.

Both errors carry `PROMPT_INPUT_UNAVAILABLE`, the same contract the CLI Sectioning executor uses.

Prompt selection, reasoning effort, the call, the log task type `metadata`, cache behaviour and the Metadata write are unchanged. Other DAG steps keep their existing engines. No record, schema, identity, configuration-precedence or new refusal is added.

## Verification

New `packages/pipeline/src/__tests__/cli-metadata-prompt-admission.test.ts`. It drives the actual `cli.ts` entry. Real: the Metadata executor, `metadata-extraction`, the LLM client, retry, cache and render. Isolated: extraction admission, the Extract stage's PDF and Book Summary steps, and the provider transport. All data is synthetic; no real book or provider is used.

- A book-tier edit is sent on both attempts of one operation (a transient first-attempt failure forces the retry) even though the file is rewritten during the first call.
- A configured prompt that exists in no root fails `metadata` with `PROMPT_INPUT_UNAVAILABLE` `missing`.
- A directory at the selected template path fails it with `unreadable`.
- Both failure cases make no provider call and leave the prior Metadata and pages unchanged.
- A book edit with a render-time include, plus an unrelated dangling entry in the prompts root, completes through the live render. Each call sends the edit and the included text.

```sh
pnpm exec vitest run --project packages packages/pipeline/src/__tests__/cli-metadata-prompt-admission.test.ts
pnpm exec tsc --build packages/pipeline
```

- Unchanged executor: the first three cases gave 1 passed and 2 failed. The two failures were the untyped `Prompt template not found` and the raw `EISDIR`; neither reached the provider.
- Render-time-include case: passes on the unchanged executor. It failed on an earlier candidate that captured with `capturePromptSources`, because that capture read the whole namespace and refused on the dangling entry as `unreadable`. It passes with this change.
- With this change: 4 passed. `cli-sectioning-prompt-parity` and `metadata-extraction` tests: 16 passed. Package build: exit 0.
- `packages/pipeline/tsconfig.json` excludes `src/__tests__`, so the package build does not type-check the new test file. A separate strict `--noEmit` compilation of that file passed.
- Timing, measured on the earlier candidate and not rerun for this change:
  - The 12 test files that call `runFullPipeline`, run in parallel: 129 passed, 2 timed out at the existing 5-second limit.
  - Run alone, `pipeline-dag-{meaningfulness,rendered-prompts}` timed out at 5 seconds 4 times with that candidate and once on the unchanged base.
  - The cause of the difference (load, ordering or the change) is not established. With `--testTimeout=30000` all 50 tests passed, which shows they pass functionally, not that the change has no cost.

## Limits

The retry case passes on the unchanged executor too; it documents existing stability, not a fix. When a literal partial of a static closure cannot be read, the `unreadable` error names the requested prompt, not the partial (as in CLI Sectioning). The cache key is unchanged by reasoning: the rendered messages are byte-identical. It was not asserted against a pre-change cache entry. A render-time-include prompt gets no captured bytes and no typed error beyond what the live render raises. API-driven Metadata, the full suite and real-provider behaviour are outside this evidence. This is a bounded CLI correction, not complete SPEC-0011 acceptance.
