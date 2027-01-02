# SPEC-0011 C4 (#1367): content basis of a rendered prompt: verification

**Scope:** the shared prompt engine only (`packages/llm/src/prompt.ts`, `packages/llm/src/index.ts`), with focused tests in `packages/llm/src/__tests__/prompt-rendered-basis.test.ts`.
- **H1:** a synchronous render applies the reader's own containment check.
- **H2:** a new `renderedPromptContentBasis`.
- **H3:** its export.

**Out of scope, unchanged:**
- every consumer: image translation admission, the output catalog, stored signatures and live guards;
- `capturePromptContexts`;
- the static `fingerprint`;
- prompt-phase provenance;
- every other render path.

At the producer-only pin, no consumer called the function. The combined image-translation consumer (admission and output catalog) is added in the same change; its behaviour and tests are described in that change, not here.

## Why
A prompt whose include target is chosen at render time has no static identity: `fingerprint` refuses it. Callers that sign it fall back to a signature that ignores the target's bytes, so an edit to that target is not seen as a change (SPEC-0011 L154/L162; AC-12/13). The engine had no synchronous way to describe what one render actually reads, either from the bytes an operation admitted or from the current roots.

## API
```ts
renderedPromptContentBasis(
  source: CapturedPromptContexts | string | string[],
  name: string,
  context: Record<string, unknown>,
  options?: { modelId?: string; basePromptModelId?: string },
): string // sha256 hex
```
**What it hashes:** the SHA-256 of the contents of every distinct file one render reads (the selected entry, then each include, render or layout target), in first-read order.
- **Excluded:** no path, version, root, `.current` pointer, context or capture digest enters it. The resolver reads the pointer through the plain reader, so the pointer is selection, not content.
- **Same form as `fingerprint`:** a file read twice under one resolved path counts once, and two names with equal bytes count twice.
- **Consequence:** equal bytes through another version or root selection give an equal basis, while changed bytes or a different effective target change it.

**Sources:**
- **Context capture (admission):** it must be factory-issued, otherwise `TypeError`. A conflicting `basePromptModelId` is also a `TypeError`. The context must be one the capture prepared, by the same check as `createContextBoundPromptEngine`, otherwise `CONTEXT_NOT_PREPARED` — even when the targets happen to be held by another evaluation. It reads only held bytes and makes no filesystem call.
- **Roots (a later status read):** the current logical resolution, i.e. the same resolver (model variant, `.versions` pointer, existing latest-file rule) and the same Liquid include lookup as a render, synchronously. There is no `require.resolve` fallback, matching the captured render.

**Render:** one synchronous render whose output is discarded. Its errors are the render's own; no error class is added.

**Meaning:** a content identity for cache and catalog reuse only. It is not provenance, and it carries no consent, protection, execution or publication claim.

**H1:** liquidjs's synchronous loader called a lexical containment check, while the asynchronous loader calls the reader's own check (realpath on disk). Both now use the reader's check. No existing caller renders synchronously through this adapter, so no existing behaviour changes.

## Read budget (status), measured
Fixture: one entry selected through `.versions` plus one render-time include, over two roots. Counts are complete `fs` operations, i.e. resolver plus render, deterministic:

| Path | Operations |
|---|---|
| Today's dynamic path (`fingerprint`, which refuses; the catalog then uses its fallback signature) | `existsSync` 5, `readFileSync` 2 |
| `renderedPromptContentBasis` on the current roots | `existsSync` 12, `readFileSync` 3, `realpathSync` 2 |
| Either path with 300 inactive versions of the entry and of the include | identical counts; no directory listing |
| Context-capture source | 0 |

So the basis adds a bounded number of operations per prompt: per include actually rendered, the candidate existence and containment checks, plus one read per distinct file. A caller that memoizes per (name, model) per read pays it once per read, not per page or language. This is an increase over today's dynamic path and is not claimed to be neutral with respect to L168's budget.

## Tests
- The basis is the content of what the render reads, in first-read order.
- **Admission:**
  - the prepared capture's basis equals the current basis;
  - after a disk edit it is unchanged and makes zero filesystem calls;
  - the captured engine still renders the admitted bytes;
  - the current basis changes.
- **Reuse:** same entry bytes as a selected version and a same-bytes shadowing include give an equal basis. Different include bytes, or a different effective target, give a different basis.
- **Deduplication:** a repeated include counts once and two equal-byte names count twice; a static prompt's basis equals its `fingerprint`.
- **Prepared contexts:** two prepared contexts give their own bases without filesystem access; a third, unprepared context is refused even though its target is held.
- **Source checks:** a copied or namespace capture is refused, as is a conflicting base prompt model.
- **Sync/async parity:** the synchronous result matches the asynchronous engine's render for flat and selected entries. A book include link that leaves the roots is skipped in both.
- **Errors:** a missing target raises the render's own error.
- **Budget:** the counts above, and their invariance at 0 and 300 inactive versions.

## Verification
| Check | Result |
|---|---|
| New test file on the unchanged base | 9/9 failed: the API did not exist |
| After the change | 9/9 passed. Two expectations were test errors and were corrected before green: a flat-entry render-root order assumption, and the then-unmeasured counts. |
| `tsc --build packages/pipeline apps/api` | exit 0 |
| Prompt engine suites and `render-template` | 11 files, 326 tests passed |
| Image translation admission test (consumer unchanged) | 9/9 passed |
| Strict no-emit typecheck of the new test | exit 0 |
| Built-module export check | exported; a look-alike capture is refused |

## Not verified / residual
- At the producer-only pin, no consumer adopted the function; the combined image-translation consumer is added in the same change. No other consumer adopts it.
- A prompt whose include resolves only through liquidjs's module fallback, or any case a context capture cannot represent, has no basis. Callers must keep their existing behaviour for it; nothing here changes execution.
- The full test suite was not run.
