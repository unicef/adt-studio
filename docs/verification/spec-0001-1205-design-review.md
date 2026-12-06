# SPEC-0001 / #1205 design review — 6 December 2026

This is documentation/source inspection, not implementation or acceptance evidence.
The amendment is **draft**, has **no approvers**, and has no application changes.
Kemal's latest instruction holds publication until later review: no push, PR
creation/edit, review request, comment or merge was performed by this continuation.

## Checkout and baseline

- Dedicated checkout: `/Users/ksokolovic/Development/adt-studio-worktrees/spec-1205-regeneration`.
- Branch: `spec/1205-regeneration-scope-cache`; this worker is its only writer.
- Refreshed `origin/develop` on 6 December:
  `3fef211880b89ce42c23abc5502a809f900b730e`.
- Rebased the prior local documentation commit from
  `a9e7d35495924c0caf5c69a4a4b9b7af65d858e6` onto that base without conflicts;
  rebased predecessor is `ccc245ff`. Develop's intervening #1235 only removed an
  unused extraction helper/re-export, with no changes to the inspected UI paths.
- The primary checkout, its historical untracked drafts, unrelated branches and
  real books were not edited. All documentation edits remain in this checkout;
  fetched source snapshots and proposed PR text stay in local evidence files.
- Spec-amendment lane, SDD §3 triggers 2/3/6: recipe evidence, cache acceptance,
  authorship propagation and reuse change shared contracts/invariants. No new
  screen, prompt selector, button or user-visible wording is introduced here.

## Decision source and supersession

Read the complete `elias-decisions-20261206.json` supplied in the coordinator's
local evidence. Attribution is **Elias's decision supplied by Kemal on 6 December
2026**. No public comment URL was supplied, and none is invented. The text records
product direction; the concrete amendment still needs Alexey (@rechkunov) technical
review and Elias (@elasticsounds) product sign-off. Existing SPEC-0001 approvers and
merged PR #879 do not approve this amendment.

The revised appendix replaces the unpublished 2 December proposal and AC-17–38 /
S1–S9. It now defines twelve unchecked immediate ACs (AC-17–28) for Storyboard
B1/B3/B4/B5 and the B2/B7/C1 boundaries. B8 policy deferrals and retry-key rejection
are recorded. Broad B2/B6/B7 remain later, after remaining #1204 #736/#747/#649;
B6 generator reuse needs its own amendment. No full #1205 closure is claimed.

#1204 Storyboard preservation lands first and must not depend on #1205. Preparation
and review may run in parallel. #1206 / SPEC-0012 source alignment stays separate;
#888 is reference only, not a stack to restore. Existing Save & Re-run and #1254
stay separate. The old proposed D1–9 product-answer gates are removed: supplied
answers are resolved, while concrete contract review and implementation remain pending.

## Source review and coverage

Read AGENTS, SDD, invariant registry, relevant guidelines/architecture/ADR material
and merged SPEC-0001/0002/0003 in the initial source pass; refreshed the relevant
instructions and code after the rebase. Fetched issue bodies and comments on
6 December; all six original source issues were byte-equal to the 2 December
snapshots. #1205 remains open, no comments, last updated 24 November. #1204 and
#1206 remain open. Closed source issues are superseded requirements, not evidence
that this amendment is implemented.

| Source | Concrete coverage / boundary |
|---|---|
| [#735](https://github.com/unicef/adt-studio/issues/735) | Actual input comparison, shared context, persistence and accepted-output evidence in immediate Storyboard ACs; full eleven-stage scope retained as a later ledger. |
| [#619](https://github.com/unicef/adt-studio/issues/619) | Existing section trial after plain prompt Save, captured identities/versions/consent; new page/multi-section/book trial selectors remain later. |
| [#1085](https://github.com/unicef/adt-studio/issues/1085) | No duplicate versions or retry drift on untouched current pages; 11-page fixture protocol. Concurrency deferred; original-key retry alias rejected. |
| [#837](https://github.com/unicef/adt-studio/issues/837) | Accepted refinement reuse and honest existing review result/status; 95-page fixture protocol. Sampling/stopping changes deferred. |
| [#731](https://github.com/unicef/adt-studio/issues/731) | Existing supported section action always fresh, including empty/repeated instructions; exact-key accepted write-through and recovery. |
| [#131](https://github.com/unicef/adt-studio/issues/131) | Save remains free; existing downstream markers/actions are the offer. No new prompt or implicit Translate from Speech; broad downstream/group integration later. |
| [#1204](https://github.com/unicef/adt-studio/issues/1204) | Page authorship, preservation, existing-box consent, revert and whole-page replacement interface; independent prerequisite, not amended by this branch. |
| [#1206](https://github.com/unicef/adt-studio/issues/1206) | Actionable source alignment stays separate; accepted-source evidence is reused, not a competing sync design. |

Historical #1085/#837 counts in the amendment come from those issue records. No
benchmark, paid provider run or real-book modification occurred in this task.
The earlier assignment PDF is historical context; the 6 December product reply
and latest coordinator instructions supersede its broader implementation plan.

## Implementation map

Paths refer to exact develop base `3fef211880b89ce42c23abc5502a809f900b730e`.
They identify reuse and gaps; they do not assert that the proposed code exists.

| Current owner | Inspected behavior and consequence |
|---|---|
| `packages/types/src/pipeline.ts` | Stage/step source of truth; any capability lookup stays derived, with existing locked-stage and active-window restrictions. |
| `packages/pipeline/src/storyboard-source-state.ts` | Stable-owner source evidence and selected-owner publication exist; full effective generation-recipe evidence is still needed. |
| `packages/pipeline/src/storyboard-publication.ts` | Captures window/input/output guards and atomic page pairs; current commit writes staged output. Add no-op/evidence handling through this boundary, preserving layout-switch atomicity. |
| `apps/api/src/services/stage-runner.ts`, `runStoryboardStep` | Currently renders pages without complete accepted-recipe skip; B1 requires pre-render eligibility/reuse. |
| `apps/api/src/services/page-edit-service.ts`, `reRenderPages` | Current section rerender uses positional request plus stable owner/version checks and ordinary cache. Fixed/positioned section/instruction requests are refused; preserve that boundary. |
| `packages/pipeline/src/web-rendering.ts`, `render-llm.ts`, `visual-review.ts` | Serial sections; renderer → refinement → final-HTML answers. Deterministic template/answer cases exist. Keep bounded last-valid behavior and distinguish valid output from review approval. |
| `packages/llm/src/client.ts`, `cache.ts` | Exact v2/legacy lookups, retry feedback and logs exist; writes precede full caller validation/publication. Fresh operation needs staged exact-key acceptance/supersession, not an original-key alias. |
| `apps/studio/src/components/pipeline/stages/storyboard/components/SectionEditPanel.tsx` | Existing Re-render section box, optional instructions, Cancel/Re-render. Custom-activity action disabled. No new control is needed. |
| `apps/studio/src/components/pipeline/stages/storyboard/components/StoryboardSectionDetail.tsx`, `handleRerender` | Automatic edit-diff instructions and typed prompt are combined before API submission. Nonempty downstream prompt is not proof of typed authorship; preserve explicit origin through the operation. |
| `apps/studio/src/components/pipeline/stages/storyboard/StoryboardLandingPage.tsx`; shared `LandingPageShell` | Existing Run Storyboard/Re-run and confirmation. #1204 owns preservation copy/options. |
| `StoryboardSettings.tsx`, `use-stage-settings-bar.ts`, `FloatingSaveBar.tsx`, `AuthorshipBadge.tsx` | Prompt tabs already use plain Save; existing Save & Re-run remains; shared badge wording is Edited manually / Legacy · protected. |
| Existing catalog/output services and `source-generation-state.ts` | Later B2/B6/B7 reuse candidates only; no generator policy implementation is approved by this draft. |

## Refreshed PR references

Read-only GitHub snapshots include body, comments, reviews, exact head/base and
state. Refresh again before implementation; none of these PRs is a blanket
prerequisite or approval of this amendment.

| PR | State and head on 6 December | Coordination limit |
|---|---|---|
| [#888](https://github.com/unicef/adt-studio/pull/888) | Open, `d9dac25357dd971e4c970ebf19edc778468fb976`; base `spec/629-prompt-persistence` at `a1259013aa2a19bcc6f19e9a28fbc3a42e760e04` | Source classifier belongs to #1206. Prior source inspection found retry result aliasing to original key and per-call promotion; do not import those behaviors or revive the stack. |
| [#956](https://github.com/unicef/adt-studio/pull/956) | Open, `f05f39425f9eaca013191f0aea157965dceb42e2`; reported base `develop` at `a9e7d35495924c0caf5c69a4a4b9b7af65d858e6` | Latest technical review requests changes (6 December). Updated proposal includes persisted skip/restore behavior; coordinate identity, cancellation and coverage only, without adopting its policy or implicit downstream work here. |
| [#964](https://github.com/unicef/adt-studio/pull/964) | Open, `ba10cfcbfd19016ea8a20056b6cc870de882d294`; base `develop` at `3fef211880b89ce42c23abc5502a809f900b730e` | Resolved effective render/answer/review models, options and cache keys. Elias approved that PR on 5 December and requested renewed Alexey review; neither applies to this draft. |
| [#879](https://github.com/unicef/adt-studio/pull/879), [#880](https://github.com/unicef/adt-studio/pull/880), [#884](https://github.com/unicef/adt-studio/pull/884) | Merged; refreshed heads `811d14751d6e01a8262d3e34466c1f45875b8ca1`, `89a65f0677288be266ea448b231c1ca21dc30235`, `d9dddd58d261a06d0e5a54a9fcb05f992a55137a` | Preserve delivered catalog, preservation and source/publication contracts and their recorded acceptance limits. |

## Reconciliation points for human and Claude review

1. **Identical HTML can change authorship.** Accepted typed instructions confer
   manual protection even when HTML is unchanged; retain the generated baseline
   for revert while avoiding duplicate content versions on ordinary runs.
2. **Instruction origin must survive the existing combined-prompt path.** Automatic
   edit-diff text cannot accidentally confer manual authorship. Settings changes
   never remove an existing manual classification.
3. **Fresh is bounded by supported LLM actions.** No fixed/template paid calls or
   enabling custom activities. Preserve missing-output truth and untouched-owner
   evidence; neither kept output nor task success certifies missing coverage.
4. **Exact-key acceptance needs a coherent publication boundary.** Retry lineage,
   superseded original/legacy entries and crash recovery must agree with page
   publication before the existing action exposes fresh behavior.
5. **Unknown freshness is not unknown authorship.** Explicitly known-AI pages
   without usable recipe evidence conservatively rebuild on a requested ordinary
   run, then gain reusable evidence on success. This includes pages written by
   #1204 before #1205. The first run may cost despite unchanged content; manual,
   unknown-authorship and imported protected pages stay protected. No evidence
   migration invents equivalence, changes authorship or runs on book open.
6. **Fresh-section retention survives mixed page evidence.** Fresh empty-instruction
   A with current inputs stays unchanged and costs no calls while an ordinary run
   completes missing/outdated B. A's acceptance cannot certify B; genuine changes
   to A's consumed inputs can permit regeneration. AC-20/22 cover atomic merges,
   honest coverage and B failure/cancel. The prior blanket exclusion of reuse
   within a changed page was removed to satisfy B3 without new selection UI.

These are engineering checks, not unanswered product-decision gates.
The coordinator's first Fable 5.2 invocation failed authentication before review;
no model review or verdict occurred. No retry, substituted model or local Claude
consultation was performed here. Fable 5.2 planning triangulation remains pending
restored sign-in; Fable 5.1/Opus code reviews apply when implementation exists.
Actual outputs/model identity must be recorded when those consultations run.

## Documentation verification and limits

Passed `git diff --check` against the recorded base and a one-off Python contract
check: seven added local links/anchors, unchanged historical contract body, twelve
distinct unchecked ACs with planned checks, B1–B8/C1 coverage, six original
source-issue rows, metadata/registry agreement, explicit known-AI missing-recipe
fallback and exactly five documentation files. The checker scopes links to
additions because the existing ADR template contains an intentional SPEC-NNNN
placeholder. Local output: `20261206/documentation-check.json` in the worker's
source-review evidence directory; no check marks an implementation AC complete.

No runtime tests, build/typecheck, UI/Lingui commands, benchmark or live-provider
checks are claimed for this documentation-only change. Hosted CI has not run for
this unpublished branch. Technical approval, product sign-off and release
acceptance remain pending and distinct. Publication and reviewer requests are
held by Kemal's latest instruction; the proposed PR body is prepared locally.
