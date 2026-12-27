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

Spec lane applies under SDD §3.4 (coverage dependency) and §3.6 (measurement contract).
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
| UI | Studio, adt-runtime reader, desktop renderer src, assets/adt/auto-fit.js | 50% |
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
Before overlapping implementation, record maintainer-confirmed coordination with
TestesQa in this PR: either agreed selective reuse by this owner, or author-provided
measurement changes consumed by this owner for the baseline. No silent takeover.
Overlaps are root vitest.config.ts, package.json, pnpm-lock.yaml,
scripts/coverage-summary.mjs and optionally .github/workflows/ci.yml.
#489's json-summary alone lacks line maps needed for union; its V8 4.0.18 proposal
cannot simply replace the current worker-aware route.

## Bounded implementation and compatibility

Prefer one matched @vitest/coverage-istanbul provider for locked Vitest 4.1.9;
worker pool is 0.18.8 and already uses cloudflareTest inside defineProject.
Prove root coverage settings reach the worker project, workerd counters are collected,
and Node/worker paths canonicalize consistently. Use existing room integration tests
for room.ts worker counters; room.test.ts imports room-ticket.ts, not room.ts.
Use room-ticket.ts for shared-file counter union and verify actual runtime hits.

Workspace exports resolve dist, while relative tests load source. First prove a
coverage-only source resolution map covering every exported subpath and app alias
preserves module/mock identity and instrumented counters. Keep production exports
unchanged. If it fails, investigate instrumented built output with source maps;
do not publish a plausible-looking partial baseline. A mixed V8/Istanbul alternative
requires demonstrated equivalent executable-line sets before any gate.

Expected implementation: root config/package/lockfile, a focused grouped reporter and
its tests, concise run instructions, and CI artifact collection. Rough scope: 5–8
files excluding generated lockfile, under the 1000-line review budget; revise scope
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
  inclusive integer boundaries and rejection of missing/incompatible/zero maps.
- [ ] AC-4: Publish a complete pinned baseline: raw coverage-final.json, summary,
  LCOV/HTML, test results, exact commands/tool versions/config/lock hashes, exclusions,
  per-group covered/total and exact deficits to 80/70/50. A below-target result is
  a delivered baseline, not completion of deliverable 9.3.
- [ ] AC-5: Maintained CI reporting fails for invalid/incomplete evidence; the agreed
  threshold gate reports below-target results honestly, with no lowered thresholds.

AC-1/3: focused scripts/coverage-summary.test.mjs cases tagged AC-n, including missing
project/file and duplicate-path fixtures. AC-2: existing package, API bridge, Studio
and worker tests with a focused counter-map assertion check tagged AC-2. AC-4:
retained hosted/isolated full run and artifact audit. AC-5: CI result/artifact checks
including failure-path fixtures. Tests should verify evidence correctness, not mirror
application implementation merely to increase percentages.

## Rollout and decisions required

1. Alexey reviews metric, populations/exclusions, ownership split and CI rollout.
   Resolve these blocking questions before status becomes approved and parent merge.
2. Same owner implements compatibility plus measurement and publishes the actual
   baseline/results in the instrumentation PR. Infrastructure without that receipt
   does not close AC-4. No new implementation permission request once scope is settled.
3. Maintainers select behavior work from measured deficits through existing owners.
   9.3 remains open until all targets pass and maintained enforcement is agreed.
   Propose artifact-only reporting for the initial below-target baseline, then enable
   required target enforcement once gaps close; Alexey must confirm this rollout.

Rollback removes the measurement job/config/provider without changing production
exports or test behavior; retain historical receipts. No storage/schema migration,
pipeline graph, prompt contract or registered product invariant changes are intended.
No E2E framework selection, preservation/reader work, C/1206 fixes, performance
benchmarks or unrelated test repairs belong in this slice. Failures are reported and
routed to their owners rather than hidden or repaired opportunistically.
