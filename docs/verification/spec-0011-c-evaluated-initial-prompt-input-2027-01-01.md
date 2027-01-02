# SPEC-0011 C (#1367): evaluated initial prompt record: producer verification

**Scope:** producer and schema only.
- `packages/types/src/prompt-inputs.ts`: `CapturedEvaluatedPromptInput`, `PromptEvaluatedInputRevision`.
- `packages/llm/src/prompt-inputs.ts`: `deriveEvaluatedPromptInput`.
- `packages/llm/src/prompt.ts`: the package-internal `evaluatedContextCaptureEvidence`.
- `packages/llm/src/index.ts`: export.
- Focused tests: `packages/llm/src/__tests__/evaluated-prompt-input.test.ts`.

**Out of scope, unchanged:**
- every consumer, i.e. the Storyboard publisher, the web-rendering output schema, context preparation and the render path;
- `capturePromptContexts`, `createContextBoundPromptEngine`;
- `deriveAdmittedPromptInput` (it still refuses an evaluated capture);
- every other record.

Nothing calls the producer yet.

## Why
A named LLM render strategy whose prompt reaches a render-time include renders its initial phase from the operation's context capture. The capture evaluated that section's exact context at admission, and the context-bound engine renders nothing else. The static producer correctly refuses such a capture, because a static closure cannot describe a render-time target. So no truthful record of the initial render existed, although the capture already holds every fact it needs.

## API
```ts
deriveEvaluatedPromptInput(admission: CapturedPromptContexts, options: {
  name: string                                   // the strategy's prompt name
  task: string                                   // render_strategies.<name>
  model: { effective: string; source: TaskModelSource }
  roots: { book: string; prompts: string }       // must equal the capture's roots, in order
  contextDigest: string                          // the capture's own contextDigest for that section's evaluation
}): CapturedEvaluatedPromptInput                 // throws PromptInputRequestError when unsupported
```
**Authority:** the capture must be factory-issued, checked through the module registry; a structural copy is refused. All fields are read from that capture's own frozen evaluation evidence and held selection: no filesystem access, no second resolver, no re-read.

**`contextDigest`:** it only selects which of the capture's evaluations the section used. It is not freshness or consent.

**Record:** `kind "prompt-evaluated"`, `phase "render"`, with:
- `selection`: legacy-file tier, `sourceId`, `resolvedName` and `version`, from the held resolution, which is checked equal to the evaluated entry;
- `content.sha256`: the raw entry bytes;
- `content.dependencies`: the files the body read, with raw hashes and byte counts;
- `contextDigest`, `evaluationDigest` and `capture {digest, complete}`;
- `revision`: `pe1-…`.

Namespace and legacy book observations are `not-observed`, and the shipped base is `unknown`.

**Meaning:** an evaluation at admission is not a consumption, and the record attests no provider call. It is input identity only: not freshness, consent, staleness or execution evidence. Only the consumer that publishes the output may attach it.

**Refused (unrecorded, never a new execution refusal):**
- a non-factory value;
- a context the capture did not evaluate, or whose evaluation did not render;
- a static (non-dynamic) request, whose record remains the static admission's;
- a wrong or swapped root, a missing book root, or a single-root capture;
- a model whose variant the capture did not admit;
- a task that is not a named render strategy;
- a selection or dependency served by a prospective source override;
- a lookup outside the roots;
- missing raw read facts.

## Verification
| Check | Result |
|---|---|
| Probe on the unchanged base | the capture holds the evaluated entry and dependency facts; the context-bound render reads nothing after a disk edit; the static producer refuses the capture |
| New tests on the unchanged base | 4/4 failed: the API did not exist |
| After the change | 4/4 passed |
| `tsc --build` of types, llm, pipeline and api | exit 0 |
| Strict no-emit typecheck of the new test | exit 0 after two test-only typing corrections |
| Producer and context-capture suites | 4 files, 77 tests passed |
| Storyboard context-preparation and protected-publication suites (unchanged consumers) | 2 files, 107 tests passed |
| Built-module check | exported; the internal accessor is not exported; a look-alike capture is refused |

**What the tests show:**
- **Two sections, one capture:** two prepared contexts give distinct records, each with its own include.
- **Edits after admission:** after disk edits, re-derivation gives an equal record with zero filesystem calls, and the context-bound engine still renders the admitted bytes.
- **Versions:** a selected book version is recorded by tier and version.
- **Refusals:** each unsupported input above is refused without a filesystem call.

## Not verified / residual
- No consumer attaches the record yet. Consumer transport, the guarded generated version and the reader are consumer integration work.
- A static prompt inside an evaluated context capture still has no record: the static producer refuses such a capture, as before.
- The hard-default (unnamed strategy) identity, the CLI and semantic freshness are separate.
- The full suite was not run.
