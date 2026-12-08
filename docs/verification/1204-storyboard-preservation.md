# Storyboard preservation — full draft verification

Prepared 7 December 2026 for A1–A4 of [the SPEC-0002 amendment, #1310](https://github.com/unicef/adt-studio/pull/1310), at amendment head `bf40bf577bafefb7f6f400a9b76006118b7a179c`. Alexey's technical approval of that amendment and Elias's pending product sign-off are separate from implementation review. Elias's product decisions were supplied by Kemal on 6 December. Original SPEC-0002 approval remains historical; this note changes no spec status, approval or acceptance checkbox.

The initial publication application source was `40d3d0ff0b962ac1eda08161e47f5c033e3f44e4`, based on `develop` at `18a53b356b5f7f50122fa193fb9746cf1bc3caa1` (remote rechecked 7 December). That publication preparation added only this note and three synthetic-fixture images. Its application source, dependencies and configuration matched that verified application head. The correction below has its own merged base and checks.

Kemal authorized the full draft while product sign-off was pending. Alexey subsequently [accepted this format, without repackaging](https://github.com/unicef/adt-studio/pull/1312#pullrequestreview-6223280057). P1–P6 remain a review guide; no partial preservation prefix should ship. Agreed order: #1310 merges with Elias's sign-off before #1312; #1313 follows after #1309. Human implementation re-review, product sign-off and hosted CI on the updated head remain gates; local tests and automated reviews do not supply them.

## Scope and review map

This delivers preservation independently of #1205: authoritative authorship/import protection, effective/no-op saves, explicit user intent, stage and section consent, history/Revert, merge exceptions, missing output and atomic layout switching. Ordinary generated/missing work keeps the existing runner's reuse policy. New stale-only/cache selection from #1205 and later #736/#747/#649 remain excluded. This is not an issue-closing claim for #1204.

The ranges are cumulative local rehearsal prefixes, not already approved application PRs. Each row starts at the preceding head (P1 starts at the base above). Line counts include additions and deletions; locale catalogs are separate. Foundation/helper contributions alone do not close an AC.

| Slice and head | Scope / source | AC contributions | Files; noncatalog / catalog lines |
|---|---|---|---:|
| P1 `50a0eead` | [Zod contract](../../packages/types/src/storyboard-preservation.ts), [provenance transitions](../../packages/pipeline/src/storyboard-preservation.ts), [import boundary](../../apps/api/src/services/adt-import/seed/storyboard.ts), independent writers | 1–3, 6, 8–9, 11 | 18; 497 / 0 |
| P2 `27b43d7a` | [Admission](../../packages/pipeline/src/storyboard-admission.ts), [safe generated restore](../../packages/pipeline/src/storyboard-restore.ts) | 3–5, 6.6–6.8, 7, 9–11 | 5; 438 / 0 |
| P3 `d8ec87ba` | [Save/merge/restore routes](../../apps/api/src/routes/pages.ts), [run/settings routes](../../apps/api/src/routes/books.ts), [guarded publication](../../packages/pipeline/src/storyboard-publication.ts) | 1–11 server behavior | 25; 814 / 0 |
| P4 `81b3dc20` | [Real-route acceptance matrix](../../apps/api/src/routes/storyboard-preservation.integration.test.ts) | 1, 3–11, 12 refusal | 1; 484 / 0 |
| P5 `8772c801` | [Stage choices](../../apps/studio/src/components/pipeline/components/StoryboardRunChoices.tsx), [Settings consent](../../apps/studio/src/hooks/use-stage-settings-bar.tsx), [client transport](../../apps/studio/src/api/client.ts) | 3–5, 9, 10.3/10.5/10.6, 12 | 21; 428 / 155 |
| P6 `40d3d0ff` | [Section editor/Regenerate](../../apps/studio/src/components/pipeline/stages/storyboard/components/StoryboardSectionDetail.tsx), [Overview](../../apps/studio/src/components/pipeline/stages/storyboard/components/SectioningOverview.tsx), [merge consent](../../apps/studio/src/hooks/use-storyboard-merge-consent.ts), [reused Revert](../../apps/studio/src/components/pipeline/stages/sectioning/RevertSectioningEdits.tsx) | Completes 1–12 UI/composite evidence | 23; 848 / 440 |

The initial application diff was 86 unique files, 3,620 additions and 484 deletions. The review-map file counts overlap across prefixes. Public implementation criteria remain unchecked. The following tests contain specific AC tags; parent 6, 8 and 10 require all children, not a single broad suite title.

| Criteria | Meaningful proof entry points |
|---|---|
| 1–2 | [Effective styles/typed instructions/no-op classification](../../packages/pipeline/src/__tests__/storyboard-preservation.test.ts), [draft/version races](../../apps/studio/src/components/pipeline/stages/storyboard/components/StoryboardSectionDetail.test.tsx) |
| 3–5, 9 | [Independent groups, imports, selected null versus non-null protected empties](../../apps/api/src/routes/storyboard-preservation.integration.test.ts), [default-off/zero-work/receipt UI](../../apps/studio/src/hooks/use-stage-settings-bar.confirmation.test.tsx) |
| 6.1–6.4, 6.9 | [Existing single consent box and unsupported controls](../../apps/studio/src/components/pipeline/stages/storyboard/components/SectionEditPanel.preservation.test.tsx), [Regenerate and explicit intent](../../apps/studio/src/components/pipeline/stages/storyboard/components/StoryboardSectionDetail.test.tsx), [public request validation](../../apps/api/src/routes/storyboard-preservation.integration.test.ts) |
| 6.5–6.8, 6.10 | [Stable-owner unprune and failed fill](../../apps/studio/src/components/pipeline/stages/storyboard/components/SectioningOverview.preservation.test.tsx), [admission races](../../packages/pipeline/src/__tests__/storyboard-admission.test.ts), [publication/sibling rollback](../../packages/pipeline/src/__tests__/storyboard-publication-preservation.test.ts) |
| 7, 11 | [Safe stale restore, fixed tree pairing, import compatibility](../../packages/pipeline/src/__tests__/storyboard-restore.test.ts), [backup/cache removal/history/media](../../apps/api/src/routes/storyboard-preservation.integration.test.ts), [restore ABA](../../apps/studio/src/components/pipeline/components/VersionPicker.restore.test.tsx) |
| 8.1–8.2, 8.6, 8.8 | [Both merge scopes, unavailable neighbor fail-closed](../../apps/studio/src/hooks/use-storyboard-merge-consent.test.tsx), [Overview confirmation/cancel](../../apps/studio/src/components/pipeline/stages/storyboard/components/SectioningOverview.preservation.test.tsx) |
| 8.3–8.7 | [Committed merge source, refill, retained imported siblings](../../apps/api/src/routes/storyboard-preservation.integration.test.ts), [immediate/delayed supported recovery](../../apps/studio/src/components/pipeline/stages/storyboard/components/StoryboardSectionDetail.test.tsx) |
| 10.1–10.4, 10.8 | [Independent pages, cancellation and all-window fixed/reflowable publication](../../apps/api/src/services/storyboard-publication.test.ts), [protected output never reaches ordinary generator](../../packages/pipeline/src/__tests__/storyboard-publication-preservation.test.ts) |
| 10.5–10.7 | [Prospective settings/acknowledgment](../../apps/api/src/routes/storyboard-settings.test.ts), [Cancel before Save and unchanged same-layout flow](../../apps/studio/src/hooks/use-stage-settings-bar.confirmation.test.tsx), [incremental first-page publication](../../packages/pipeline/src/__tests__/pipeline-dag-publication.test.ts) |
| 12 | [Localizable restore refusal](../../apps/api/src/routes/storyboard-preservation.integration.test.ts), [recovery messages](../../apps/studio/src/lib/sectioning-error.test.ts), strict compilation of [locale catalogs](../../apps/studio/src/locales/) |

## Exact-head checks and limits

Full repository reference run at `3383fa6c1b3ea2af2f0c57c33adf9ed061bd18d7`: **671 test files passed; 8,562 tests passed; 16 skipped**, exit 0, 1,783.88 seconds. Command: `pnpm exec vitest run --maxWorkers=2`. The runtime package's separate `pnpm --filter @adt/runtime typecheck` also passed there. This was not a full-suite run at `40d3d0ff`.

From that reference to `40d3d0ff`, backend/package production source is byte-identical. The only production differences are [StepHeaderBar](../../apps/studio/src/components/pipeline/components/StepHeaderBar.tsx), [StepViewRouter](../../apps/studio/src/components/pipeline/components/StepViewRouter.tsx), and [RevertSectioningEdits](../../apps/studio/src/components/pipeline/stages/sectioning/RevertSectioningEdits.tsx): scoped header layout, contrast and drag-region corrections. Test differences are precise AC titles, two narrow regressions and partitioning the same three merge-guard cases. Earlier broader prefix results remain at their actual SHAs; source comparison carries their unchanged behavior, not an assertion that they ran at the new SHA.

Every final P1–P6 prefix passed its own isolated `pnpm build`, `pnpm typecheck`, affected tests and `git diff --check`. Exact final targeted pass counts are 13 / 10 / 183 / 2 / 4 / 14 respectively; these supplement earlier broader prefix tests. P5 and P6 additionally passed extraction, strict five-locale compilation, lint and Studio build. Generated outputs from later/prototype checkouts were not shared into earlier prefix builds.

Commands run successfully on the final application head `40d3d0ff`:

```sh
pnpm build
pnpm typecheck
pnpm exec vitest run apps/studio/src/hooks/use-storyboard-merge-consent.test.tsx apps/studio/src/components/pipeline/stages/sectioning/RevertSectioningEdits.test.tsx --maxWorkers=2
pnpm --filter @adt/studio extract
pnpm --filter @adt/studio exec lingui compile --strict
pnpm lint
pnpm --filter @adt/studio build
git diff --check 8772c8015320ad497dc7fc154fb5a0ee7ba5abab 40d3d0ff0b962ac1eda08161e47f5c033e3f44e4
```

The corrected boundary was exercised at P1 and P2 with `pnpm exec vitest run apps/api/src/routes/books.test.ts -t 'blocks imported source regeneration' --maxWorkers=2`. At P3, this exact command passed 183 tests, including imported-page work exclusion and retained history:

```sh
pnpm exec vitest run apps/api/src/routes/books.test.ts apps/api/src/routes/storyboard-settings.test.ts apps/api/src/services/storyboard-publication.test.ts packages/pipeline/src/__tests__/storyboard-publication-preservation.test.ts --maxWorkers=2
```

No runtime suites were repeated for the initial documentation-only publication commit. Its checks are whitespace, source/image-link validation, allowlisted paths and exact application-tree equivalence with `40d3d0ff`. Any later runtime/dependency/configuration change requires affected evidence to be refreshed; a docs-only change can carry it only after an explicit source comparison.

## Review corrections

Independent Claude Code consultations used actual `claude-fable-5-1` and `claude-opus-5-5`; source findings were independently reproduced and reconciled. The early imported-book unlock moved from P1 to P3, where per-page guards exist. Header corrections keep Windows/Linux controls in their existing top bar, wrap the content slot, retain nested drag/no-drag behavior, improve Storyboard text contrast, and leave Sectioning class strings unchanged. AC tags now identify the assertions they actually prove; direct imported-page exclusion and failed unprune-fill tests were added. The current manifest was regenerated from physical Git after reviewers found stale duplicate metadata.

Final focused reviews: Fable session `43466363-ceb0-47cb-bd95-c776ae1f4fea`; Opus session `7276178f-21d9-4d59-a9eb-3a0e38d02b71`. Both resolved the source/tag corrections; their metadata observations were subsequently reconciled against Git. Earlier reviews had denied metadata lookups, retained in the local record; no blanket no-denials claim is made. These are advisory code reviews, not Alexey's implementation approval or Elias's sign-off.

## UX evidence

These three 1280×900 captures were made on 7 December from exact application head `40d3d0ff`, using only a disposable synthetic 14-page fixture. Saved page content was loaded before capture. The browser recorded no page errors; both checkboxes started unchecked, the section warning was present, and no replacement/run/restore/merge was submitted. Only Preview math-conversion POSTs occurred. No original book or private material is included.

![Existing rerun dialog: independent default-off page groups](1204-storyboard-preservation/stage-choices.png)

![Existing section box: scoped replacement warning and consent button](1204-storyboard-preservation/section-re-render.png)

![Existing Revert pattern: generated baseline and retained history](1204-storyboard-preservation/revert-history.png)

Other local evidence compares `develop` with the byte-equivalent backend reference on 14/102-page synthetic fixtures and disposable copies of an existing 20-page book. No-op Save keeps the selected version/history count; ordinary polls do not construct replacement receipts. Sample page-detail responses added about 61–78 bytes for classification fields. The existing book opened, read saved rendering/Preview, exported its project, and exported prepared ADT output on both builds. Both initially required the same ordinary preparation (409 before, 200 after). All 18 HTML files and assets matched across 113 ZIP members; only manifest copy-lineage IDs and timestamp differed. The original book's bytes/metadata were verified unchanged.

Prepared-download samples were 0.544 s baseline / 0.841 s candidate; alternating read samples were noisy under concurrent local test/build load. These are observations, not statistically equal latency or a production budget certificate. Earlier UI checks recorded 95 ms rerun-click acknowledgment, layout Cancel preserving saved settings and the pending draft, and no merge on Cancel. Nine loaded browser/Windows/Linux emulated layouts covered 1440/1024/768 px; final drag-region checks at 768 px verified blank-space drag and interactive no-drag. Small header text contrast measured 5.89:1.

The synthetic fixtures are not the complete rich UX reference set; the older book's exact release provenance is unknown. Provider calls were blocked during UI/read/save/export checks; controlled renderer tests do not certify real-model quality, retry throughput or cost. Browser desktop-bridge emulation does not certify native window movement, packaged Electron or a release. These remain explicit external acceptance limits. No new cache/fresh-call claim is made for ordinary AI reruns before #1205.


## 7 December review correction

Final correction runtime: `b2a99236eac2e6c0f754b72980ce88a9652b6565`. Current `develop` (`3f48eb8b607d920d576f0d0bdbfc4e6e6055cedf`, #1255/#1009) was merged cleanly without rebase in `90a5222d4517af3e682352af50fbb204fb239ab8`. The prior publication `469aafd5` is preserved in ancestry. This verification update is documentation only; application source, tests, dependencies and configuration are identical to the final runtime. The historical full-suite results above are not a full-suite claim for this correction.

- **Selected absence, SB-AC-6.6–6.8/6.10:** [admission](../../packages/pipeline/src/storyboard-admission.ts) no longer treats older rendering as selected content. [Real route regressions](../../apps/api/src/routes/storyboard-preservation.integration.test.ts) prune, ordinarily rerun, unprune and fill only the missing stable owner, retaining siblings/classification/history even with older ownerless HTML. An all-pruned run can produce selected known-AI output with no sections; that generated empty output can be filled. Selected manual/unknown/imported empty objects, intentional blank entries, malformed/ownerless/duplicate-owner entries still refuse. Queue/publication receipt checks remain unchanged; no empty Sectioning policy is added.
- **Actual merge loss, SB-AC-8.1/8.2/8.6/8.8:** [shared confirmation helper](../../apps/studio/src/hooks/use-storyboard-merge-consent.ts) inspects all sections of both pages for cross-page replacement, including non-merged custom or ordinary activity siblings. One fresh neighbor detail read must match captured source/render versions and owners; late/cancelled reads cannot open a stale dialog. Same-page ordinary activity copy is conditional on re-rendering, including deferred/no-provider paths. Current custom/fixed sections do not receive unsupported section-render guidance. Ordinary source with retained custom rendering receives the applicable script-loss warning. Recovery uses current source types and the same captured target layout as consent, including later semantic sections of a fixed page. [Hook tests](../../apps/studio/src/hooks/use-storyboard-merge-consent.test.tsx), [Storyboard detail](../../apps/studio/src/components/pipeline/stages/storyboard/components/StoryboardSectionDetail.test.tsx), [Overview](../../apps/studio/src/components/pipeline/stages/storyboard/components/SectioningOverview.preservation.test.tsx) and [Sectioning detail](../../apps/studio/src/components/pipeline/stages/sectioning/SectioningPageDetail.test.tsx) exercise the existing controls.
- **Bounded follow-ups:** [restore/merge route tests](../../apps/api/src/routes/storyboard-preservation.integration.test.ts) cover absent restore consent and distinguish missing `storyboardConsent` from `baseVersion`. Removing the restore guard and replacing consent validation with an unguarded snapshot made the new regression fail with HTTP 200 instead of 409; the guard was restored. Failed Overview prune/unprune submission uses the existing toast and refetches saved state: “The section update did not finish. Reload the page to review its saved content and version history.” This does not imply a committed structural change rolled back or direct unsupported content to Re-render. All changed copy is translated in five locales, with quoted HTML control labels matching the existing controls. No new dialog or legacy Revert visibility change was made.

### Checks by source head

| Exact runtime source | Checks actually run |
|---|---|
| `c6a8f139825917f273d5855e66d45a9856d45de8` | 39 affected test files, **1,035 tests passed** (709.35 s); build, typecheck, extraction, strict five-locale compilation, lint and Studio build passed. Includes tests affected by the develop merge. Runtime/source/tests/locales stayed frozen until the process completed; only this verification prose was edited concurrently. |
| `65dc1e93c016c35342be58ed22f744431fd144fa` | Seven affected files, **184 tests passed** (149.42 s); build, typecheck, extraction, strict compilation, lint and Studio build passed after the AI-empty/copy/locale follow-ups. |
| `b2a99236eac2e6c0f754b72980ce88a9652b6565` | Three affected UI files, **43 tests passed** (2.29 s); build, typecheck, extraction, strict compilation, lint and Studio build passed after the fixed-layout recovery correction. |

The final runtime differs from `65dc1e93` in three UI production lines and two test files only: the helper returns the captured target layout and both recovery hosts use it. Backend, catalogs and other runtime files are identical. Earlier test results remain attributed to their actual SHAs; they are carried only for unchanged source. Lint has zero errors and two existing unused-disable warnings in style-editor `layout.ts` and `BoxInput.tsx`. No new suppressions were added.

The original failing route reproduction had four failures (selected-history veto and incorrect missing-field errors). The new restore test also failed under the removed-guard mutation. The all-pruned route case failed on `c6a8f139` before the narrow AI-empty fix. Both fixed-layout host regressions failed on `65dc1e93` before the final three-line correction. Those failures and successful retries are retained in local evidence.

Commands, run from the respective source heads:

```sh
# Common checks at each of the three heads above.
pnpm build
pnpm typecheck
pnpm --filter @adt/studio extract
pnpm --filter @adt/studio exec lingui compile --strict
pnpm lint
pnpm --filter @adt/studio build

# c6a8f139: exact affected selection, including incoming develop tests.
{
  git diff --name-only 3f48eb8b c6a8f139
  git diff --name-only 18a53b35 3f48eb8b
} | sort -u | rg '\.test\.' | xargs pnpm exec vitest run --maxWorkers=2

# 65dc1e93: changed behavior and adjacent admission/publication guards.
pnpm exec vitest run \
  apps/api/src/routes/storyboard-preservation.integration.test.ts \
  packages/pipeline/src/__tests__/storyboard-admission.test.ts \
  packages/pipeline/src/__tests__/storyboard-publication-preservation.test.ts \
  apps/studio/src/hooks/use-storyboard-merge-consent.test.tsx \
  apps/studio/src/components/pipeline/stages/storyboard/components/SectioningOverview.preservation.test.tsx \
  apps/studio/src/components/pipeline/stages/storyboard/components/StoryboardSectionDetail.test.tsx \
  apps/studio/src/components/pipeline/stages/sectioning/SectioningPageDetail.test.tsx \
  --maxWorkers=2

# b2a99236: final fixed-layout recovery correction and shared helper.
pnpm exec vitest run \
  apps/studio/src/hooks/use-storyboard-merge-consent.test.tsx \
  apps/studio/src/components/pipeline/stages/storyboard/components/SectioningOverview.preservation.test.tsx \
  apps/studio/src/components/pipeline/stages/sectioning/SectioningPageDetail.test.tsx \
  --maxWorkers=2
```

### Independent review reconciliation

Claude Code reviews were read-only and used verified actual models `claude-fable-5-1` and `claude-opus-5-5`. The initial reviews were independent at frozen `c6a8f139`: Fable session `b50d7e29-3c51-44d0-9d7f-1eaad997c1f2`, Opus session `1afb0e87-c3a3-46fa-a937-24f12860e381`. Both found the original human blockers resolved; their additional findings were checked against source and reproduced where applicable before correction.

Independent bounded follow-ups at `65dc1e93` were Fable session `7d993456-99bb-484c-a316-e28d36f7431f` and Opus session `e43acf7f-5ea5-4c71-b9f6-e6adbfd95833`. Both identified the remaining fixed-layout recovery wording issue; the two rendered regressions reproduced it. Opus rechecked only that final correction at `b2a99236`, session `59e0117c-c6a6-4f64-bccf-ce6465d20d9e`, and reported the finding closed with no remaining concrete defect. Fable's review remains attributed to `65dc1e93`; it is not relabeled as a final-head review. All five consultations completed successfully with no permission denials, and their actual outputs are retained locally. Reviewers did not run tests; the execution evidence above is separate. These reviews do not supply human approval.

**Scope limits:** no real books or book-generation providers were used for this correction; route fixtures use a controlled renderer. No new native Electron/browser screenshot or rich-reference performance certification is claimed. Earlier screenshots/metrics keep their original source attribution. Alexey's reported protection-read latency is documented, not treated as our benchmark: shared receipt inputs are recomputed at execution boundaries; publication already scopes page-body inspection with `inspectPageIds`. Broad receipt caching/read optimization is deferred from this correction because admission/publication race checks must remain. The one-page neighbor read above is limited to deliberate cross-page merge confirmation.

## 8 December develop integration

Alexey approved `12e1776b` in [review6229218477](https://github.com/unicef/adt-studio/pull/1312#pullrequestreview-6229218477); that approval does not cover this later integration and does not replace Elias's product sign-off. Pinned develop `fea67630edd5416a23e763ca6d8e8df1cda7dad2` was merged additively (no rebase), including #964, already-landed #956 and Ukrainian #1317. Merge commit `809bbf3cc297d4a27f51062d02452db3df58cf03` has parents `12e1776b` and that exact develop head. Corrections `94abfa6cd44eef7d605bcbf579ac2f49f7c0272e`, `dd04fa0ea869b08b958c4bbcf2cc525a8bb64308`, `665c1f2b44c051650c045052065b055e0fd60c16`, and final queue correction `58414a7984eb1f96be6d04051f01e08b2a40f86d` preserve both. Three actual conflicts retained both preservation and incoming retry behavior: stage route request fields, run transport, and Storyboard detail test state. Incoming setup/accessibility/model/source-contract/release changes remain develop-owned.

Both Settings previews now merge raw global configuration with book overrides, parse and apply applicable task pins exactly as the runtime does. Regressions cover both provider directions with a shipped visual-review pin; preview, acknowledged Save and actual run receipts match. The original missing-loadConfig compile errors were reproduced before correction.

Saved-page Retry uses the existing protection dialog with target-only default-off groups. An actual layout switch instead shows the full-window disclosure and requires explicit full-window consent before the full rebuild; no narrow retry silently expands. A protected page missing Sectioning source receives supported recovery guidance. Missing Sectioning source anywhere in an actual reflowable layout-switch window is named in a new six-locale message in the existing toast; neither path offers invalid replacement consent. Ordinary stage policy remains independent of #1205 reuse. Same-run Resume retains its original admission, validates current receipts before waking work, rejects run/step cancellation, and still supports a page-local skip abort followed by resume.

Durable skips clear inside accepted publication, including the all-window transaction. Refusal, failed/cancelled switch and stale/nonadmitted resume retain saved output, versions and skips; newly skipped pages are persisted before cancellation can unwind. Status hides only admitted live work, not every saved skip. Undoing a transient skip before Storyboard admission changes no saved marker and grants no replacement authority. A late skip on an accepted page changes neither durable markers nor transient status. A Skip after layout staging discards that pending page; without explicit Resume, the entire previous window and saved skip remain.

A delayed skip-abort settlement cannot restart work after a later interactive step Stop. Actual fixed-layout rendering now subscribes to the same Skip/Resume bookkeeping before its cooperative yields. The real fixed-renderer route tests cover same-layout and reflowable-to-fixed Skip/Resume, including preparation yields, processed-page Resume and an accepted-page late Skip, retaining selected HTML/tree pairs and saved markers without LLM calls. Resuming processed fixed pages rechecks the original publisher admission and renders only those targets with the unchanged full-window scale. A queued reflowable page resumed before its original concurrency-queue turn now waits for that turn; it cannot start a second render or lose its abort controller. Two route cases reproduce the prior early call and prove exactly one later attempt, successful acceptance or later Skip preserving output.

Incoming missing-Sectioning retry paths remain scoped; a regression reproduced a sibling reset through broader Sectioning replacement records, and reset now uses the same target scope as generation. The repeated-read optimization is explicitly tracked in [#1328](https://github.com/unicef/adt-studio/issues/1328), not implemented here.

The existing Retry control disables immediately during its request-owned protection read, suppresses duplicate clicks and rejects late book/page/running ABA responses. Its provider requirement uses effective target layout, so fixed retries work without a structured-text key even with absent/old reflowable output. The embedded confirmation no longer subscribes to the polled status query or flashes its loading notice. Resume errors use the existing API error mapper. There is no new dialog or legacy Revert visibility change.

### Checks and source attribution

| Runtime head | Actual checks |
|---|---|
| `809bbf3c` | 47-file integration run: **46 files / 1,155 tests passed; 12 tests failed** in Overview's fixture because incoming Lingui `Plural` was absent from its mock. Build, typecheck, extraction, strict six-locale compile, lint and Studio build passed. The mock was corrected and its tests passed at the later heads. |
| `94abfa6c` | **312 tests / 11 files**, plus **10 focused Sectioning tests**, passed; all common build/type/i18n/lint checks passed. |
| `dd04fa0e` | **267 tests / 7 files** passed; all common checks passed after the transient skip, staged skip, missing-sibling guidance and Stop-race corrections. |
| `665c1f2b` | **218 tests / 6 files** passed (133.16 s), including the actual fixed-renderer yield/Skip/Resume cases and incoming runner/broker tests; build, typecheck, extraction, strict six-locale compile, lint and Studio build passed. |
| `58414a798` | **195 tests / 4 files** passed (126.13 s), including all eight fixed-yield cases and both queued Resume cases; build and typecheck passed after the queued Resume correction. |
| `dff522614` / `b996c0e42` | Assertion-only tails: **10 tests / 1 file** and typecheck passed at each exact head. Saved-marker assertions remain strict, queued Resume retains its marker before acceptance, and the preparation pause precedes the first rendered page. Production source is identical to `58414a798`. |

Each runtime stayed frozen through its listed run. Later source differs explicitly: `94abfa6c` fixes the original integration findings, `dd04fa0e` fixes the four closeout issues, and `665c1f2b` changes the shared/fixed runner plus two test files only. Between `dd04fa0e` and `665c1f2b`, UI/catalogs and other production files are byte-identical. The final `58414a798` tail changes only the reflowable queue guard in stage-runner plus route tests; UI, catalogs, dependencies and all packages remain byte-identical to `665c1f2b`. The assertion-only commits `dff522614c42e0197c3fe762f0a1dc66d33cb511` and `b996c0e429c82038533942789aa4378ed7a01336` tighten saved-marker and pause-phase assertions without changing production code. Earlier results are carried only for unchanged source; no whole-repository rerun or new-head CI is claimed. Lint retains two existing unused-disable warnings and no errors. The four inherited develop whitespace diagnostics are unchanged; `git diff --check fea67630..665c1f2b` passes for this PR's range.

The failed reproductions remain recorded: config compile failure, protected skipped-page status, immediate-busy/fixed credential cases, sibling reset, phantom skip, both staged layout directions and delayed Stop ordering. One intermediate focused run timed out awaiting stale-case teardown; no timeout was raised, and the unchanged case passed in subsequent focused and full affected runs. A transient broker-edit syntax error and test harness mistakes were corrected before the final passing runs.

Commands at `665c1f2b` (earlier runs retain the exact head/selection in the local handoff):

```sh
pnpm build
pnpm typecheck
pnpm exec vitest run \
  apps/api/src/services/stage-runner.test.ts \
  apps/api/src/services/stage-service.test.ts \
  apps/api/src/services/page-error-decisions.test.ts \
  apps/api/src/routes/storyboard-preservation.integration.test.ts \
  apps/api/src/services/sectioning-targeted-fixed.test.ts \
  apps/studio/src/hooks/use-storyboard-page-retry.test.tsx \
  --maxWorkers=2
pnpm --filter @adt/studio extract
pnpm --filter @adt/studio exec lingui compile --strict
pnpm lint
pnpm --filter @adt/studio build
```

Commands at final runtime `58414a798` (only the queue guard and route tests changed after the preceding checks):

```sh
pnpm build
pnpm typecheck
pnpm exec vitest run \
  apps/api/src/services/stage-runner.test.ts \
  apps/api/src/services/stage-service.test.ts \
  apps/api/src/services/page-error-decisions.test.ts \
  apps/api/src/routes/storyboard-preservation.integration.test.ts \
  --maxWorkers=2
```

Commands at final assertion head `b996c0e42` (also run at `dff522614`):

```sh
pnpm typecheck
pnpm exec vitest run apps/api/src/routes/storyboard-preservation.integration.test.ts \
  --maxWorkers=2 -t 'real fixed renderer|queued Skip then Resume'
```

The new proofs are in [route preservation](../../apps/api/src/routes/storyboard-preservation.integration.test.ts), [config parity](../../apps/api/src/routes/storyboard-settings.test.ts), [scoped Sectioning reset](../../apps/api/src/services/sectioning-existing-book.test.ts), [runner/broker boundaries](../../apps/api/src/services/stage-service.test.ts), [Retry confirmation](../../apps/studio/src/hooks/use-storyboard-page-retry.test.tsx), [actual Retry controls](../../apps/studio/src/components/pipeline/stages/storyboard/components/StoryboardSectionDetail.test.tsx) and [frozen retry transport](../../apps/studio/src/hooks/use-book-run.retained.test.tsx).

### Independent review closeout

Independent read-only Claude Code reviews used the actual requested models, confirmed from result metadata. The fixed-layout correction at `665c1f2b` was reviewed by `claude-fable-5-1` (session `881f9654-0b29-45a3-8d96-ad73a21ac88a`) and `claude-opus-5-5` (session `19dde3cc-0c02-4bba-b9be-04d82b2a439a`); both found no blocker. The later queued-page race was independently reproduced and corrected, then both models reviewed the bounded runtime delta at `58414a798`: Fable session `e08119bb-34a1-493b-8834-70aec0295a9e`, Opus session `a32f333c-16b4-4ec9-9598-4169e2612892`. Both found no production defect, no remaining duplicate-render path and no suppressed legitimate Resume. All four completed successfully without tool permission denials. They ran no tests and supply no human approval.

The final test-only tails address their assertion-precision comments; runtime remains exactly the reviewed source. Additional queued Stop/layout-switch combinations were advisory proof suggestions, not confirmed failures; current cancellation and atomicity regressions plus the source review remain their bounded evidence. Existing reached-page Resume concurrency and missing-input behavior were not redesigned. The final Opus review deliberately did not re-review publisher internals or reopen UX/INVARIANTS; earlier integration reviews and direct checks retain their own scope.

The initial `809bbf3c` reviews lacked the unmerged amendment in their source snapshot; subsequent reviews were supplied exact `bf40bf57` separately and read the applicable acceptance contract. All model results are advisory, with actual outputs/model/session metadata retained locally. The #1205 consumer must compose `generation.discard(pageId)` with `publication.discardPage(pageId)` at the common `settleSkip` site for both layouts, and at failed-attempt discard sites. Its acceptance evidence and producer saved-skip removal must both remain inside the same guarded publication transaction. It must retain the final `startedPages` queue guard rather than restarting not-yet-reached pages through its resume path. No reuse implementation is included here. Saved skip markers deliberately remain after Resume if the attempt fails, is cancelled or cannot publish the full switch window; the same-run stale/cancel and failed-window route regressions cover that diagnostic policy. Resume alone is not successful recovery. The fixed resume-admission error also reaches the outer running-step catch, which persists and emits the step error; no duplicate error writer was needed. A fixed page already reported unavailable still fails for its missing input if Skip arrives afterward; this bounded correction preserves that diagnostic behavior and does not claim Skip repairs unavailable input.


New translations cover all six supported locales: en, pt-BR, es, fr, sq and uk. Earlier five-locale results above retain their historical scope. Fixture renderer calls are controlled; no book-generation providers or original books were used. No new browser/native-desktop/performance certification is claimed. Hosted CI and Alexey re-review must run on the later published head; human/product/merge gates remain separate.
