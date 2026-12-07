# Storyboard preservation — full draft verification

Prepared 7 December 2026 for A1–A4 of [the SPEC-0002 amendment, #1310](https://github.com/unicef/adt-studio/pull/1310), at amendment head `bf40bf577bafefb7f6f400a9b76006118b7a179c`. Alexey's technical approval of that amendment and Elias's pending product sign-off are separate from implementation review. Elias's product decisions were supplied by Kemal on 6 December. Original SPEC-0002 approval remains historical; this note changes no spec status, approval or acceptance checkbox.

The complete application source is `40d3d0ff0b962ac1eda08161e47f5c033e3f44e4`, based on `develop` at `18a53b356b5f7f50122fa193fb9746cf1bc3caa1` (remote rechecked 7 December). The publication preparation adds only this note and three synthetic-fixture images. Application source, dependencies and configuration are unchanged from that verified application head.

Kemal authorized a **full draft** targeting `develop` while product sign-off is pending. This exceeds the normal review budget and differs from Alexey's earlier conditional slice/integration agreement; it is not represented as Alexey's agreement to the new format. The six sections below remain a review guide, and review may require repackaging before merge. No partial preservation prefix should ship. Human implementation approval, product sign-off and hosted CI on the actual publication head remain gates; local tests and automated reviews do not supply them.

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

The final application diff is 86 unique files, 3,620 additions and 484 deletions. The review-map file counts overlap across prefixes. Public implementation criteria remain unchecked. The following tests contain specific AC tags; parent 6, 8 and 10 require all children, not a single broad suite title.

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
| 12 | [Localizable restore refusal](../../apps/api/src/routes/storyboard-preservation.integration.test.ts), [recovery messages](../../apps/studio/src/lib/sectioning-error.test.ts), strict compilation of [all five catalogs](../../apps/studio/src/locales/) |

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

No runtime suites were repeated for this documentation-only publication commit. Its checks are whitespace, source/image-link validation, allowlisted paths and exact application-tree equivalence with `40d3d0ff`. Any later runtime/dependency/configuration change requires affected evidence to be refreshed; a docs-only change can carry it only after an explicit source comparison.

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
