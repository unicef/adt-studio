# CLI Sectioning operation prompt capture

One bounded C4 unit of #1367.

Source base: `7d0dfe445696de9f583146339ed82c9b829c6132`. Requirement: SPEC-0011, shared capture for ordinary/bounded CLI Sectioning and in-flight input stability (M11).

## Behavior

The CLI Sectioning executor captures its required prompt sources once after selecting non-empty work and before provider calls. The captured engine is shared by the operation's Sectioning and enabled translation models. Refinement is included only when enabled, with the Sectioning task model; translation uses its own task model.

Other DAG steps retain their existing engines. Selection, identity-history and publication guards are unchanged. Dynamic includes use the existing namespace-capture behavior. This change adds no captured-record persistence or consent interface.

An earlier actual CLI probe on this base established the failure: saving a new global version during page 2's call made page 7 send the new bytes. That preserved red evidence was not rerun for this change.

The extended `cli-sectioning-prompt-parity.test.ts` verifies:

- Both pages of one ordinary CLI operation send the initially captured bytes despite the save.
- A subsequent bounded operation on a fresh synthetic book using the same prompt root sends the saved bytes.
- An enabled translation prompt missing from every root causes failure before any provider call. With the original executor, this case makes one call before failing; the negative control fails as expected.

The provider transport is offline. CLI entry, prompt resolution/rendering, cache and storage are real. No real book or provider is used.

## Verification

```sh
pnpm exec vitest run --project packages packages/pipeline/src/__tests__/cli-sectioning-prompt-parity.test.ts
pnpm exec tsc --build packages/pipeline
```

- CLI fixture: 9 tests passed.
- Focused pipeline checks with `--maxWorkers=1`: 10 files, 93 tests passed. Files: `pipeline-dag-{meaningfulness,page-range,publication,rendered-prompts,sectioning-publication,speech-cancellation,step-persistence,translation}.test.ts`, `sectioning-resume.test.ts`, and the CLI fixture.
- Strict no-emit compilation of both changed TypeScript files and the pipeline build passed.
- The missing-input negative control made a provider call on the unchanged executor and failed its zero-call assertion.

## Failures and limits

Two parallel focused batches timed out at the existing 5-second limit in rendered-prompts; one also timed out in meaningfulness. An unchanged-base batch reproduced the rendered-prompts timeout, and that file passed alone. Both files passed in the serial set without timeout changes. The meaningfulness timeout's cause is not established.

Missing enabled translation or refinement inputs now fail at admission rather than after the Sectioning call; a missing Sectioning prompt already failed before its provider call. The missing-translation fixture publishes no page in either case; this does not characterize every historical mid-operation I/O failure.

The existing sectioning-publication test exercises successful translation through the real executor with `editing_language: fr`. Refinement-enabled capture, dynamic-include behavior and the unreadable-capture error branch were source-reviewed, not exercised by the new fixture. API-driven Sectioning, full-suite execution and real-provider behavior are outside this evidence. This is a bounded CLI correction, not complete SPEC-0011 acceptance.
