# SPEC-0011 C (#1367): consumed late prompt phase records on Storyboard output: verification

**Scope:** the Storyboard consumer of the consumed-phase producer (`derivePromptPhaseInput`, `CapturedPromptPhaseInput`; see `spec-0011-c-consumed-phase-provenance-2026-12-31.md`). The producer is included unchanged.
- `packages/pipeline/src/storyboard-prompt-phases.ts`: attempt-local retention of the evaluator's original consumed evidence and render counts per (page, section, role).
- `packages/pipeline/src/storyboard-operation.ts`: hands the settled attempt's phases to the guarded publisher (operation-internal, no request field).
- `packages/pipeline/src/storyboard-protected-publication.ts`: attaches the initial record and the phase records to the generated entries it publishes.
- `packages/types/src/web-rendering.ts`: `promptInputs.phases`.

**Current base:** develop `84a7a4538`, including the landed page re-render (#1576), missing-section fill (#1578), and hard-default identity (#1587). The default-page, automatic-section and merge-origin consumers (#1583, #1585, #1586) remain separate changes. The original qualification below ran on #1564 (`d5c689a53`, on develop `9a924164c`); the current integration checks and exact heads are reported in the pull request description. The producer is included as part of this consumer change.

## Before
An API Storyboard stage run of an activity strategy with an answer prompt and visual review rendered all three phases from the admitted capture. Prompts saved mid-run did not reach the provider. But the publisher skipped every activity entry and every entry with visual refinement, so the stored version had no `promptInputs` at all.

## Change
- **Retention (session).**
  - Each late role of an attempt counts every `renderPrompt` call.
  - The original `prepared.evidence` is retained only after `consume` has returned and the post-consume `assertActive()` has passed.
  - Observations are dropped:
    - when a render throws (the attempt is then failed);
    - when an unsealed attempt is revoked;
    - when a new `begin` replaces the attempt;
    - on dispose.
  - A sealed attempt can render nothing more. Revoking it is cleanup, so it keeps what it settled with. A section re-render revokes before its publication commits, and its existing publication authority (`assertPage`) already accepts a sealed attempt.
  - `settledPhases(pageId)` reports the granted answer and review roles only for a settled attempt. Otherwise it refuses, as `assertPage` does.
- **Transport.** The operation passes `settledPhases` to the publisher under the same condition its `accept` uses to assert the attempt. It is not part of any request.
- **Publication.** For each entry the attempt generated, under a named `llm` or `activity` strategy:
  - **`render`:** the static admitted record, as before. Its gate is relaxed from "named LLM without refinement" to "named LLM or activity".
  - **`phases.<role>`**, for each role the settled attempt was granted:
    - the consumed record, when the role rendered exactly once and has evidence;
    - otherwise `{ status: "unrecorded", reason }`.
  - **Reasons:**
    - `not-consumed`: no render, or no retained evidence;
    - `multiple-renders`;
    - `unsupported`: the producer refused, i.e. `PromptInputRequestError` only. Any other error fails the publication closed, as before.
  - **Answer:** task and model source come from `resolveRenderStrategyIdentity`; the effective model is the grant's.
  - **Review:** task `visual_review`. The effective model is `resolveVisualReviewModelId(config)`. The source is `own` when `visual_review.model` is truthy, `default` otherwise, with no normalization.
  - **Roots:** `[book prompts, prompts]`, as admitted. Without a prompts root, as before, no record is written.
  - **Without phase observations:** the roles the configuration can run are marked `not-consumed`; nothing is inferred from configuration.
- **Schema.** `promptInputs.phases` is an optional `{ answer?, review? }`. Each value is a `CapturedPromptPhaseInput` or the unrecorded state. A record must sit under its own role.
  - None of these is freshness, consent, staleness or provider-execution evidence, nor a whole-section claim.
  - The existing `answer` field (the agent's static answer capture) is unchanged.
- **Unchanged:** execution, rendering, refinement, selection, guards and publication authority.
  - Unsupported records never block execution or publication.
  - The stamp drops every record. The publisher then re-attaches records only to the generated targets of the recorded origins on this base (explicit section or page re-render, missing-section fill, API stage), so a manual-origin instructed section re-render target can carry records while retained siblings and manual or editor writes carry none.
  - Editor saves cannot supply records.
  - Content equality ignores records.
  - History is unchanged.

## Verification
| Check | Result |
|---|---|
| Baseline (actual API stage route → service → runner → publication → debug versions reader; provider transport and browser replaced) | 1/1. All three phases sent their admitted v1 bytes after a mid-run save; the stored version has no `promptInputs`. |
| New API test before the change | 3/3 failed. Two failed on the missing record (`promptInputs` undefined). One failed at the second editor save with HTTP 400: with no record to echo, the fixture sent a malformed `promptInputs` holding only `output`. The fourth test was added after the implementation. |
| New API test (`storyboard-consumed-phase-provenance`) | 4/4. Stage run: initial, answer and review records equal the admitted bytes, including a render-time include and the review model's variant. A review prompt name outside the record schema gives `unsupported`. A phase engine that renders twice gives `multiple-renders`. An editor save cannot supply records, and an edited entry drops them; history is unchanged. |
| New lifecycle test (`storyboard-prompt-phases-settled`) | 3/3. Settled attempt and original evidence; a structural copy and a single root are refused; two renders are counted; unsealed revoke, replacement, failure and dispose report nothing; a sealed attempt keeps what it settled. |
| Control: production files reverted, tests kept | API 4/4 failed; lifecycle 3/3 failed. |
| Control: operation passes no phases | API 3 failed, 1 passed (editor save). Phases are marked `not-consumed`, never inferred. |
| Control: every revoke clears observations | Section re-render answer test and sealed-attempt case fail; the stage run (publishes before revoke) passes. |
| Updated existing tests | Section re-render of an activity strategy now asserts initial + answer records, where it previously asserted no record. Seven content-retention comparisons in `storyboard-targeted-reuse` (instructed trial, fresh section, AC-25 two-iteration review, unprune, ordinary page request, stage-consent batch, generated→manual) compare content without the server-owned records. Each case also asserts, per section, the record of the new version and of the earlier version: <ul><li>the earlier generated version is stored unchanged at its own version number and keeps its initial and consumed review records, with exact prompt hashes;</li><li>the missing-section fill owner carries its generated render and consumed review records; retained siblings carry no record in the new version, while the earlier version remains unchanged; outputs of an ordinary or stage-consent targeted page request carry no record because the default-page origin is not on this base;</li><li>a generated section re-render target carries its own initial and review records, one review record even after two review iterations.</li></ul> All other assertions are unchanged. Both files passed in their original form on the base. |
| Missing-section fill integration | The activity fill stores the target's initial record and consumed `answer` phase record, retains no record on the unchanged sibling in the new version, and preserves the earlier version exactly. The hard-default combined case performs a page re-render followed by a missing-section fill; each records the admitted bytes for its generated owners, with no phase key. The original two obsolete no-record expectations failed before their correction; the affected eight files then passed 154/154. |
| Focused neighbours, one file per run (19 files, including producer tests) | 555 passed. |
| `tsc --build` of types, llm, storage, pipeline, agents, api; `pnpm typecheck` | exit 0 |
| Strict no-emit compile of the new and changed tests | exit 0 |

## Not verified
- The full test suite. CLI Storyboard (no records, by design). A dynamic (context-captured) initial prompt: no record, as before, so its phases are not recorded either.
- A section whose initial record is refused keeps no `promptInputs`, so its phase records are not stored either. `render` stays required.
- Default-page, automatic-section and merge origins: those consumers are separate changes not in this base.
- Freshness, consent, staleness and provider execution: not claimed.
