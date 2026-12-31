# SPEC-0011 C5: an API Sectioning run sends the prompts it was admitted with (2026-12-31)

This is local evidence for one bounded unit of [#1367](https://github.com/unicef/adt-studio/issues/1367), on
develop `75d874f3f`. It uses legacy precedence only, D stays disabled, and no AC is closed.

SPEC-0011 requires prompts to be captured at run admission and kept through the run (S01). Ordinary
in-flight runs retain their captured inputs, and consent binds the inputs that execute (AC-12, issue #1367:
"existing freshness/consent comparisons see the same roots as generation").

Before this change, the API Sectioning stage (`runSectioningStep` in `apps/api/src/services/stage-runner.ts`)
had two halves:
- **Consent.** It checked its replacement receipt (`sectioningReplacementSignature`) at admission, and
  rechecked it from live files before the outline write and before each page publication.
- **Rendering.** It rendered through a live prompt engine created after admission, which reads prompt files
  at each render.

A prompt edit made while a page was in flight was therefore sent to the provider. If the edit was reverted
before publication, the live recheck saw the admitted receipt again and published output generated from bytes
the run had never been admitted with.

## What changed

- **`packages/pipeline/src/sectioning-replacement-signature.ts`.** It now exports
  `sectioningPromptRequests(config, sourceLanguage, outlineReady)`, the prompt/model list the receipt already
  bound:
  - Sectioning;
  - the refinement reviewer when `max_refinements > 0`;
  - Translation;
  - the outline prompts while no outline is ready.

  The receipt uses the same list in the same order, so its value is unchanged. A comment now states that
  re-selecting the originally consented version file is not distinguished. The pipeline index exports the
  function.
- **`runSectioningStep`.** After its existing prerequisite checks and before the confirmed reset, the run
  captures those prompts once with `capturePromptSources` over the same roots, then renders through
  `createPromptEngine(capture)`. It still compares the live receipt with the admitted one right after the
  capture (an edit between admission and capture refuses the run), and still does so before every
  publication, as before.

  The capture replaces no current-state check. A concurrent edit now changes nothing that is sent, and it
  still refuses publication when it persists.
- **Existing behavior that is kept:**
  - **Render-time (dynamic) includes.** They are captured with their existing whole-root basis.
  - **A missing prompt.** It still fails only its page at render time, after earlier calls.
  - **Unchanged.** The Sectioning identity, selection, manual, history and no-work guards, the receipt,
    consent UI and policy.

## Verification

Node 22.23.2, pnpm 10.32.1, from the repository root. The new test file
`apps/api/src/services/sectioning-admitted-prompts.test.ts` uses:
- the real stage routes, stage service and runner;
- Liquid prompts;
- the LLM client and SQLite;
- an offline HTTP provider.

In it, a book page runs Sectioning with one refinement pass. The prompt edit happens inside the provider's
handling of the Sectioning call, after admission and before the refinement prompt renders.

| Test | Base (`75d874f3f`) | With the change |
|---|---|---|
| Edit to B, restored to A before publication | refinement sent `review=B`, run finished with no error | sends `review=A`, publishes |
| Edit to B persists | sent `review=B`, publication refused | sends `review=A`, publication still refused (`STORYBOARD_INPUT_CHANGED`), nothing published |
| Dynamic include: the included partial edited to B, then restored | sent `review=B`, run finished with no error | sends `review=A`, publishes |
| Missing refinement prompt | page fails (`PIPELINE_PAGES_FAILED: p1`) after the Sectioning call | same |

- `pnpm exec vitest run apps/api/src/services/sectioning-admitted-prompts.test.ts`: base 3 failed and 1
  passed, then 4/4 passed with the change.
- Focused regressions, each file run on its own: 17 files that exercise the Sectioning run, consent,
  reset, resume and Storyboard admission, 560/560 passed; every file exit 0. The files are listed in the
  PR body.
- Two earlier multi-file runs of the same 17 files did not pass; their logs are kept:
  - **In parallel:** 23 of 543 tests failed (9 test or hook timeouts, 14 assertion failures), and one
    file (`stages-resume-pages.wire.test.ts`, 17 tests) could not load because `@adt/agents` was not
    built yet.
  - **Sequential, after building the packages:** stopped externally at the tool's time limit after one
    file completed, `storyboard-stage-operation.integration.test.ts`, with 2 of 39 failed.
  - **Unexplained cancellation failures.** Two Storyboard tests failed in both multi-file runs, with
    `expected false to be true`, not timeouts, and passed when run alone: "drains every HTTP-resumed
    renderer when the original queue rejects on cancellation" and "… when the resumed queue rejects on
    cancellation".
  - **Cause unknown.** No multi-file run on the base was kept, so the cause of these failures (load,
    ordering or this change) is not established. Those tests exercise Storyboard renderer draining on
    cancellation, which this change does not touch, but that is not proof of independence. The isolated
    passes are not causal proof either.
- `pnpm exec tsc --build packages/pipeline apps/api`, and a strict no-emit check of the new test file
  (temporary config): exit 0.

## Not verified or not in scope

- **Interval at admission.** A double edit A→B→A completed within the interval between the admission
  receipt and the capture is not detected, as with any live recheck.
- **Restoring the originally consented file.** Re-selecting it, through today's Restore, is not
  distinguished from the original consent. That is the managed Save/Restore contract that D activates; no
  new state is added here.
- **Out of scope:** the CLI Sectioning path, Storyboard, protected publication and page edits are
  unchanged.
- **Not run:** the full suite, desktop, real books and paid providers.
