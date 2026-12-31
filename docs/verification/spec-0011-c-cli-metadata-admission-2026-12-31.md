# CLI Metadata operation prompt admission

One bounded C unit of #1367.

Source base: `ade42635c`. Requirement: SPEC-0011 prompt persistence, "Stage and CLI runs use valid committed selections". A required prompt that is corrupt or unreadable must be reported, with the precise operation and recovery action, before its provider calls, and prior output must be preserved.

## Source finding

The CLI Metadata executor makes one `generateObject` call. The LLM client resolves and renders the prompt once, before its retry loop. Every attempt, and the cache key, use those rendered messages. So one Metadata operation already sent stable bytes; this change does not correct drift.

The gap was the error boundary. With the shared live engine, a missing prompt failed before the provider with the untyped `Prompt template not found: <name>`. A selected template that could not be read failed with a raw filesystem error naming neither the prompt nor a recovery action.

## Behavior

The Metadata executor now captures its one prompt request before the provider call, using the same roots, task model and base prompt model as the live engine:

- roots: the book prompts dir, then the prompts dir;
- prompt and task model: `metadata.prompt`, `metadata.model`, falling back to `default_model`;
- base prompt model: `base_prompt_model`.

It renders through that capture. A capture failure is `PromptInputUnavailableError` with reason `unreadable`. An unresolved prompt or missing literal include is reason `missing`. Both carry `PROMPT_INPUT_UNAVAILABLE`, the same contract the CLI Sectioning executor uses.

Prompt selection, reasoning effort, the call, the log task type `metadata`, cache behaviour and the Metadata write are unchanged. Other DAG steps keep their existing engines. No record, schema, identity or configuration-precedence change is added.

## Verification

New `packages/pipeline/src/__tests__/cli-metadata-prompt-admission.test.ts`. It drives the actual `cli.ts` entry. Real: the Metadata executor, `metadata-extraction`, the LLM client, retry, cache and render. Isolated: extraction admission, the Extract stage's PDF and Book Summary steps, and the provider transport. All data is synthetic; no real book or provider is used.

- A book-tier edit is sent on both attempts of one operation (a transient first-attempt failure forces the retry) even though the file is rewritten during the first call.
- A configured prompt that exists in no root fails `metadata` with `PROMPT_INPUT_UNAVAILABLE` `missing`.
- A directory at the selected template path fails it with `unreadable`.
- Both failure cases make no provider call and leave the prior Metadata and pages unchanged.

```sh
pnpm exec vitest run --project packages packages/pipeline/src/__tests__/cli-metadata-prompt-admission.test.ts
pnpm exec tsc --build
```

- Unchanged executor: 1 passed, 2 failed. The two failures were the untyped `Prompt template not found` and the raw `EISDIR`; neither case reached the provider.
- With the change: 3 passed. `cli-sectioning-prompt-parity` and `metadata-extraction` tests: 16 passed. Strict build: exit 0.
- The 12 test files that call `runFullPipeline`, run in parallel: 129 passed, 2 timed out at the existing 5-second limit. Run alone, `pipeline-dag-{meaningfulness,rendered-prompts}` timed out at 5 seconds both with the change (4) and on the unchanged base (1). With `--testTimeout=30000` and the change, all 50 tests passed.

## Limits

The retry case passes on the unchanged executor too; it documents existing stability, not a fix. The cache key is unchanged by reasoning: the rendered messages are byte-identical. It was not asserted against a pre-change cache entry. Dynamic includes use the existing capture behaviour and were not exercised. API-driven Metadata, the full suite and real-provider behaviour are outside this evidence. This is a bounded CLI correction, not complete SPEC-0011 acceptance.
