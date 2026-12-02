# SPEC-0001 / #1205 design review — 2026-12-02

This is documentation-source inspection, not implementation or acceptance evidence.
The amendment is **draft**, has **no approvers**, and authorizes no new behavior.
No application code, book, historical draft or sibling branch was changed.

## Checkout and lane

- Repository: `unicef/adt-studio`.
- Exact base: `origin/develop` at `a9e7d35495924c0caf5c69a4a4b9b7af65d858e6`,
  freshly fetched on 2026-12-02.
- Dedicated checkout: `/Users/ksokolovic/Development/adt-studio-worktrees/spec-1205-regeneration`.
- Branch: `spec/1205-regeneration-scope-cache`.
- The primary checkout remains on `feature/618-validation-fix-routing`; its
  historical untracked spec drafts and `tmp/` were preserved. Existing worktrees
  were inventoried before creating this checkout. The managed worktree tool could
  not locate the source repository on its host; Git created this clean worktree.
- Spec-amendment lane, SDD §3 triggers 2/3/4/6. Selection, accepted-output reuse,
  fresh cache behavior and saved evidence change a contract. Existing catalog
  behavior is referenced rather than specified again.

## Source review

Read the fetched AGENTS, SDD process, guidelines, invariant registry, relevant
architecture/ADR 023–025/028 material and merged SPEC-0001/0002/0003. The live
source bodies and every issue comment were fetched on 2026-12-02:

| Source | Live state at inspection | Use |
|---|---|---|
| [#1205](https://github.com/unicef/adt-studio/issues/1205) | Open; no comments | Complete requirement/acceptance map; selection/cache ownership |
| [#735](https://github.com/unicef/adt-studio/issues/735) | Closed as superseded | All-stage freshness, input context, persistence and honest fallback |
| [#619](https://github.com/unicef/adt-studio/issues/619) | Closed as superseded | Prompt trials by page/section/book; owner comment requires identity/version/consent guards |
| [#1085](https://github.com/unicef/adt-studio/issues/1085) | Closed as superseded | 11-page reproduction; two optional speedups remain unapproved |
| [#837](https://github.com/unicef/adt-studio/issues/837) | Closed as superseded | 95-page/367-call evidence, refinement drift and suggested experiments |
| [#731](https://github.com/unicef/adt-studio/issues/731) | Closed as superseded | Empty/repeated instructions, read bypass and write-through question |
| [#131](https://github.com/unicef/adt-studio/issues/131) | Closed as superseded | Explicit downstream updates, including captions and associated quizzes |
| [#1204](https://github.com/unicef/adt-studio/issues/1204) | Open; no comments | Pending Storyboard classification/consent ownership; no product answers inferred |
| [#1206](https://github.com/unicef/adt-studio/issues/1206) | Open; no comments | SPEC-0012 source alignment and actionable divergence stay separate |

The assignment PDF extraction at `.local-docs/next-step-plan-20261130/sources/team-assignments.txt`
(lines 108 onward; recommendations around 268) is historical priority/context.
Its immediate #619/#1085/#731 slice guides the order; its proposed answers are
not approval. The current kickoff supersedes its older combined #1205/#888 plan.

GitHub reports #879 merged 2026-10-22, #880 merged 2026-11-02 and #884 merged
2026-11-23. SPEC-0001's front matter and INDEX still say `in-review`; the draft
preserves that historical metadata and explicitly separates the new proposal.
It does not fabricate an integration approver, tick old acceptance checks or
claim a release passed. SPEC-0003 includes the approved Extract re-run amendment
and #1220's 2026-12-01 clarification; these are respected in the stage map.

## Implementation map

Paths refer to the exact base above. Inspection supports design/reuse decisions;
none of these rows asserts tests executed in this assignment.

| Current owner | What is reusable / what remains |
|---|---|
| `packages/types/src/pipeline.ts` | Eleven stages and output-kind mapping; derive implementation capabilities/order here, not from a new hand-coded list. Imported-ADT stages remain locked. |
| `packages/types/src/output-freshness.ts`; `packages/pipeline/src/output-freshness.ts` | Output identities, input/review evidence, selectors, replacement receipts and status vocabulary already exist. Extend conventions, do not invent stale flags. |
| `apps/api/src/services/catalog-output-service.ts`, `output-review.ts`; `packages/pipeline/src/catalog-translation.ts` | Existing input/protection/status projection, authoritative storage locations and entry selection. Preserve locale namespaces and fixed source windows. |
| `packages/pipeline/src/source-generation-state.ts` | Actual glossary/quiz/TOC input collectors and Keep/publish receipts. Generator algorithms are currently distinct from catalog regeneration. |
| `packages/pipeline/src/storyboard-source-state.ts` | Stable owner source bases, fixed input signatures, inheritance after saves and selected-owner publication. Reuse for semantic source state; add recipe evidence without redefining divergence. |
| `packages/pipeline/src/storyboard-publication.ts` | Existing active-window capture, input/output guards and page-pair transaction. Current commit loop writes every staged rendering; acceptance-bound cache promotion and no-op handling are absent here. |
| `packages/pipeline/src/sectioning-window.ts` | Actual active page list and mandatory part range. A selection cannot expand that range or guess IDs from PDF numbering. |
| `apps/api/src/services/stage-runner.ts`, `runStoryboardStep` | Ordinary Storyboard iterates all pages; no complete accepted-recipe skip. Reuse writer/publication, page concurrency, failure and progress mechanisms. |
| `apps/api/src/services/page-edit-service.ts`, `reRenderPages` | Existing page and positional-section rerender paths, within-operation version checks and stable merge. New selection must bind IDs/versions before admission; cache is currently ordinary. Fixed section/instruction requests are refused. |
| `packages/pipeline/src/web-rendering.ts`, `renderPage` | Serial sections with shared page context; fixed/template paths differ from LLM generation. This is why section concurrency cannot simply multiply the current page concurrency. |
| `packages/pipeline/src/render-llm.ts` | Render → visual refinement → final-HTML answers; ordering answers are deterministic. Preserve generated activity identities and actual dependency order. |
| `packages/pipeline/src/visual-review.ts` | Retains valid HTML when a proposed revision fails structural validation; bounded loop/feedback can still incur calls. Final `approved` is distinct from structurally valid output. |
| `packages/llm/src/cache.ts`, `client.ts` | v2 keys bind provider/backend/strategy; conditional legacy lookup, retry messages and logs. Writes occur before all caller-level validation/publication. New acceptance staging is needed for fresh operations. |
| `apps/api/src/services/storyboard-publication.test.ts`, `output-review-run.integration.test.ts`; pipeline `catalog-execution.test.ts` | Existing regression boundaries to extend. They are not proof of the unimplemented amendment. |

## Open PR reference assessment

Live metadata, bodies, comments and review submissions were fetched; these heads
must be refreshed again when an implementation slice touches their paths.

- [#888](https://github.com/unicef/adt-studio/pull/888): open at
  `d9dac25357dd971e4c970ebf19edc778468fb976`, head
  `spec/515-sectioning-storyboard-sync`, base `spec/629-prompt-persistence`,
  79 changed files. The body still describes local-only partial work; its
  publication comment supersedes that historical statement. Neither the body,
  later claimed acceptance nor old CI proves compatibility with today's develop.
  Read-only inspection used the local checkout at the matching head.
  `sectioning-sync.ts` offers exact-owner, structural/placeholder classifier ideas
  (it attributes #581); that belongs to #1206 and is not needed to invent a new
  source baseline here. Client force-fresh read-bypass and filesystem transport
  tests are useful reference. Its client writes the accepted retry into both
  retry and original keys and promotes at individual call completion; those
  choices do not meet proposed D4 or page-publication acceptance. Adapt test
  cases to the new decision rather than importing the stack or its approvals.
  The October 16 review requests source-divergence visibility and asks to coordinate
  out-of-sync selection with #619; it does not approve this amendment. The current
  #1205/#1206 boundary governs that split.
- [#956](https://github.com/unicef/adt-studio/pull/956): open at
  `7bb33c81de87e309b5b8ac9216e108c6b344d1eb`, head
  `fix/572-skip-individual-page`, base `develop`. Shared paths are stage-runner,
  page-edit-service, decisions/skip/resume and run/task status. Agree operation
  identity and late-result rejection when those files change; this spec does
  not implement its skip/resume feature or depend on the whole PR.
  The live review requests changes on lane/overlap, resume admission after the
  rendering listener exits and persistence wording. A historical passing test
  count in the PR body does not settle those findings.
- [#964](https://github.com/unicef/adt-studio/pull/964): open at
  `e4da121bad66fe40fb80c8588e3fabc54d6689ae`, head
  `feature/gpt-6.1-sol-prompts`, base `develop`. Shared paths include LLM client/cache,
  effective task config/builders, render/answer/review model resolution and the
  stage/targeted runner. Its latest review reports code ready while lane/title
  fields still need attention; this is not approval by this assignment. The
  amendment binds actual resolved models/settings and does not prescribe model
  defaults or assume a provider migration is pending.

## Decisions and next handoff

The normative draft contains the full matrix, AC-17–38 and slices S1–S9.
Product/maintainer review must ratify accepted-output reuse, fresh write-through,
no-op semantics, the rejection of original-key retry aliasing, the concurrency and
sampling/early-stop deferrals, disclosed fallback and explicit downstream actions.
#1204 must supply the approved classification/consent interface. Later quiz
unchanged-group reuse also needs an explicit SPEC-0002 policy reconciliation;
that is not a first-Storyboard prerequisite. No unresolved answer is treated as
approval, and no PR should claim the immediate slice completes #1205.

Next: coordinator reviews this concrete amendment, obtains the applicable product
and non-author maintainer review, then dispatches the smallest approved slice
from fresh develop. #1206/#888 stays a later independent source-alignment stream.
This chat has not opened a PR or sent GitHub/Slack/email messages.

## Documentation validation

- `DEVELOPER_DIR=/Library/Developer/CommandLineTools git diff --check`: passed.
- A one-off Python check passed for all 22 unique unchecked criteria (AC-17–38),
  a planned check for each, D1–9, all six source issues in the coverage matrix,
  all eleven stages derived from the current `StageName` definition, added local
  links/anchors, matching SPEC-0001/INDEX historical status, separate draft
  amendment metadata and the exact five-file documentation scope.
- The first whole-document link scan encountered the existing ADR template's
  literal `SPEC-NNNN-short-slug.md` placeholder. The final scan checks introduced
  links and anchors, avoiding a claim that historical/template links were fixed.
- No runtime tests, typecheck, application build, UI/i18n commands or benchmark
  runs were needed or executed for this documentation-only change. Hosted CI,
  product/non-author approval and release verification remain unperformed.

## Proposed review text (not posted)

**Title:** `SPEC-0001: define selected regeneration and accepted cache behavior (#1205)`

After a small source or prompt edit, Storyboard still renders unchanged pages and
can append identical versions or change reviewed HTML after retries. This draft
extends SPEC-0001 with selected page/section execution, accepted-output reuse,
no-op publication and an explicit fresh attempt whose cache writes become usable
only after guarded publication. It retains SPEC-0002 preservation ownership and
SPEC-0003 source baselines, active windows and atomic page/layout publication.

Issue: #1205. Lane: spec amendment (SPEC-0001), SDD §3.2/3/4/6.
Tier: no `tier:` label set on #1205 at inspection; its `priority: P1` and
`roadmap: next` labels do not establish a tier. Owner: @ksokolovic.

Please review D1–9 in A4, especially:

- accepted-output reuse before request caching and no content version for equal output;
- explicit fresh read bypass plus publication-bound exact-key write-through;
- reject retry answers under the original request key; defer section concurrency,
  sampling changes and first-structural-failure early stop pending measurement;
- minimum #1204 consent interface and the later quiz-policy reconciliation;
- truthful stage/window/context fallback and the remaining all-stage work.

The document includes all six source-issue requirements, AC-17–38, repeat-run
benchmarks and small implementation PR slices. No application behavior is
implemented and no acceptance criterion is claimed closed. Existing approved
catalog behavior is referenced; #1206 source alignment remains SPEC-0012/#888.

Verification: documentation diff/whitespace, local links, criteria numbering and
stage/source coverage checks; source and live issue/PR inspection at the recorded
base. Not verified: runtime tests/build, actual benchmark reproductions, paid
providers, browser/desktop/Docker behavior, hosted CI, human approval or releases.
The amendment is draft with no approvers; no merge or issue closure is requested.
