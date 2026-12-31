# SPEC-0011 C4 (#1367): namespace capture beside a dangling prompts entry: verification

**Scope:** one branch in the namespace walk of `captureNamespace` (`packages/llm/src/prompt.ts`), with focused tests in `packages/llm/src/__tests__/prompt-capture.test.ts` and `packages/pipeline/src/__tests__/cli-sectioning-prompt-parity.test.ts`.

**Out of scope, unchanged:**
- the root and path guard, including containment and cycle checks;
- `.versions` selection and history policy;
- the closure capture;
- capture digests and currentness;
- every prompt-input schema and consumer;
- all other unreadable-path behaviour.

## Defect
A Sectioning prompt with a render-time include widens its capture to the selected namespace, which walks every root. The walk read every extension-bearing entry with `stat`. So one unrelated dangling entry made the whole capture fail with `ENOENT`; for example, a broken `prompts/junk.liquid` link that no render ever looks up. The CLI Sectioning operation then failed before any provider call (SPEC-0011 L162: an unrelated input must not broadly block saved work).

The disk resolver already treats such a path as absent (`fs.existsSync`), and so do the capture's own probes (`capturePathExists`: `ENOENT`/`ENOTDIR` mean absent, anything else throws).

## Change
For a non-directory entry, the walk now applies that same existing check:
- **missing path:** recorded in the capture's existing `absentFiles` and never read;
- **existing path:** read exactly as before;
- **any other error:** propagates as before (for example `EACCES` or `EPERM`).

The guard still runs on the entry first, so containment and cycle refusals are unchanged. The capture serves the recorded absence; if the link later resolves, the admitted operation does not see it. The capture digest treats this absence like every other recorded absence (it binds sources and requests). Currentness checks, where they apply, already compare `absentFiles`.

## Tests
- **llm, namespace capture with an unrelated dangling link (target outside the roots) and a not-a-directory link:**
  - the capture succeeds and both entries are absent;
  - nothing outside the roots is read;
  - a real render-time target still renders;
  - a render-time include of the dangling name fails, even after the link target appears.
- **llm, a requested prompt that is only a dangling link:**
  - it stays unresolved and its render fails, so there is no silent selection;
  - an `EACCES` on that entry propagates.
- **CLI (actual `cli.ts` Sectioning run, provider transport isolated):** a selected global version with a render-time include, beside an unrelated dangling `prompts/junk.liquid`.
  - Sectioning completes for both pages (2 and 7).
  - Both calls send the captured version and partial.
  - During page 2's provider call, the partial was rewritten and the dangling link's target was created. Neither change reaches page 7, and the outside target is never read.
- The existing cycle, escaping-link and permission refusals, and the existing CLI mid-operation freeze check, are unchanged and pass.

## Verification
| Check | Result |
|---|---|
| The three new tests on the unchanged base | all fail with the walk's `ENOENT` |
| `tsc --build packages/pipeline` (builds `types`, `llm`, `pipeline`) | exit 0 |
| The three new tests after the change | 3/3 passed |
| `prompt-capture`, `prompt-context-capture`, `prompt-late-phase`, `prompt-overlay`, `prompt-inputs`, `prompt-phase` and `cli-sectioning-prompt-parity` | 7 files, 193 tests passed |
| Strict no-emit typecheck of both changed test files | exit 0 |

## Not addressed (residual)
- An unreadable entry (`EACCES`/`EPERM`) anywhere in a walked namespace still fails the capture.
- A link that escapes the roots to an existing target still fails the capture.

Both are guarded by design, and broader handling is not part of this change. So this does not resolve every namespace-compatibility case.

Not run: the full test suite.
