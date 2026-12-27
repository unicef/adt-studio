---
id: SPEC-0034
title: Measured deliverable 9.3 coverage baseline
status: in-review
owner: "@ksokolovic"
approvers: []
issues: ["#1496"]
prs: []
adr: ""
created: 2026-12-27
updated: 2026-12-27
---

## Problem and consumer

Maintainers need a trustworthy packages/API/UI baseline against deliverable 9.3's
unchanged 80/70/50 targets to select actual uncovered behaviors. A policy or installed
reporter alone does not deliver this result. At develop
`3a200ccf9eaa3b919893c61f2bb14450824d04c4`, root `vitest.config.ts` defines nine
projects, `package.json` runs build-backed Vitest, and CI has no coverage step.
No current coverage percentage is asserted.

Spec lane applies under SDD §3 triggers 4 (coverage dependency) and 6 (measurement contract).
All choices below are proposed for @rechkunov's review; approval is not presumed.

## Proposed measurement and ownership

Use executable line coverage, reporting statements/functions/branches as diagnostics.
For each canonical source file, union hit lines across projects against one executable
line set, then sum covered/total per group. Pass inclusively when
`covered * 100 >= threshold * total`; zero denominators, missing files or incomplete
runs cannot pass. A custom inventory-aware summary supplies the group result.
Do not average percentages or count source and compiled output twice.

| Group | Proposed population | Target |
|---|---|---|
| Packages | All six packages' authored src code, including runtime schemas | 80% |
| API | apps/api/src and apps/publish-service/src | 70% |
| UI | Studio, adt-runtime reader, desktop renderer src, authored assets/adt/**/*.js (currently auto-fit.js; normative globs below) | 50% |
| Separate reports | Desktop main/preload and authored tooling | No contractual target proposed |

Include unimported production files. Explicitly exclude tests/test support,
declarations/typecheck-only files, generated route tree/catalogs, dependencies and
identified vendored code. Non-JS assets are outside executable-line metrics. Do not
exclude index.ts, CLI entry points or difficult code wholesale. Desktop's six current
tests are main-only; renderer code remains in UI despite no matching renderer tests.
Acceptance of the host/tooling exclusion and aggregate rather than per-package gates
is required before measurement is treated as contractual evidence.

Nine projects must be reconciled by executed file set against the same-SHA inventory:
studio, adt-runtime, api, publish-service, publish-service-worker, desktop, packages,
assets and main-scripts. Assets currently matches no tests; record that explicitly
without omitting its authored production JS. Historical test counts are not a baseline.

### Existing contribution #489

Refreshed #489 remains OPEN at `433c9d30f9f87a155dc0681df13569ae5e0d7e53`,
authored by TestesQa, with Eliezir/flamurbeqiraj requested reviewers. Its older closing
comment is not an ownership transfer; its later Cypress comparison remains separate.
Preserve its Electron/E2E/browser/accessibility work and attribution.

Proposed disposition for Alexey to confirm: @ksokolovic delivers only measurement,
using the author's coverage-summary/reporting ideas with attribution if reuse is
agreed. No change to #489's branch, harness, review roles or framework decision.
Before overlapping implementation, record in this spec the maintainer-confirmed disposition: agreed selective reuse,
author-provided measurement changes consumed for the baseline, or explicit maintainer
authorization of independent measurement implementation without reusing #489 scripts.
The third outcome preserves TestesQa attribution and existing contribution; it is not
a transfer of #489 or permission to change that branch. No silent takeover.
Overlaps are root vitest.config.ts, package.json, pnpm-lock.yaml,
scripts/coverage-summary.mjs (only if reuse is agreed) and .github/workflows/ci.yml.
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

AC-1/3: focused scripts/coverage-93-report.test.mjs (name changes only after agreed reuse) cases tagged AC-n, including missing
project/file and duplicate-path fixtures. AC-2: existing package, API bridge, Studio
and worker tests with a focused counter-map assertion check tagged AC-2. AC-4:
retained hosted/isolated full run and artifact audit. AC-5: CI result/artifact checks
including failure-path fixtures. Tests should verify evidence correctness, not mirror
application implementation merely to increase percentages.

## Rollout and decisions required

1. Alexey (@rechkunov) reviews metric, populations/exclusions, ownership split and CI rollout.
   Resolve these blocking questions before status becomes approved and merge of this spec PR into develop.
2. Same owner implements compatibility plus measurement and publishes the actual
   baseline/results in the instrumentation PR. Infrastructure without that receipt
   does not close AC-4. Implementation starts only after this spec is approved on develop, the recorded ownership decision is resolved, merge of this spec PR into develop is confirmed, and decision 4’s ADR disposition is satisfied.
3. Maintainers select behavior work from measured deficits through existing owners.
   9.3 remains open until all targets pass and maintained enforcement is agreed.
   Propose report-only reporting for the initial below-target baseline, then enable
   required target enforcement once gaps close; Alexey must confirm this rollout.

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

Use this proposed source glob manifest, expanded against git-tracked files at the run SHA:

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
publication-limits, internal/prompt-phases to prompt-phases-internal and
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
exercise both modes and incomplete-map refusal. The policy rollout must be confirmed
before approval; no low threshold is substituted for 80/70/50.

AC-4 is an evidence-only acceptance audit, not an artificial unit test. Commit a compact
summary under docs/verification/coverage-93-baseline.md with exact SHA, commands, versions,
metrics, deficits, exclusions, parity results and links/checksums. Preserve raw maps,
JSON results, LCOV and HTML in a maintainer-approved durable repository artifact archive; an expiring Actions upload alone does not close AC-4. Select and record
the archive destination before the full run. No product release/tag is created by this
spec. Preserve diagnostic runs separately from accepted baselines.

## Review decision register and coordination

Requested decision owner: @rechkunov; requested by 2026-12-30 (review deadline, not an
assumed commitment). For each unresolved item the default is to keep the spec in-review
and affected implementation parked, never approval by elapsed time:

1. Ratify the metric, aggregate versus per-package gates, exact populations/exclusions
   and cross-project attribution.
2. Ratify report-only first and later required enforcement; select durable artifact storage.
3. Choose and record one of the three measurement-only #489 dispositions above; identify
   any author agreement relied on, or the explicit independent-implementation authority.

4. @rechkunov decides whether this establishes a standing ADR; if yes, record the
   approved ADR before implementation, otherwise record why this spec is sufficient.

Record each decision, date and source review link in this file before approval.
@ksokolovic remains the proposed measurement executor; no transfer is established yet.
Do not require an invented author response deadline: @rechkunov resolves coordination
and records the bounded authority before shared config writes. If unresolved, park
implementation; unrelated TestesQa work continues.
Use scripts/coverage-93-report.mjs by default. Reusing #489's script/path is conditional
on the recorded disposition; preserve attribution in adapted source and commit message,
with an author-confirmed Co-authored-by trailer where appropriate. Do not infer consent
from the old closing comment. Shared root config/manifest/lock/CI changes still require
the coordination decision regardless of script name. apps/publish-service/vitest.config.ts
is an additional expected implementation surface, not a known #489 overlap.

This spec is the proposed durable measurement policy; ADR follow-up in docs/DECISIONS.md
must be recorded with human approval before implementation if ratified as a standing
decision. No ADR is represented as accepted by this proposal. The contractual target is
tracked in #1496; no private contract document is published or implied by that issue.
Single-provider implementation estimate remains 9–12 source/config/documentation files including focused
tests; split-provider instrumentation adds a second dependency/run path and equivalence
checks (roughly 3–5 additional files), so is not the default approved scope.
