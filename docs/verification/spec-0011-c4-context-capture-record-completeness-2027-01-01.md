# SPEC-0011 C4: prompt records for static sections and the hard-default render in a context capture

Issue: #1367. Scope: the shared prompt-input producer (`packages/llm/src/prompt-inputs.ts`)
and its record schema (`packages/types/src/prompt-inputs.ts`). No caller, publisher or output
schema is changed here.

Publication base: #1595 (`05a8c0a33`), on #1589 (`0ff7a9f14`) and develop
`9b93cfc72`, which contains the landed #1587 hard-default `web-rendering` identity.
The producer was originally qualified on the unpublished convergence tree `f91d078ee`;
the producer-step evidence below describes that qualification. The companion
[consumer verification](spec-0011-c-context-record-consumer-2027-01-01.md) records the
completed publisher integration and qualification on the publication base.

## Gaps closed

Storyboard captures a whole page's prompts as one factory-issued context capture. The capture
evaluates the sections whose prompt has a render-time include. Two sections in such a capture
could not be described:

1. **A static section in an evaluated capture.** Its prompt has no render-time include, so it has
   no per-section evaluation. The static producer `deriveAdmittedPromptInput` refused any context
   capture that had evaluated contexts, even though the bound engine renders this request from the
   capture's held static closure for every context.
2. **The hard-default render with a dynamic include.** When no render strategy is selected, the
   render runs under the existing `web-rendering` task identity with a default model source. The
   evaluated producer `deriveEvaluatedPromptInput` accepted named render-strategy tasks only.

## Behaviour

- `deriveAdmittedPromptInput(capture, options)` accepts any factory-issued context capture,
  evaluated or not, for a request the capture admitted without a render-time include.
  - The record is the existing `CapturedPromptInput`.
  - `content.closureDigest` is the whole capture's digest. This is unchanged: the digest binds
    the whole admission.
- Each of these is still refused with `PromptInputRequestError`, before any filesystem access:
  - a request with a render-time include;
  - a copy or look-alike of a capture;
  - roots that do not match the capture's roots;
  - a model or name the capture did not admit.
- `deriveEvaluatedPromptInput` also accepts the task `web-rendering`.
  - The request schema's existing constraints still apply: legacy precedence, a default model
    source and a book root.
  - `CapturedEvaluatedPromptInput.task` is now a named render-strategy task or `web-rendering`.
  - Other spellings, such as `web_rendering` or `visual_review`, and an own model source are
    still refused.
- Neither producer re-reads prompt files, re-evaluates a context or invents a context digest.

## Evidence

All runs used offline fixtures.

| Check | Result |
|---|---|
| New test `packages/llm/src/__tests__/context-capture-records.test.ts`, before the change | 4/4 fail with the two refusals above |
| The same test after the change | 4/4 pass |
| Producer neighbours: `prompt-inputs`, `evaluated-prompt-input`, `consumed-phase-input`, `prompt-context-capture`, `prompt-context-engine`, `context-capture-records` | 93/93 pass |
| Pipeline `storyboard-context-preparation`, `storyboard-protected-publication`, `storyboard-prompt-phases` | 133/133 pass |
| `tsc --build packages/types packages/llm packages/pipeline apps/api` | exit 0 |
| Strict no-emit typecheck of the three changed or new test files | exit 0 |
| Built-module check: a static record from an evaluated capture, a `web-rendering` evaluated record parsing against the schema, and a refused capture copy | pass |

The new test covers:

- the static record's selection, content hash and closure digest;
- zero filesystem calls on re-derivation after a prompt edit, with an equal record;
- the engine still rendering the static section for another context;
- the hard-default record's dependencies and capture digest, and its revision differing from the
  named-task record;
- each refusal listed above, with zero filesystem calls.

Four existing test cases, in two files, pinned the removed refusals and were updated:

- `evaluated-prompt-input.test.ts`, "derives each section's evaluated initial record…": the static
  producer now refuses the dynamic request with "has a render-time include", not the whole capture.
  The evaluated-only `contextDigest` option is removed because the static request is strict.
- `evaluated-prompt-input.test.ts`, the refusal list: `web-rendering` is now a valid evaluated
  task, so the invalid-task case uses `web_rendering`.
- `prompt-inputs.test.ts`, "refuses captures that are not factory-issued static prompt captures":
  an evaluated factory capture is no longer refused, so the case now refuses a copy of it.
- `prompt-inputs.test.ts`, the image-translation look-alike case: the evaluated single-request
  capture now derives a static record with `closureDigest` equal to its digest. The incomplete
  dynamic request is refused per request.

## Producer-step consumer observations (before companion integration)

- Storyboard publication already derives an evaluated record whenever a section has a prepared
  evaluation. The hard-default dynamic section is therefore now recorded. The API test that pins
  it as unrecorded must be updated by its owner.
- A static section in a context capture still needs the publisher to call
  `deriveAdmittedPromptInput` for a section that has no prepared evaluation.
  - This applies only in that case. After an evaluated refusal there is no fallback to the static
    path, and no context digest is computed.
- The producer claims no consumer acceptance. The observed API test result is a predicted effect,
  not a qualification on a target tree.

## Limits

- No caller routing, publisher, output-schema or real-caller fixture change is included.
- No new refusal policy.
- The capture digest is evidence of what was admitted, not a freshness check.
