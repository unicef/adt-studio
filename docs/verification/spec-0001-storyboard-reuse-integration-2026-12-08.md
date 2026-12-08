# Storyboard reuse integration evidence — 8 December 2026

This supplements the [original acceptance map and measurements](spec-0001-storyboard-reuse-implementation-2026-12-07.md) for the same draft [#1313](https://github.com/unicef/adt-studio/pull/1313). Alexey approved `4191bab31b150078a76aca54c5efac2910c5ff75` and accepted the complete-draft format. The new integration requires fresh technical review and exact-head hosted CI; that earlier approval is not attributed to this tree. Elias's product sign-off on [#1309](https://github.com/unicef/adt-studio/pull/1309) and [#1310](https://github.com/unicef/adt-studio/pull/1310) remains separate. No spec status or acceptance checkbox changes here.

## Source and behavior

The final runtime head is `95e58379250d3e4549f30d8fe959c43fd3cfd6a5`, integrating producer `58414a7984eb1f96be6d04051f01e08b2a40f86d` and develop `fea67630edd5416a23e763ca6d8e8df1cda7dad2` additively. Published `4191bab3` and rehearsal `55818fe8` remain recoverable. Producer publication pin `9a6fad58cc385fed2d194c12eba86b6142f6fccc` is integrated at `a8ffdb032be22a272b7488419e34bb9640f8a81a`: only stronger route-test assertions and the producer verification note differ from the runtime-tested tree. The consumer publication documentation tail is recorded separately in PR metadata.

Develop's #964 inference settings now share normalization with reuse fingerprints: actual render/review model, structured-output strategy, fitted reasoning effort, temperature, provider options and initial timeout. Genuine input changes can invalidate earlier evidence; successful acceptance is needed before subsequent reuse is proven. This is not a promise of one paid attempt.

For #956, a new explicit ordinary run/retry can clear a current AI page's saved skip without generation. The publisher retains admitted scope separately from remaining work. The runner checks original admission, effective classification, selected version and fresh physical-input/recipe evidence inside the same synchronous transaction as the diagnostic write. No rendering, recipe or accepted-cache version is created. Replacement consent, manual/unknown/imported output, layout switching, cancellation or changed evidence cannot take this shortcut. A full-run proof conflict conservatively stops before unrelated paid work and retains skips.

The existing retry control consumes the authoritative scoped `workPageIds` projection, including zero work; it grants no permission and is not fetched through ordinary polling. Targeted retry retains current fresh section A while filling stale B, preserving A's HTML and evidence. Retry remains ordinary. Only the existing supported explicit section action is fresh.

The producer's final Skip/Resume correction is composed with generation state: unaccepted Skip discards both staged output and the private session; completed ungoverned raw calls remain reusable. A fixed-page Resume queues a new preparation and render, including when Skip/Resume happened before its first publication callback. Original admission is checked again; no fixed provider call is introduced. A layout switch cannot accept a skipped staged page, and Stop prevents delayed skipped-attempt settlement from restarting work. A late Skip on already accepted output clears only transient broker state. Queued reflowable Skip/Resume stays in its original concurrency slot; only pages already reached by that queue can start a resumed attempt, avoiding duplicate calls and overwritten abort controllers.

## Meaningful checks

Exact selected commands, heads, patch hashes, durations and exit codes are in the [command record](spec-0001-storyboard-reuse-integration-2026-12-08.json). All Vitest invocations use at most two workers. These are affected selections, not a new whole-repository run.

| Source | Check | Result |
|---|---|---|
| `91ac920c` | 47-file affected selection | 893 passed; 12 failures in four test fixtures retained below |
| `f2056bea` test patch on `91ac920c` | All four corrected files | 128 passed |
| `f2056bea` test patch on `91ac920c` | Real HTTP live Skip/Resume | 1 passed: two generation sessions, one cancellation log, one raw cache hit, one publication |
| `8377556b` and `e1b2d2b1` test patches | Whole/targeted mixed A/B retention; mixed full-run acknowledgement; current-page input race before stale work | Both parameter instances passed at each recorded patch |
| `31f03e61` test patch | Fixed current-output acknowledgement and cancelled retry | 1 passed without credentials/provider calls or content/evidence versions |
| `8a18be4b` | Stop, staged Skip and real fixed-renderer Skip/Resume | 7 passed |
| `fad0ea2b` | Five-file final affected selection | 232 passed |
| `fad0ea2b` | Build, typecheck, Studio build, lint, extraction and strict six-locale compilation | Passed; lint has two existing warnings, no errors |
| `95e58379` | Queued/live/fixed/Stop/staged route selection; entire Storyboard detail host file | 19 + 54 passed |
| `95e58379` | Build and typecheck after the queue guard | Passed |
| `a8ffdb03` | Stronger producer fixed/queued assertions | 10 passed; runtime source identical to `95e58379` |

The initial failures were incomplete older mock prompts/output ownership and mock responses missing the new scoped work projection. Production validation and assertions were retained while fixtures were corrected. The initial duplicate-parameter TypeScript merge error and its successful correction also remain in the local evidence archive. An additional incoming fixed-retry host fixture lacked the scoped work projection; that test-only correction is covered by the full 54-test host run. A local merge command hit the Xcode license gate before its environment override, leaving a transient test conflict in `24f28fcb`; `95e58379` repairs it and is the checked/reviewed source, with no verification claimed at the transient commit. No timeout was raised to make these checks pass. The consumer-only committed diff is whitespace-clean; comparing all the way from historical `4191bab3` also exposes four unchanged develop/producer whitespace warnings, which are not consumer fixes.

Final extraction reports 5,426 messages, zero missing translations across en/pt-BR/es/fr/sq/uk, and no catalog drift. Consumer changes add no UI copy or locale delta over the producer. The separate `apps/adt-runtime` typecheck passed at `91ac920c`; that package is unchanged in subsequent tails. The `8a18be4b` to `fad0ea2b` change is callback indentation only (`git diff -w` is empty).

Focused assertions cover effective inference parity; selected/owner/physical-byte proof; consent/protected/cancelled refusal; current skip-only acknowledgement alongside real stale work; retained fresh sections under targeted retry; raw cache reuse across abandoned sessions; original-admission live resume; Stop; same-layout and atomic layout-switch Skip/Resume; and fixed no-work retry. The original 47-criterion acceptance map remains a historical source-linked record, not a claim that contribution-only criteria or product acceptance were newly closed.

## Independent review

Read-only Claude Code 2.1.337 reviews of `91ac920c` used actual `claude-fable-5-1` (session `e7583735-f5e7-4ab7-93aa-87892ba3bb80`) and `claude-opus-5-5` (session `f789e3e3-832f-4efc-b316-b57a90817614`). Both completed successfully with no permission denials; neither received the other's conclusions. They confirmed the inference/currentness/cache composition. The Stop-after-Skip/Resume and staged-Skip findings were reconciled with the producer owner. Conservative full-run refusal was retained and tested; targeted A/B and positive mixed acknowledgement coverage was added.

The suggested credential mismatch was not reproduced in supported transport: both action-preview and run paths use `readProviderCredentials`, the default registry is shared, and `buildLLMCredentials` returns `options.credentials` unchanged. Changed endpoint credentials between requests may legitimately change currentness/counts. Same-run resume of an admitted no-work page cannot render or write evidence: its callback has no work target and the broker only removes transient state. This is separate from the guarded diagnostic acknowledgement performed by an explicit run.

At `fad0ea2b`, independent actual `claude-fable-5-1` (session `c4efe225-4ad8-4b2f-bf70-c37293946ddc`) and `claude-opus-5-5` (session `bad0e50e-7bcd-44b8-837d-2a8151237b13`) rechecked the final producer/session tail successfully without permission denials. Opus identified the older queued-resume race and Fable identified the missing host-fixture projection; both were corrected at the final runtime head. Independent tiny-delta rechecks at `95e58379` used actual `claude-fable-5-1` (session `be9086f7-84a2-4b0c-a5e2-073879b68aca`) and `claude-opus-5-5` (session `fa22021b-7d9d-40ed-a7d5-6e631cdc5e1a`). Both completed successfully with no permission denials and no remaining defect found. They were source-only; neither ran tests or read the other review. Opus could not write a plan/exit-plan with its restricted read-only tool set; the requested review output was returned. Its fixture-membership qualification was independently resolved: p1 is selected manual, p2 protected unknown, and p3 generated eligible work. The later producer tail strengthens test assertions only and passed the affected 10-case selection.

A direct API Skip of a non-work page can leave a transient status marker until a later run; the Studio exposes Skip only for missing output during a run. This inherited API-only advisory neither generates output nor clears the durable saved skip through a no-work Resume. No new permission or Skip UX policy is introduced.

## Limits and delivery

Controlled transports used disposable fixtures; no paid provider or real book was used. Prior 11/95-page measurements and copied-book evidence remain historical at their recorded heads, with their synthetic-token, fixture-richness and packaging limits. No new performance claim or broad optimization is made here. Measurement-first action admission/planning work is [#1328](https://github.com/unicef/adt-studio/issues/1328). Local checks are not hosted CI or release certification.

The draft stays stacked on preservation for a consumer-only diff. Preservation remains independently deliverable; same-release delivery is a recommendation, not a dependency from #1204 to #1205. After preservation lands, merge current develop into reuse without rebasing reviewed history, verify equivalent producer content and every resolution delta, retarget to develop, rerun hosted CI and request reapproval. Retargeting alone after a squash is insufficient. No reuse-to-preservation merge, release or issue closure is proposed. Broad B2/B6/B7, optional B8 tuning and the other deferred amendment scope remain deferred.
