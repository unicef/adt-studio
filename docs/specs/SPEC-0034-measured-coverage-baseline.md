---
id: SPEC-0034
title: Measured deliverable 9.3 coverage baseline
status: approved
owner: "@ksokolovic"
approvers: ["@rechkunov"] # https://github.com/unicef/adt-studio/pull/1497#pullrequestreview-6533745061
issues: ["#1496"]
prs: []
adr: ""
created: 2026-12-27
updated: 2026-12-28
---

## Problem and consumer

Maintainers need a trustworthy packages/API/UI baseline against deliverable 9.3's
unchanged 80/70/50 targets to select actual uncovered behaviors. A policy or installed
reporter alone does not deliver this result. At develop
`3a200ccf9eaa3b919893c61f2bb14450824d04c4`, root `vitest.config.ts` defines nine
projects, `package.json` runs build-backed Vitest, and CI has no coverage step.
No current coverage percentage is asserted.

Spec lane applies under SDD §3 triggers 4 (coverage dependency) and 6 (measurement contract).
The four policy decisions below were ratified by @rechkunov on 2026-12-28.
The original spec was approved and merged in #1497. Any in-review amendment below
retains its own approval gate.

## Proposed measurement and ownership

Use executable line coverage, reporting statements/functions/branches as diagnostics.
For each canonical source file, union hit lines across projects against one executable
line set, then sum covered/total per group. If remapped executable line sets differ
for one source file across project transforms, the entire baseline is incomplete
until the transforms/maps are reconciled and the same line set is demonstrated.
Do not select the favorable map, select an owning-project map, union denominators,
or drop the conflicting file/project. Retain each conflicting map and project identity
as diagnostics; both CI modes exit nonzero and AC-4 stays open. AC-3 must test this
refusal with differing statement-start sets, including partially overlapping sets.
Only hit lines are unioned after executable-line-set equality is established. Pass inclusively when
`covered * 100 >= threshold * total`; zero denominators, missing files or incomplete
runs cannot pass. A custom inventory-aware summary supplies the group result.
Do not average percentages or count source and compiled output twice.

| Group | Proposed population | Target |
|---|---|---|
| Packages | All six packages' authored src code, including runtime schemas | 80% |
| API | apps/api/src and apps/publish-service/src | 70% |
| UI | Studio, adt-runtime reader, desktop renderer src, authored assets/adt/**/*.js (currently auto-fit.js; normative globs below) | 50% |
| Separate reports | Desktop main/preload and authored tooling | No contractual target |

Include unimported production files. Explicitly exclude tests/test support,
declarations/typecheck-only files, generated route tree/catalogs, dependencies and
identified vendored code. Non-JS assets are outside executable-line metrics. Do not
exclude index.ts, CLI entry points or difficult code wholesale. Desktop's six current
tests are main-only; renderer code remains in UI despite no matching renderer tests.
The host/tooling exclusion and aggregate rather than per-package gates are ratified;
a valid measured receipt is still required for contractual evidence.

Nine projects must be reconciled by executed file set against the same-SHA inventory:
studio, adt-runtime, api, publish-service, publish-service-worker, desktop, packages,
assets and main-scripts. Assets currently matches no tests; record that explicitly
without omitting its authored production JS. Historical test counts are not a baseline.

### Existing contribution #489

Refreshed #489 remains OPEN at `433c9d30f9f87a155dc0681df13569ae5e0d7e53`,
authored by TestesQa, with Eliezir/flamurbeqiraj requested reviewers. Its older closing
comment is not an ownership transfer; its later Cypress comparison remains separate.
Preserve its Electron/E2E/browser/accessibility work and attribution.

Decision 3 authorizes @ksokolovic to implement measurement independently, without
reusing #489's scripts. TestesQa retains #489's branch, E2E/browser/accessibility work,
reviewers and attribution. This is not a transfer or permission to change that branch.
Use scripts/coverage-93-report.mjs; do not adapt scripts/coverage-summary.mjs.
Shared configuration overlaps remain root vitest.config.ts, package.json,
pnpm-lock.yaml and .github/workflows/ci.yml; authority for measurement-only changes
comes from the linked decision review, not the old closing comment.
#489's json-summary alone lacks line maps needed for union; its V8 4.0.18 proposal
cannot simply replace the current worker-containing test configuration.

## Bounded implementation and compatibility

Prefer @vitest/coverage-istanbul pinned exactly to the resolved Vitest version (currently 4.1.9);
worker pool is 0.18.8 and already uses cloudflareTest inside defineProject.
Prove root coverage settings reach the worker project, workerd counters are collected,
and Node/worker paths canonicalize consistently. Use existing room integration tests
for room.ts worker counters; room.test.ts imports room-ticket.ts, not room.ts.
Use room-ticket.ts for shared-file counter union and verify actual runtime hits.

Workspace exports resolve dist, while relative tests load source. First prove a
coverage-only source resolution map covering every exported subpath and app alias
preserves module/mock identity and instrumented counters. Keep production exports
unchanged. If it fails, stop baseline implementation and propose a time-boxed experiment under SDD §3; any change to the single-Istanbul/source-resolution design requires a spec amendment before implementation. Investigate instrumented built output with source maps only in that experiment;
do not present a partial diagnostic report as an accepted baseline. A mixed V8/Istanbul alternative
requires demonstrated equivalent executable-line sets before any gate.

Expected implementation: root config/package/lockfile, a focused grouped reporter and
its tests, concise run instructions, and CI artifact collection. Rough scope: 9–12
files including focused tests, excluding generated lockfile, under the 1000-line review budget; revise scope
before growing it. Single-provider is preferred over two runs/providers and a more
complex equivalence/merge path. No general test framework or static catalog project.

Start with at most two workers and one measurement process in an isolated checkout.
Run targeted compatibility checks before one full baseline, in a resource window
coordinated with active work or an isolated hosted runner. Record peak resources,
duration, limits, failures and skips; do not run broad concurrent local suites.
No live paid provider calls or production book mutation.

## Acceptance criteria and test plan

- [ ] AC-1: Inventory reconciles all nine projects and all included source files at
  the execution SHA; missing/extra files and zero-match projects are explicit.
- [ ] AC-2: Worker/root-config and source/dist smoke checks demonstrate actual
  counters, canonical identities, unimported-file zero coverage and preserved mocks.
- [ ] AC-3: Reporter tests prove union without double-counting, weighted totals,
  inclusive integer boundaries and rejection of missing/incompatible maps or zero-total contractual groups.
- [ ] AC-4: Publish a complete pinned baseline: raw coverage-final.json, summary,
  LCOV/HTML, test results, exact commands/tool versions/config/lock hashes, exclusions,
  per-group covered/total and exact deficits to 80/70/50. A below-target result is
  a delivered baseline, not completion of deliverable 9.3.
- [ ] AC-5: Maintained CI reporting fails for invalid/incomplete evidence; the agreed
  threshold gate reports below-target results honestly, with no lowered thresholds.

AC-1/3: focused scripts/coverage-93-report.test.mjs cases tagged AC-n, including missing
project/file and duplicate-path fixtures. AC-2: existing package, API bridge, Studio
and worker tests with a focused counter-map assertion check tagged AC-2. AC-4:
retained hosted/isolated full run and artifact audit. AC-5: CI result/artifact checks
including failure-path fixtures. Tests should verify evidence correctness, not mirror
application implementation merely to increase percentages.

## Rollout and decisions required

1. The four decisions and original approval are recorded; #1497 merged into develop.
   Any subsequent design amendment must be approved and merged before its implementation.
2. Same owner implements compatibility plus measurement and publishes the actual
   baseline/results in the instrumentation PR. Infrastructure without that receipt
   does not close AC-4. Implementation starts only after this spec is approved on develop, merge of this spec PR into develop is confirmed, with dependency justification recorded in the implementation PR per decision 4.
3. Maintainers select behavior work from measured deficits through existing owners.
   9.3 remains open until all targets pass and maintained enforcement is agreed.
   Use report-only reporting for the initial below-target baseline, then enable
   required target enforcement once gaps close, as ratified.

Rollback removes the measurement job/config/provider without changing production
exports or test behavior; retain historical receipts. No storage/schema migration,
pipeline graph, prompt contract or registered product invariant changes are intended.

## Non-goals

No E2E framework selection, preservation/reader work, prompt-persistence or #1206 fixes, performance
benchmarks or unrelated test repairs belong in this slice. Failures are reported and
routed to their owners rather than hidden or repaired opportunistically.

## Measurement details required for approval

The denominator is Istanbul's remapped source line map (one line per statement-start
location, combining multiple statements on that line). List zero-line type/re-export
files without treating them as errors; the zero-denominator refusal applies per
contractual group. Attribution follows source path, never the project executing it:
API tests may contribute to UI or packages.

Use this ratified source glob manifest, expanded against git-tracked files at the run SHA:

| Group | Include |
|---|---|
| Packages | packages/*/src/**/*.{ts,tsx,js,mjs,cjs} |
| API | apps/{api,publish-service}/src/**/*.{ts,tsx,js,mjs,cjs} |
| UI | apps/{studio,adt-runtime}/src/**/*.{ts,tsx,js,mjs,cjs}; apps/desktop/src/renderer/**/*.{ts,tsx,js,mjs,cjs}; assets/adt/**/*.js |
| Separate | apps/desktop/src/{main,preload}/**/*.{ts,tsx,js,mjs,cjs}; scripts/**/*.{ts,js,mjs,cjs}; apps/*/scripts/**/*.{ts,js,mjs,cjs} |

Exclusions: **/*.{test,spec}.{ts,tsx,js,mjs,cjs}, **/__tests__/**,
**/test/**, **/test-fixtures/**, **/*.d.{ts,mts,cts}, **/*.typecheck.ts,
apps/studio/src/routeTree.gen.ts, apps/*/src/locales/**, assets/adt/libs/**.
Generated dist/out/bundles and dependencies are not source populations. Any additional
source exclusion or changed population requires a reviewed amendment; future authored
JS in assets/adt/modules is included, not silently dropped. Keep the expanded path list
with run artifacts rather than committing an enormous catalog.

AC-1 uses per-project JSON test results to compare discovered and completed test-file
sets with project include/exclude globs at the same SHA. Separately reconcile raw
coverage map source paths with the source manifest. A merged coverage map alone cannot
prove project execution. Record all skipped cases/files with reasons; existing skips
are visible limits, not executed proof. Unexpected missing files, new skips, failures,
timeouts, killed workers or missing maps make a baseline incomplete. A recorded expected-zero assets test project is not a missing-project failure; its
production source still requires denominator entries. Existing skips
need explicit maintainer disposition in the baseline review; do not auto-pass them. Recurring CI compares skips against the last maintainer-accepted
versioned skip list stored with the baseline summary; new skips require review, not an
automatic reference update.
An incomplete report may be published as diagnostic evidence, but cannot close AC-4.
Route unrelated failures to their owners and resume after their resolution.

AC-2 compares pass/fail/skip sets of the instrumented and normal build-backed suite
at the same SHA (reuse a complete matching hosted receipt if available). Run sequentially,
not concurrently. Source aliases must cover each project explicitly, including the
separate worker config, without assuming inherited root resolve settings. Derive exact
subpath mappings from exports: color maps to commenter-color, limits to
publication-limits, internal/prompt-phases to prompt-phases-internal,
@adt/llm ./internal/prompt-store to ./dist/prompt-store-internal.js (source
prompt-store-internal.ts), and
internal/book-writer to book-writer-internal. Check singleton and partial-mock behavior.
A coverage-only timeout increase is allowed only with recorded instrumented/uninstrumented
comparison showing overhead, no behavioral change and a fixed documented cap; timeout
failures cannot be converted to skips. Default remains existing project timeouts.

Built bundles and spawned processes are not automatically instrumented. Inventory affected
tests in the baseline receipt, disclose missing subprocess counters, and retain the
corresponding authored source in the denominator at zero unless valid counters exist.
Never imply package/build execution parity solely from green source tests.

AC-5 has two explicit modes: report-only exits zero for a complete below-target baseline,
but emits exact deficits and a not-met status; enforcement exits nonzero below target.
Both modes exit nonzero for invalid/incomplete evidence or test failure. CI integration
is required, not optional. A passing report-only job is not 9.3 acceptance. Unit fixtures
exercise both modes and incomplete-map refusal. The ratified rollout never substitutes a low threshold for 80/70/50.

AC-4 is an evidence-only acceptance audit, not an artificial unit test. Commit a compact
summary under docs/verification/coverage-93-baseline.md with exact SHA, commands, versions,
metrics, deficits, exclusions, parity results and links/checksums. Preserve raw maps,
JSON results, LCOV and HTML as a zip attached to #1496. Record its link and checksums
in the committed summary. Following decision 2, keep each attachment within 25 MB;
split larger archives into parts and record every checksum. An expiring Actions upload
alone does not close AC-4. No product release/tag is created. Preserve diagnostic runs
separately from accepted baselines.

## Review decision register and coordination

Decision owner: @rechkunov, 2026-12-28. All four decisions are recorded from
[review 6533346168](https://github.com/unicef/adt-studio/pull/1497#pullrequestreview-6533346168)
at head `1e8b2eb094e961ac86bead97cd9dd9f3997ddab9`:

1. **Metric/groups/populations/attribution ratified:** Istanbul executable line
   coverage, hit-line union per source file only after executable-line-set equality, aggregate Packages/API/UI 80/70/50,
   listed source globs/exclusions, attribution by source path rather than test project.
2. **Rollout/storage ratified:** report-only for first below-target baseline, required
   enforcement after gaps close, no lowered thresholds. Raw-evidence zip attached to
   #1496; link/checksums in docs/verification/coverage-93-baseline.md. Split above 25 MB
   and checksum each part.
3. **Independent measurement, no #489 reuse authorized:** @ksokolovic may implement
   measurement without #489 scripts. TestesQa retains branch, E2E/browser/accessibility
   work, reviewers and attribution. No ownership transfer.
4. **No ADR required:** this spec is sufficient for the scoped measurement contract.
   Justify the new @vitest/coverage-istanbul dev dependency in docs/DECISIONS.md in
   the implementation PR, as Principle 5 requires.

The requested export-mapping and executable-line-set clarifications were approved
in review 6533745061 and #1497 merged as 61c836537. Later amendments retain separate review.
Same owner continues after approval and parent-coordinated merge into develop.
apps/publish-service/vitest.config.ts is an expected implementation surface, not a
known #489 overlap. The contractual target is tracked in #1496; no private contract
is published or implied by that issue.

Single-provider implementation estimate remains 9–12 source/config/documentation files including focused
tests; split-provider instrumentation adds a second dependency/run path and equivalence
checks (roughly 3–5 additional files), so is not the default approved scope.

## Proposed amendment: retain project coverage evidence (2026-12-28)

Amendment status: **in review**; the existing approved policy remains unchanged.
Implementation of the observer below waits for @rechkunov approval and merge.

### Measured reason

Compatibility work on source `61c83653735282c0d6099055d0f58b2ff260b138`
with Vitest/Istanbul 4.1.9 and worker pool 0.18.8 passed 84 room tests both normally
and instrumented, and 166 identity tests in both modes with identical pass/fail/skip
sets. Real workerd counters and canonical source paths were observed. Isolated maps
matched executable-line sets for 115 Node/worker files and 389 files across package,
API, Studio and reader smoke runs. These are scoped checks, not a full baseline.

The installed Istanbul provider remaps each project/environment, then immediately
merges its map into a combined map. Istanbul FileCoverage.merge adds statement
locations present in either map; the combined report can therefore conceal a line-set
disagreement. Vitest deletes its temporary raw files after reporting. The standard
coverage-final.json alone cannot enforce the approved AC-3 refusal with project identity.
An independent source/receipt review confirmed this; no actual mismatch was observed
in the isolated smoke maps. Reporter/CI/full-baseline implementation is parked.

### Proposed bounded change

Permit `provider: "custom"` only as the Vitest adapter setting for a thin observer
around the exact-version Istanbul provider. It must retain the same Istanbul
instrumenter, source aliases, transforms, remapping and merge algorithm; no V8 or
second instrumentation engine. Capture each **post-remap project/environment map**
and the uncovered-file map separately, before merge, with project/environment identity.
Also retain each instrumented file’s pre-remap statementMap and identity, including
explicit empty maps. No observed instrumentation is not an empty-map proof: a manifest
file never instrumented remains incomplete. The uncovered-file map participates in
line-set equality checks just like every project/environment map; it cannot silently
define a different denominator.
Use only public package exports with a fail-closed assertion on the pinned version.
If no suitable exported extension point exists, stop and report that finding; do not
patch installed dependencies, copy a provider implementation, or silently change design.

Before baseline work resumes, rerun only the existing room smoke and prove the captured
maps merge to the same semantic coverage map as the vanilla provider for equivalent
inputs. Account for runtime-dependent hit counts by comparing one observer run's
captured-map merge against that same run's normal final report; compare statement,
function/branch locations and hit-line sets with vanilla. Any location or hit-line set
difference fails the proof; only runtime-dependent hit counts may differ.
The captured-map merge versus same-run final-map equality is a fail-closed check on
every run, including the full baseline, not only this smoke. Include an unimported
source fixture to exercise the uncovered-map path in the smoke. The observer may
write evidence but may not change counters or omit files. AC-3 continues
to reject differing executable-line sets before any aggregate calculation.
Add focused AC-2/AC-3 checks for identity retention, equal-map non-interference and
incompatible-map refusal. This is one small adapter, not a replacement coverage framework.

### Zero-line evidence and generated artifacts

Two publish entry files containing `export default createApp()` or
`export default createBookHostApp()` were absent from final maps. This is **not yet a
proven remapping defect**: Istanbul may give export declarations no statement counter.
Retain their instrumenter's pre-remap statementMap. An empty map is a disclosed zero-line
file under the already-ratified metric; a nonempty map lost after remapping remains an
incomplete-baseline blocker. Partial statement loss during remapping also blocks the
baseline until every lost statement is reconciled to its canonical source location.
Do not rewrite production entry code, exclude either file,
or use a source-text heuristic as proof. The baseline must explicitly disclose that
executable default-export calls may be invisible to this statement-start-line metric.
Apply instrumenter-derived zero-line evidence to absent manifest files generally.

Build-generated assets were also matched by filesystem globs. Continue excluding only
generated/non-source artifacts as already approved, and fail reconciliation if a tracked
source path is removed by an additional filesystem guard such as assets/adt/*.bundle.*.
Guards apply only to provider filesystem includes and may remove only untracked
generated paths; the git manifest remains authoritative. Keep guards visible in the
run manifest; no new authored-source exclusion is approved.

Archive all pre-remap, project/environment and uncovered maps with AC-4 evidence under
the already-approved 25 MB split/checksum attachment rule. Allow two additional adapter/
test files (revised estimate 11–14 files excluding lockfile), still under the review budget.

### Decision and continuation

Requested decision: @rechkunov ratifies this evidence-only observer and the explicit
zero-line diagnostic rule; until approved and merged, the observer/full baseline remain
parked. No threshold, group, source attribution, skip policy, #489 ownership, production
export or dependency addition changes. Same owner then completes the bounded proof,
implements the grouped reporter, and runs/publishes the actual baseline and deficits.
If the proof fails, preserve the diagnostic receipts and return the concrete failure;
do not weaken the denominator or claim infrastructure delivery as completion of 9.3.
