# Storyboard reuse implementation evidence — 7 December 2026

This is verification evidence for the complete draft implementation of [#1205](https://github.com/unicef/adt-studio/issues/1205), under the pending [SPEC-0001 amendment #1309](https://github.com/unicef/adt-studio/pull/1309). It consumes [#1204](https://github.com/unicef/adt-studio/issues/1204) and the pending producer contract [#1310](https://github.com/unicef/adt-studio/pull/1310). Elias’s decisions were supplied by Kemal on 6 December; product sign-off on the concrete amendments remains pending. No spec status, approval or acceptance checkbox is changed here.

## Review format and scope

On 7 December, Kemal authorized publishing the complete preservation and reuse implementations as separate draft PRs while product sign-off is pending. This complete-draft format is an explicit change from the earlier slice-PR agreement with Alexey. The five-slice map below is retained as a review guide, not as an assertion that Alexey accepted the new format or this implementation. Automated checks and consultations do not supply human technical/product acceptance, merge or release permission.

The reuse draft targets `feat/1204-storyboard-preservation-review`, so its application diff contains only the consumer work. The publication branch starts at the verified application head and merges the producer’s documentation-only publication tail additively; no rebase, runtime edits or repeated runtime suite are required for those documentation changes. Exact publication head/base belong to the PR metadata. After preservation lands, merge current `develop` into this reuse branch without rebasing the reviewed history; verify that the producer content is equivalent, inspect/test any resolution delta, retarget reuse to `develop`, then rerun required hosted CI. A squash changes ancestry: simply retargeting does not prove that the reviewed consumer-only diff is preserved.

- Immediate behavior: B1 actual-input reuse before paid work/version writes; B3 existing supported section Re-render/Regenerate freshness and accepted-result retention; B4 consumes the producer’s typed-origin/manual-protection contract; B5 retains existing review results/status.
- Scoped B8 evidence pins existing exact request/retry-key behavior and truthful attempt logs; no concurrency, sampling or stopping-policy change. Scoped C1 keeps prompt Save separate from trial/cancellation; existing Save & Re-run follows the producer contract.
- Broad B2/B6/B7, quiz/glossary/TOC policy, new controls/dialogs, book-wide fresh actions, #1206/SPEC-0012/#888 and general #1254 remain deferred. The wider original issue is not closed by this draft.

## Exact source and check boundaries

- Consumer application head: `85b3100622eb0b7289d269d735c9acfe835a5f29`.
- Producer application base: `40d3d0ff0b962ac1eda08161e47f5c033e3f44e4`; develop reference: `18a53b356b5f7f50122fa193fb9746cf1bc3caa1`.
- Preserved original consumer reference: `4a36cf58615b4f595ca944da2a9a11b00b0bcb3e`.
- The complete application tree equals that original reference plus explicit producer corrections, the bounded planning-asset memo, non-retaining/path-checked measurement instrumentation, unused-import cleanup and exact test-title tags. No stale prototype specification files are copied into the application range.

| Slice guide | Verified application prefix | Actual tested prefix | Size | Affected result |
|---|---|---|---:|---|
| 1 | `fd38d23c65f99037883deeb6efdefdab5235b6e4` | `d7334481eca7fc44aa60429349b79baef0f80819` | 7 files / 699 changed lines | Tests  501 passed (501) |
| 2 | `678ede9f9da8b90e686a127b87f3cf359a1a4d24` | `7a1e0c390e6e5056a8dcf2a99cf2875f40d91d18` | 9 files / 786 changed lines | Tests  19 passed (19) |
| 3 | `a63bedaaa2b5103f896ad2042ea2f0057f40f633` | `bc862a032d0cb812978ed43fe3a5d0cfc31f0438` | 23 files / 866 changed lines | Tests  212 passed (212) |
| 4 | `7aa4f4cec264216e9c6808913918250a62b23483` | `6dfb783b4f6ac381b3da13968d5b6c2e4f192340` | 17 files / 791 changed lines | Tests  113 passed (113) |
| 6 | `85b3100622eb0b7289d269d735c9acfe835a5f29` | `41a5862a4c0e81297aabf5845c9c502aa08a028a` | 10 files / 880 changed lines | Tests  1127 passed (1127) |

Order is 1, 2, 3, 4, 6: the former small slice 5 was folded into 3 (package warning refresh/retained readers) and 4 (matching counts/consent/execution activation). Each original assembled prefix had an isolated `pnpm clean`, `pnpm build`, `pnpm typecheck` and its meaningful affected selection. Dependencies resolved inside that checkout, not to prototype build output.

Commands, required opt-in environments, selected test files, exact heads, exit codes and durations are in the [command record](spec-0001-storyboard-reuse-implementation-2026-12-07.json). Only host-specific checkout/evidence destinations are generalized; inputs and selected test paths are unchanged. The combined **71-file affected selection** passed **1,127 tests** at `41a5862a4c0e81297aabf5845c9c502aa08a028a`; it is not an unfiltered full-repository run. Runtime closeout at `a408607e50e6f2285ac0d9aaef15bd5f67763264` passed:

- `pnpm build`, `pnpm typecheck`, Studio build and runtime typecheck;
- 72 focused producer-tail tests and both real-asset 11/95-page measurement cases;
- `pnpm lint` (zero errors, two existing warnings) and strict Lingui compilation for en/pt-BR/es/fr/sq;
- disposable copied-book export/history and held-provider responsiveness smoke checks.

No consumer UI strings changed. Source-equivalence checks account for the producer’s final small UI/test tail and the measurement-only correction. The final consumer head then changes only 62 test titles in 17 files: masking only literal `it`/`test` title arguments yields byte-identical remaining execution/assertions/imports and unchanged declarations for every prefix. Independent coordinator verification agrees. Vitest collection at the final application head enumerated 357 instances across 18 mapped files and matched all 83 proof references and exact tags. No broad runtime suite was repeated for titles or these publication documents.

## Acceptance evidence map

All 47 parent/child entries are mapped below. Source links refer to the final application tree. Composite AC-20/22/27 depend on their children; AC-27i is an explicit static scope check rather than a fabricated runtime test. Each proving test has exact `AC-n:` prefixes, and inherited `SB-AC` tags remain intact. This evidence map does not tick acceptance criteria or grant approval.

| Criterion | Proving tests / source |
|---|---|
| AC-17 | [generation-run:67](../../apps/api/src/services/storyboard-generation-run.test.ts#L67); [generation-run:487](../../apps/api/src/services/storyboard-generation-run.test.ts#L487) |
| AC-18 | [generation:31](../../packages/pipeline/src/__tests__/storyboard-generation.test.ts#L31); [generation:42](../../packages/pipeline/src/__tests__/storyboard-generation.test.ts#L42); [generation-service:30](../../apps/api/src/services/storyboard-generation-service.test.ts#L30) |
| AC-19 | [generation-run:187](../../apps/api/src/services/storyboard-generation-run.test.ts#L187); [generation-run:88](../../apps/api/src/services/storyboard-generation-run.test.ts#L88); [generation-run:67](../../apps/api/src/services/storyboard-generation-run.test.ts#L67) |
| AC-20 | Composite: all child criteria listed in this table must hold. |
| AC-20a | [generation-run:405](../../apps/api/src/services/storyboard-generation-run.test.ts#L405); [generation-review:152](../../apps/api/src/services/storyboard-generation-review.test.ts#L152) |
| AC-20b | [generation-run:217](../../apps/api/src/services/storyboard-generation-run.test.ts#L217) |
| AC-20c | [generation-run:405](../../apps/api/src/services/storyboard-generation-run.test.ts#L405); [publication-preservation:61](../../packages/pipeline/src/__tests__/storyboard-publication-preservation.test.ts#L61) |
| AC-20d | [generation-run:199](../../apps/api/src/services/storyboard-generation-run.test.ts#L199); [generation-run:465](../../apps/api/src/services/storyboard-generation-run.test.ts#L465); [generation-run:125](../../apps/api/src/services/storyboard-generation-run.test.ts#L125) |
| AC-20e | [generation-run:199](../../apps/api/src/services/storyboard-generation-run.test.ts#L199) |
| AC-20f | [StoryboardSectionDetail:908](https://github.com/unicef/adt-studio/blob/4191bab31b150078a76aca54c5efac2910c5ff75/apps/studio/src/components/pipeline/stages/storyboard/components/StoryboardSectionDetail.test.tsx#L908); [generation-run:405](../../apps/api/src/services/storyboard-generation-run.test.ts#L405) |
| AC-20g | [preservation.integration:118](../../apps/api/src/routes/storyboard-preservation.integration.test.ts#L118); [generation-run:309](../../apps/api/src/services/storyboard-generation-run.test.ts#L309) |
| AC-20h | [preservation.integration:90](../../apps/api/src/routes/storyboard-preservation.integration.test.ts#L90); [generation-run:309](../../apps/api/src/services/storyboard-generation-run.test.ts#L309) |
| AC-20i | [SectioningOverview.preservation:37](https://github.com/unicef/adt-studio/blob/4191bab31b150078a76aca54c5efac2910c5ff75/apps/studio/src/components/pipeline/stages/storyboard/components/SectioningOverview.preservation.test.tsx#L37); [generation-run:309](../../apps/api/src/services/storyboard-generation-run.test.ts#L309) |
| AC-20j | [generation-run:309](../../apps/api/src/services/storyboard-generation-run.test.ts#L309); [generation-run:125](../../apps/api/src/services/storyboard-generation-run.test.ts#L125); [publication:558](../../apps/api/src/services/storyboard-publication.test.ts#L558) |
| AC-20k | [generation-run:350](../../apps/api/src/services/storyboard-generation-run.test.ts#L350) |
| AC-20l | [generation-run:321](../../apps/api/src/services/storyboard-generation-run.test.ts#L321) |
| AC-20m | [generation-run:350](../../apps/api/src/services/storyboard-generation-run.test.ts#L350) |
| AC-20n | [generation-run:501](../../apps/api/src/services/storyboard-generation-run.test.ts#L501) |
| AC-21 | [generation-run:217](../../apps/api/src/services/storyboard-generation-run.test.ts#L217); [preservation.integration:214](../../apps/api/src/routes/storyboard-preservation.integration.test.ts#L214) |
| AC-22 | Composite: all child criteria listed in this table must hold. |
| AC-22a | [admission:39](../../packages/pipeline/src/__tests__/storyboard-admission.test.ts#L39); [publication:348](../../apps/api/src/services/storyboard-publication.test.ts#L348) |
| AC-22b | [admission:39](../../packages/pipeline/src/__tests__/storyboard-admission.test.ts#L39); [publication-preservation:40](../../packages/pipeline/src/__tests__/storyboard-publication-preservation.test.ts#L40) |
| AC-22c | [publication:101](../../apps/api/src/services/storyboard-publication.test.ts#L101); [publication-preservation:40](../../packages/pipeline/src/__tests__/storyboard-publication-preservation.test.ts#L40) |
| AC-22d | [generation-run:237](../../apps/api/src/services/storyboard-generation-run.test.ts#L237); [generation-review:169](../../apps/api/src/services/storyboard-generation-review.test.ts#L169) |
| AC-22e | [admission:39](../../packages/pipeline/src/__tests__/storyboard-admission.test.ts#L39); [preservation.integration:214](../../apps/api/src/routes/storyboard-preservation.integration.test.ts#L214) |
| AC-22f | [generation-state:83](../../packages/pipeline/src/__tests__/storyboard-generation-state.test.ts#L83); [generation-state:44](../../packages/pipeline/src/__tests__/storyboard-generation-state.test.ts#L44); [generation-state:58](../../packages/pipeline/src/__tests__/storyboard-generation-state.test.ts#L58); [publication:452](../../apps/api/src/services/storyboard-publication.test.ts#L452) |
| AC-22g | [generation:123](../../packages/pipeline/src/__tests__/storyboard-generation.test.ts#L123); [generation-run:125](../../apps/api/src/services/storyboard-generation-run.test.ts#L125) |
| AC-22h | [reuse:72](../../packages/pipeline/src/__tests__/storyboard-reuse.test.ts#L72); [generation-review:152](../../apps/api/src/services/storyboard-generation-review.test.ts#L152) |
| AC-22i | [generation-run:237](../../apps/api/src/services/storyboard-generation-run.test.ts#L237); [generation-run:162](../../apps/api/src/services/storyboard-generation-run.test.ts#L162); [client:444](../../packages/llm/src/__tests__/client.test.ts#L444) |
| AC-23 | [client:368](../../packages/llm/src/__tests__/client.test.ts#L368); [client:391](../../packages/llm/src/__tests__/client.test.ts#L391); [generation-state:116](../../packages/pipeline/src/__tests__/storyboard-generation-state.test.ts#L116) |
| AC-24 | [generation-state:83](../../packages/pipeline/src/__tests__/storyboard-generation-state.test.ts#L83); [generation-state:98](../../packages/pipeline/src/__tests__/storyboard-generation-state.test.ts#L98); [generation-run:270](../../apps/api/src/services/storyboard-generation-run.test.ts#L270) |
| AC-24a | [generation-review:77](../../apps/api/src/services/storyboard-generation-review.test.ts#L77); [generation-state:25](../../packages/pipeline/src/__tests__/storyboard-generation-state.test.ts#L25) |
| AC-24b | [generation-state:130](../../packages/pipeline/src/__tests__/storyboard-generation-state.test.ts#L130); [generation-run:381](../../apps/api/src/services/storyboard-generation-run.test.ts#L381) |
| AC-25 | [generation-review:122](../../apps/api/src/services/storyboard-generation-review.test.ts#L122); [reuse:45](../../packages/pipeline/src/__tests__/storyboard-reuse.test.ts#L45) |
| AC-26 | [generation-run:291](../../apps/api/src/services/storyboard-generation-run.test.ts#L291); [generation-run:362](../../apps/api/src/services/storyboard-generation-run.test.ts#L362); [generation-state:155](../../packages/pipeline/src/__tests__/storyboard-generation-state.test.ts#L155) |
| AC-27 | Composite: all child criteria listed in this table must hold. |
| AC-27a | [generation-run:251](../../apps/api/src/services/storyboard-generation-run.test.ts#L251) |
| AC-27b | [generation-run:251](../../apps/api/src/services/storyboard-generation-run.test.ts#L251) |
| AC-27c | [use-stage-settings-bar.confirmation:371](../../apps/studio/src/hooks/use-stage-settings-bar.confirmation.test.tsx#L371) |
| AC-27d | [use-stage-settings-bar.confirmation:354](../../apps/studio/src/hooks/use-stage-settings-bar.confirmation.test.tsx#L354) |
| AC-27e | [use-stage-settings-bar.confirmation:354](../../apps/studio/src/hooks/use-stage-settings-bar.confirmation.test.tsx#L354) |
| AC-27f | [generation-run:67](../../apps/api/src/services/storyboard-generation-run.test.ts#L67); [use-stage-settings-bar.confirmation:396](../../apps/studio/src/hooks/use-stage-settings-bar.confirmation.test.tsx#L396) |
| AC-27g | [generation-run:67](../../apps/api/src/services/storyboard-generation-run.test.ts#L67) |
| AC-27h | [use-stage-settings-bar.confirmation:396](../../apps/studio/src/hooks/use-stage-settings-bar.confirmation.test.tsx#L396); [client:213](../../apps/studio/src/api/client.test.ts#L213) |
| AC-27i | Static diff: consumer Studio changes are [API transport](../../apps/studio/src/api/client.ts) and its tests only; no controls/copy or broad downstream policy. Other deferred scope is listed above. |
| AC-27j | [preparation-input-change.integration:12](../../apps/api/src/services/preparation-input-change.integration.test.ts#L12); [shared-speech-sources.integration:12](../../apps/api/src/services/shared-speech-sources.integration.test.ts#L12) |
| AC-28 | [generation-measurement:20](../../apps/api/src/services/storyboard-generation-measurement.test.ts#L20) |

## Measured behavior and preserved failures

| Controlled 95-page unchanged plan | Before memo | After memo |
|---|---:|---:|
| Runtime asset reads | 24,087 | 259 |
| Runtime asset bytes read | 669,936,567 | 7,203,619 |
| Two unchanged runs, elapsed | 5,174.89 / 5,051.11 ms | 1,327.93 / 1,327.36 ms |
| Provider calls / content versions | 0 / 0 | 0 / 0 |

Before: `e1e0b5abc18ab218553d7fec7adaac09765c4326`; after: `e87e0dc19d1b1fb0cb5ff62f86b6cc168484e087`, same fixture and output hashes. Both used non-retaining instrumentation in fresh processes and actual runtime source/bundle/fonts/CSS. Counts exclude tw-animate-css and package metadata; bytes are API reads, not measured physical disk I/O. The final relative/trailing-slash path checks ran at a408607e, require nonempty real assets and positive baseline reads, and preserve the same production behavior.

The memo shares digest strings only during synchronous planning, keyed by actual asset context/language. Actual preparation and acceptance re-read bytes; a mid-call asset change rejects publication and retains prior output/cache. New runs observe changes. Runtime source availability and Chrome-version differences across deployment contexts can conservatively cause one-time staleness.

- The original asset spy retained returned buffers; its multi-GB RSS and later timing were distorted instrumentation, not evidence of a product leak. That run is preserved separately from the corrected comparison.
- Cold 40-book checks timed out twice under concurrent load. The exact prefix `86b625294bf22a8923b7df5c78d09ed9c37d8c80` passed in the quiet window in 18.19 s invocation with its original 30 s threshold. This supports load sensitivity without proving a unique cause.
- An earlier acceptance-prefix test exposed the package-hash boundary. Matching filtering/warning refresh and tests now live together in slice 3. An intermediate nullable-capture type error was fixed before clean prefix checks; failed attempts are retained, not presented as successful builds.
- A preactivation copied-book harness mixed Hono CJS/ESM and displayed an expected incomplete-old-package 409 as 500. The corrected harness uses the route’s ESM entry; no application workaround was added.

## UX and provider limits

The disposable 20-page existing-book copy remained unknown/protected, with zero ordinary work/calls and unchanged source/history/original DB. Read/status requests took 25–124 ms, Preview HTML 158–165 ms and project download 367–444 ms. As on the producer baseline, the old ADT bundle needed ordinary preparation: 6.41 s, no warnings/provider calls; prepared download succeeded in 391.88 ms. During a held controlled provider call, reads took 13–25 ms while prior HTML stayed visible; completion and a zero-call repeat succeeded. These timings do not certify sub-second preparation acknowledgement or eliminate the approximately 1.3 s synchronous 95-page planning cost.

The 11/95 fixtures exercise real client/cache/render/publication/storage paths with a recording provider and mocked screenshot device. Token counts are synthetic and paid cost is null. They are not the full rich 14/102 acceptance set; exact prior-release provenance of the copied book is not established. There is no real-paid-provider, full-pipeline output-quality, packaged Electron/native-window or visual-quality certification in these consumer checks. No real books were mutated.

## Independent review and remaining gates

Read-only Claude Code reviews verified their actual models: `claude-fable-5-1` (session `3dde6737-6ac8-4bae-9e0e-c2f87069cf70`) and `claude-opus-5-5` (session `1b603bb1-0854-4996-b17d-6d4884e0eeb7`), both on 41a5862a, successful with no permission denials. Neither received the other’s conclusions. Source findings were reconciled: package-warning and count/execution boundaries, bounded asset reuse, exact publication replay guards, then regenerated metadata and the narrow measurement-path correction. Later title and documentation deltas were checked separately; they are not attributed to a review of a different SHA. Raw consultation outputs, manifests and failed logs remain in the author’s local evidence archive.

Human technical review of this complete draft, Elias’s product sign-off, current-base integration and exact-head hosted CI remain required. Only the coordinator performs the authorized remote publication and review requests. No agent self-approval, merge, release or whole-issue closure is requested.
