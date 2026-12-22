# SPEC-0001 / #1205 design review — 6 December 2026

This record covers documentation/source review. Amendment lifecycle, reviewer roles
and implementation status live in [INDEX](../specs/INDEX.md); original #879
acceptance is separate. No runtime or release result is asserted by this PR.

## Initial revision baseline and review response

Published #1309 head before the initial response: `464962828c90df59e7e7fc4d6cfb297eb136db51`.
That read-only refresh confirmed develop `3fef211880b89ce42c23abc5502a809f900b730e`,
open draft #1309 and Alexey's [changes-requested review](https://github.com/unicef/adt-studio/pull/1309#pullrequestreview-6210883550).
The response uses a separate docs-only checkout at that published head;
application integration and producer commits are excluded. Primary checkout and
real books are untouched. SDD §3 triggers 2/3/6 are addressed by named storage/API
contracts rather than deferred implementation choices.

| Request | Revision |
|---|---|
| 1: Recipe location | A3 names `storyboard-generation-evidence`, selected page/version key, typed page/owner digests, rationale versus `OutputMetadata.input` / `OutputInputEvidence`, lifecycle and evidence-only package stability. |
| 2: Fresh-cache mechanism | A4 and ADR-024 select private candidates plus transactional exact-key accepted overlay; layer port, CAS, supersession, `.cache` meaning and restart/import/cleanup limitations are explicit. This remains the design submitted for Alexey's agreement. |
| 3: Explicit action field | A4 names route, `origin.kind` fresh allowlist, typed/automatic fields, stable target and consent transport names; full producer protocol remains #1310-owned. |
| 4: Verbatim product reply | New companion contains exact B1–B8/C1 substring from the supplied source, with truthful attribution. |
| 5: Granular acceptance | AC-20/22/27 retain parent anchors with separately unchecked lettered children (including the original full-current-page base case); parent closure requires every child. |
| Existing retry keys / zero-work copy | B8 retry feedback keys are already correct at develop and pinned by regression. The zero-work sentence is attributed to #1310, not existing develop. |
| Metadata / length / merge order | Shared `implementation: local-prototype`; original metadata untouched; repeated lifecycle prose removed. Refresh #1286 → #1310 → #1309 and resolve actual AGENTS/INDEX overlap. |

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
benchmark, paid provider run or real-book modification occurred in that documentation
source pass.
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
| `packages/llm/src/client.ts`, `cache.ts` | Exact v2/legacy lookups, retry feedback and logs exist; writes precede full caller validation/publication. Fresh operation needs exact-key acceptance/supersession outcomes coordinated with publication, not an original-key alias; A4/ADR-024 now propose a transactional exact-key overlay for technical review. |
| `apps/studio/src/components/pipeline/stages/storyboard/components/SectionEditPanel.tsx` | Existing Re-render section box, optional instructions, Cancel/Re-render. Custom-activity action disabled. No new control is needed. |
| `apps/studio/src/components/pipeline/stages/storyboard/components/StoryboardSectionDetail.tsx`, `handleRerender` | Automatic edit-diff instructions and typed prompt are combined before API submission. Nonempty downstream prompt is not proof of typed authorship; preserve explicit origin through the operation. |
| `apps/studio/src/components/pipeline/stages/storyboard/StoryboardLandingPage.tsx`; shared `LandingPageShell` | Existing Run Storyboard/Re-run; current shared protected-stage gate covers Sectioning/TOC. #1204 owns Storyboard integration and preservation copy/options; #1205 consumes it. |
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

## Review history and verification boundary

Earlier read-only Fable 5.2 planning review used actual `claude-fable-5-2`, session
`7bcc0f97-d9de-46b1-858f-2a25c6335a4d`; focused recheck of `8ba5876d` used the same
model, session `99772b43-c2f3-4602-b552-26488c0dfe90`. Those completed reports concern
the earlier draft, not this response revision. Their reconciled constraints remain:
effective import classification; count/execution parity; explicit vs automatic
caller distinction; accepted-output/retry-key separation; #1204 typed-origin ownership;
and bounded fresh-owner evidence. No #964 blanket prerequisite or stale #1201
provider gate was adopted. The earlier mechanism flexibility is superseded by
Alexey's request for the concrete A4/ADR-024 proposal.

For this revision, documentation checks compare original AC-1–16 and the historical
contract with the published parent, verify the verbatim source excerpt, all parent/
child anchors and unchecked criteria, local links, deferred issue coverage and
scope limited to documentation. Cross-amendment planning review follows the local
commit. Application tests, independent Fable5.1/Opus code reviews, hosted-head CI,
Alexey technical agreement, Elias product sign-off and release acceptance remain
separate. No source check ticks an implementation criterion.


Joint Fable5.2 recheck of the response at `85ee6bd3` identified evidence carry-forward,
ordinary-cache storage/no-cache boundaries, ADR alternatives and precise retirement
wording. The follow-up makes those explicit, retains the full-current-page AC-20n
separately from mixed AC-20d, and defers to #1310's definitive action/instruction
mapping. Recipe retirement tombstones current selection without deleting history.
INDEX responds to review requests without claiming human closure. The subsequent
focused cross-delta review is a separate coordinator checkpoint.

## Follow-up to the 16:13 UTC technical review

Read-only refresh for this follow-up confirms draft #1309 at
`7b5d9283bb27e56fb95edd6ae48f4a84007c9ffe`, develop still `3fef211880b89ce42c23abc5502a809f900b730e`,
and green published-head CI. Alexey's [latest review](https://github.com/unicef/adt-studio/pull/1309#pullrequestreview-6211747362)
resolves requests 1/3/4/5 and asks to narrow request 2. Elias's product review
remains pending. The earlier planning reviews do not approve this new delta.

| Remaining point | Concrete response |
|---|---|
| Ordinary partial-call reuse | A4/ADR-024 preserve immediate raw `.cache` writes, legacy promotion and invalidation when no exact-key overlay exists. Completed calls survive later page failure/cancel/reopen without new versioned cache rows. |
| Bounded accepted-cache history | Only accepted fresh actions introduce overlay keys. Fresh candidates and later ordinary changes to those keys share output/evidence acceptance and expected-record CAS; ungoverned ordinary retry keys stay raw. |
| Governed fallback and recovery | A governed current-key miss blocks all legacy fallback, including unprobed variants. Failed/conflicting staged acceptance retains prior output/overlay; raw ordinary successes remain. Existing masks, including malformed/prototype records, cannot be heuristically removed. `.cache` cleanup frees raw ordinary copies, not independent logs or governed history. |
| Independent verification | AC-22f/22i/24 distinguish staged acceptance from immediate ordinary caching. New unchecked AC-24a/24b isolate partial-failure reuse/history growth and cleanup/masked-fallback behavior. Original AC-1–16 and all existing amendment anchors remain. |
| Delivery agreement | A7 records direct slice PRs to a `feat/1205-…` integration branch, non-author approval and green CI for each slice, merge-develop/no-rebase history, and promotion review of otherwise unreviewed merges/conflict resolutions plus combined-head CI. #1204 remains independent and precedes #1205. |

The source basis for the ordinary-cache boundary is develop's
`packages/llm/src/client.ts` and `cache.ts`: individual request caching precedes
page publication. The narrowed overlay is a technical proposal submitted for
Alexey's review, not approval inferred from the separately authorized local
prototype. This docs-only revision includes no application or producer commits,
no new UI copy/controls, and no runtime acceptance claim. The exact B1–B8/C1
companion excerpt and deferred B2/B6/B7 scope are unchanged; B8 retry-key correctness
remains existing behavior pinned by regression.

Bounded Fable 5.2 review of `e2eabd70` and producer docs `152dcb84` completed using
actual `claude-fable-5-2`, session `ca0eb84f-98e3-459b-8913-de7428119953`, with no
permission denials. It found no material contradiction and recommended draft
re-review. Its minor consumer residuals are now explicit: the repeat-call cost of
failed governed ordinary work, transfer of existing governed records on copy/import,
manual slice approval/CI enforcement, and promotion review limited to the unreviewed
merge/conflict delta and combined-head CI. These wording corrections receive the
coordinator's separate final-delta check; this report is not human approval.

Documentation QA checks the complete committed revision ranges, original contract,
verbatim excerpt, 12 unchecked parent criteria and 35 unchecked children, links and
docs-only scope. The coordinator's final-delta check is a separate publication
checkpoint; human technical/product review and implementation checks
remain separate.

## 13 December product alignment (documentation revision)

Baseline: #1309 `89295b754d820770463a1110ddaab9fbedd716a3`, technically approved by
Alexey in [review 6213480293](https://github.com/unicef/adt-studio/pull/1309#pullrequestreview-6213480293).
Implementation #1313 remains `2fb978d8a0ae466abdc779503b69331585264fce`, approved in
[review 6241668944](https://github.com/unicef/adt-studio/pull/1313#pullrequestreview-6241668944).
Live develop was `01fbc374f4dbbedf998c4034d9caefa1cec93f9a`. These historical approvals
and hosted test/Docker/i18n success do not certify this revision or future integration.

Elias's [#1309 reply](https://github.com/unicef/adt-studio/pull/1309#issuecomment-7660519969)
is conditional: formal approval follows matching edits. A2 now consumes #1204's
manual thumbnail marker/no legacy status, both zero-work sentences/disabled Re-run,
and confirmation before same-layout protected Save & Re-run. C1 and AC-27c/f/h/i
match; AC IDs/unchecked status and original AC-1–16 are retained. Current AI reuse
alone introduces no dialog or fresh generation. Legacy-blank eligibility/counts
consume the producer contract without changing provenance, cache policy or ADR-024.
The verbatim 6 December source remains unchanged; 12 December decisions are linked
as superseding UI/Settings/release details. The producer's #1371 proposal is not
copied into this branch.

A7 records Alexey's accepted full-draft format and mandatory same release/no beta,
with #1310 → #1312 → #1309 → #1313 and post-preservation develop merge (no rebase),
content/diff verification, retarget, CI and reapproval. The narrow
[plain Save / Save & leave question](https://github.com/unicef/adt-studio/pull/1310#issuecomment-7662322709)
remains for Elias; no answer or additional UI approval is inferred here.

This PR remains docs only. No application tests, provider measurements, books or
acceptance boxes are changed by the documentation revision. Its checks cover the
committed diff, links, original contract/AC anchors, unchanged ADR and dated source.
Revised implementation, actual code reviews and composed-head six-locale/browser
checks remain separate evidence. In particular, a synthetic English 1440px fit
has not resolved Elias's reported Re-render clipping.

## 21 December decided-contract reconciliation

Same draft #1309 remains at public `89295b754d820770463a1110ddaab9fbedd716a3`;
this revision builds additively on the unpublished `6cce4dd4` UI/Settings response.
Read-only refresh found develop `5ea3588d7516b0b50d6173ac0709902e6b4dd2e7`,
#1310 at `bf40bf57`, and #1313 still `2fb978d8`. These are observation pins, not
new implementation or approval claims. Earlier pending-P1/Q1/Q4 prose above is
historical and superseded by the linked decisions in the current amendment.

A2/AC-27a consume the approved plain Save/no-run Save & leave behavior, preserving
the producer's conditional layout-safety check. A3/AC-22d reconcile the frozen-run
contract and Guillermo's dynamic-include finding: later prompt saves/history must
not alter admitted resources; generation/recipes/acceptance agree on actual bytes,
complete proof is required for reuse, and live authored-content/consent guards
remain. This corrects the previous blanket prompt-change refusal; ADR-024 exact
request keys and accepted-cache semantics do not change. The LLM-only render-effort
regression is explicitly mapped to AC-18, not claimed executed by this docs PR.

A6 records Elias's decided Storyboard-before-shipped-policy order and the later
post-D amendment including #1313. Conservative historical handling, F/#1369
receiving baselines, shared resolver inheritance and separate collapse UI keep
owners/scopes distinct. A7 records answered upgrade/release obligations without
adding installer implementation here. All 47 amendment criteria retain their
anchors and unchecked states; original body/AC-1–16, ADR-024 and the verbatim
6 December source are unchanged. Specification review, application verification,
human sign-off and release qualification remain distinct.

Actual Claude Code Fable 5.2 planning consultation (`claude-fable-5-2`, session
`bfe0e78a-78b5-4a0c-b5a9-727f62eeccbd`) completed successfully with no permission
denials. Its frozen-resource/current-proof, dependency completeness, answered-P1
and later-scope findings were reconciled in this revision. It was read-only
specification consultation, not application review, executed acceptance or human
approval; a separate frozen-text check follows the documentation commit.

The frozen-text consultation at `2f9c7fce` used actual `claude-fable-5-2`, session
`680c58af-ca09-48cf-9656-0c8d6e601b8f`, successfully with no permission denials.
It closed the planning findings and requested complete-dependency qualifiers on
fresh-owner/measurement promises and clearer later-policy timing. The follow-up
applies those qualifiers, clarifies that fresh attempts also consume captured
resources without extending replacement consent, and maps the UX impact to existing
ACs. A bounded delta recheck and documentation QA accompany the publication handoff;
none of these consultations substitutes for human sign-off or application tests.

## 22 December approval record and bounded resource clarification

Alexey [approved `8373dd89a`](https://github.com/unicef/adt-studio/pull/1309#pullrequestreview-6446543770)
and Elias [signed off on that revision](https://github.com/unicef/adt-studio/pull/1309#issuecomment-7927149713)
on 21 December. The amendment metadata records those decisions under the SDD
pre-merge procedure; original #879 metadata and acceptance limits remain separate.
All 47 amendment criteria remain unchecked. The final recording and develop-conflict
resolution needs exact-head non-author reapproval and green CI before merge.

A2/AC-27a inherit the [approved #1310 layout-switch exception and product-requested disclosure](https://github.com/unicef/adt-studio/pull/1310#issuecomment-7927110664).
#1310 owns wording and source-checked downstream scope; this revision adds no
independent UI control or generator policy. Its integration must preserve both
specs' AGENTS/INDEX entries without merging either implementation.

A3/AC-22d distinguish captured book/user inputs from identified process application
code, following [Alexey's boundary](https://github.com/unicef/adt-studio/pull/1313#issuecomment-7923435583).
The [four-source recommendation](https://github.com/unicef/adt-studio/pull/1313#issuecomment-7925790018)
removes implicit base scanning only with explicit content HTML/runtime/bundle/map
coverage, configured-source compatibility and real-page checkout/packaged parity.
These are required checks, not claims of activation or complete provider-derived
reuse. The existing ZIP-resource branch must also be qualified or removed explicitly;
export CSS generation remains separate.

Read-only source inspection at develop `e2927e60a9175fc40d787f22f11782431fa024b9`
confirmed `packages/pipeline/src/tailwind.ts` combines three explicit sources with
implicit `webAssetsDir` scanning. `apps/api/src/app.ts` retains a ZIP extraction
branch, selected by the desktop resource paths. At published consumer `2fb978d8`,
`fingerprintStoryboardReviewAssets` includes runtime source and the base bundle,
but not the base source map or the entire implicit base inventory. Reviewer empty-
content measurements are their observations; this docs pass ran no rendering,
browser, packaging or provider tests. No application code or cache policy changes.

Actual read-only Claude Code Fable 5.2 review of `2ed3d7b8c` used
`claude-fable-5-2`, session `b54d5a4c-1c63-4ea1-a64f-c6d092f9922d`, and completed
successfully with no permission denials. It found no blocker. The follow-up pins
approval to the reviewed head, separates resource identity from exact-request
cache keys, makes ZIP qualification/removal explicit, requires shared-builder changes to
preserve Studio preview and clarifies the inherited disclosure and provider-derived
proof wording. The consultation inspected the changed docs and source excerpts;
it did not verify live GitHub or run application tests. The owner separately
verified review URL/head and current-base mergeability; final-head human review,
hosted CI and application acceptance remain separate.

The focused correction recheck at `c6256b70a` used actual `claude-fable-5-2`,
session `6a3980df-67eb-4050-b000-91c58a09d785`, completed successfully with no
permission denials, and found no remaining blocker. It read the correction patch
and affected text, not a second full source audit. This final evidence-only tail
also clarifies that Studio preview preservation is required, not already tested.

The current 22 December landing sequence separates the approved specs
(#1310 → #1309) from implementations (#1312 → #1313). A1 labels the earlier
12 December combined order as historical; A7/INDEX use the current sequence.
Preservation still lands before reuse, with the same-release/no-beta requirement,
post-preservation develop merge/retarget/reapproval and separate ownership intact.
This recording change does not merge or approve either implementation.
