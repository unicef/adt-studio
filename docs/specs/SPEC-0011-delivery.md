# SPEC-0011 delivery record

Owner: @ksokolovic. Review/coordination: @rechkunov. [Technical approval](https://github.com/unicef/adt-studio/pull/887#pullrequestreview-6445677276) and [product approval](https://github.com/unicef/adt-studio/pull/887#pullrequestreview-6449051737) were given on 21 December for `6b78db760`. This spec-only recording revision incorporates their clarifications and separately identifies later additions technically reapproved at `f6ac8f60b` on 22 December in the specification’s decision record. No application acceptance criterion is closed.

## Preserved implementation and attribution

| Source | Preserved head | Disposition |
|---|---|---|
| Original #887 | `a1259013aa2a19bcc6f19e9a28fbc3a42e760e04` | Remote `archive/pr-887-implementation-20261212`; reusable source, not a merge candidate |
| September independent implementation | `bb9e6420a7e475af67404d2efd8c827211c45583` | Ancestor of archived #887; port focused behavior from `737d3314..bb9e6420` |
| #644 | `64770d098958a7cc2e4aad79dcd10d5fadc405a1` | Closed without merge as superseded; source branch retained |
| #888 | `d9dac25357dd971e4c970ebf19edc778468fb976` | Keep head unchanged; use archived #887 as temporary base |
| #889 | `c4ed8222088261f5a3d5663095d1bf743a896858` | Keep head and #888 base unchanged |

The owner also verified a local Git bundle containing all five original heads.
The remote archive retains #887's code, tests and reports after its source branch
is replaced with this spec-only change. No release tag is created or changed.

All four #644 commits are reused with `cherry picked from` attribution:

| #644 original | Attributed #887 commit |
|---|---|
| `51069f3db4d4a596f82c46dd5646f1deb67f1bf8` | `eee707bc4` |
| `fb2d0be96a084ed04062c8dde1367a8f2cca73bf` | `1db27cbd4` |
| `9ae9129c521278ed38569158af3a479d89891f11` | `52ab2ce81` |
| `64770d098958a7cc2e4aad79dcd10d5fadc405a1` | `fc3b34ae6` |

Retain this attribution when adapting/splitting source. Do not replay the entire
October merge `0d0da755`: it also brings in the obsolete SPEC-0010 stack.

## Landing sequence and evidence ownership

Implementation preparation uses the revised contract on current `develop`, with focused
PRs and non-author review. Local B/C work may proceed while this recording revision receives technical reapproval; production activation and merge still require the applicable approvals. A source commit is a lead to inspect, not an instruction
to overwrite the current file. All implementation/evidence remains pending.

| Slice | Tracked work | Reusable source / completion gate |
|---|---|---|
| A: spec decisions | #887 | Approved SPEC-0011, ADR 027 and INDEX; future checker coverage only, no checkers added here |
| B: primitives and recovery | [#1366](https://github.com/unicef/adt-studio/issues/1366) | `929d73f2b`, `7b00c8ba3`, `81f12d80e`; publication/recovery tested without enabling production writes |
| C: readers and roots | [#1367](https://github.com/unicef/adt-studio/issues/1367) | `929d73f2b`, current `develop` callers; resolver and fingerprint/consent parity before writer activation |
| D: migration and mutations | [#1368](https://github.com/unicef/adt-studio/issues/1368) | `eee707bc4`, `52ab2ce81`, `929d73f2b`, `8f5e3ade0`; migration plus strict revisions and essential client/recovery behavior together |
| E: editor acceptance | #629 | `1db27cbd4`, `fc3b34ae6`, `19f1e7312`, `a4671d0c5`; minimal edit/default UI, dirty/reload/history demonstrated in running Studio |
| R0/R: shared rescue format and installer | Separate installer tracker draft; delivery owner @ksokolovic, installer implementation assigned separately | R0 schema/fixtures → R before D upgrade candidate; own real-upgrade evidence if released early |
| S: Models/Speech persistence | Separate tracker draft; delivery owner @ksokolovic | S-1–5 and combined step 6b before any D release |
| F: freshness and portability | [#1369](https://github.com/unicef/adt-studio/issues/1369) | Adapt prompt-specific October capture fixes to merged catalog APIs; AC-13/17 and remaining platform acceptance |

Target review size is about 1,000 changed lines. Measure source, tests and docs;
split coherent behavior or request an explicit exception for an inseparable unit.
Never defer required client revision handling or essential tests simply to fit.
B/C are the smallest tested preparation for D: do not expand them into a generic
lock framework or full resume work while #629's read-only-install Save failure remains live.
Each implementation PR appends its link to the spec, tags `AC-n:` tests and records
the exact tested head, current CI, platform scope, reviewer and unresolved limits.

| Criteria | Owning slice(s) |
|---|---|
| AC-1, AC-4, AC-11 | E, with essential draft/conflict safety in D |
| AC-2, AC-5, AC-6, AC-7, AC-8, AC-9, AC-10, AC-14 | B + D; resolver fallback in C |
| AC-3, AC-12, AC-16 | C + D, with captured-input completion in F |
| AC-13, AC-17 | F; existing root parity must already be present in C/D |
| AC-15 | R/D/F platform evidence; D prompt merge gate, S combined Settings release gate |
| AC-18 | Every slice introducing visible text; E completes editor coverage |
| AC-19 | C/D counts and real-book timing proof; Alexey judges results |
| S-1–5 | Separate durable Models/Speech slice, required in D release |

Close #629 only after D + E demonstrate its user-facing acceptance as refined by the subsequent minimal-UI decisions.
Closing #644 retires duplicate work; merging #887 lands the approved spec. Neither
event establishes feature delivery. Implementation delivery stays in progress until every AC
has evidence; `verified` belongs to release acceptance.

## Windows acceptance ownership and handoff

AC-15's Windows quit/crash/relaunch check belongs to slice D (#1368), **before that
slice merges into develop**. **Executor: Guillermo Bergengruen
(@gbergengruen)**.
Delivery owner: @ksokolovic. Review and staging-build coordination: @rechkunov.
Guillermo confirmed all expanded Windows work; the two-working-day estimate covers steps 1–5 only, not 6a/6b or timings. Agree the remaining schedule at artifact handoff. His baseline used Sandbox guest build 26100 on Windows 11 host build 26200. Alexey subsequently added step 6. The final handoff distinguishes steps 1–5/6a and AC-19 counts/timings for D merge from step 6b on D+S for release; Guillermo is the named Windows executor for both, with expanded scope confirmed in his review and remaining scheduling agreed at artifact handoff; the initial availability statement is not evidence those checks have run. @rechkunov coordinates scheduling and records any
explicitly agreed reassignment; an unavailable executor never becomes a passed
or silently waived check.

Sandbox or VM execution of the packaged candidate qualifies for the D merge gate. Before release, require one real Windows PC run including the in-app update button. @ksokolovic supplies the deterministic packaged writer-gate helper for steps 2–3. Alexey declined the artifact-supplier role. @ksokolovic owns supplier coordination in #1368; the authorized build operator is unassigned until confirmed. Standard staging emits a beta version/identity and cannot satisfy stable replacement. Confirm either a bounded stable-identity staging option or artifacts supplied by an authorized release-workflow operator, then record the supplier, source SHA, installation identity, higher versions and both handoffs before scheduling the run. This is not authorization to publish a release.

For steps 1–5 the executor may use a Windows staging build of the actual D candidate, following
the staging-build approach used by #796; step 6a instead requires the matching stable-identity artifacts described above. The executor records the build/artifact URL,
commit, Windows version, executor and observed results in #1368:

1. Save a global and book override with bundled resources read-only. Restart and
   verify selected bytes, revisions and history.
2. Quit normally while a deterministic test helper holds the prompt writer gate;
   relaunch and verify startup, prompt reads and recovery retain committed data.
3. Force-terminate the API while the same gate is held; relaunch and repeat. Test
   stranded global and book prompt locks separately. Stage and regular/bounded
   CLI runs use coherent committed inputs without stealing ownership.
4. Exercise Settings → Prompts global recovery with no book open, including a
   failed copy/activation that leaves the previous root selected and retained.
   Verify the known-live/same-host unverifiable-live PID refusal and useful retry guidance.
5. Verify no live/paused writer is stolen, no old cleanup deletes a new lock, and
   all previously selected versions remain available. Record failures explicitly.
6a. **D prompt merge gate (per-user default and custom folders):** Start with an actual installed previous release, save global and book prompts, then upgrade through both silent `--updated /S` and interactive paths. Separately upgrade candidate → same source SHA with higher `APP_VERSION`. Verify UTF-8 text in editor/API, selected history, actual logged/sent prompt, and preserved selected prompt versions. Match stable installer identity so this replaces the old installation; record version, app ID/GUID, install path and artifact identity. A beta installed alongside stable does not pass. If an intervening pre-D rescue release ships, preserve snapshots across it and verify their D consumption; do not confuse temporary pre-D fallback with permanent loss.

Include the all-users check in D merge evidence: verify the released build’s global Save refusal before R’s release or D’s merge, whichever comes first (the product-approved “nothing to rescue” baseline), then test D global Save as a normal user. Record any counterexample; no unsupported loss is silently accepted.

6b. **D release gate with S:** Repeat both upgrade legs on the combined D+S candidate with saved Models/Speech choices; verify UI values and actual resolved runtime settings under S-1–5. This does not require S to be in D’s individual PR, but the combined result is required before their release.

For the D merge gate, supply cached real-book stage/status timings (five-run medians, before/after on macOS and Windows), plus AC-19 deterministic operation counts. Settings criteria S-1–5 are mandatory for D's release. If installer-only rescue ships first, run and record its own real upgrade test before that release, including verified retained raw files even though the app continues using shipped values until D.

Use disposable book/root copies and stubbed provider transport where needed;
Windows acceptance requires the packaged app's behavior, not just a Linux/macOS
unit test or a successful Windows installer build. No Windows run is claimed
for this documentation-only PR. Graceful shutdown is tracked separately in [#1370](https://github.com/unicef/adt-studio/issues/1370), a non-blocking
follow-up; crash recovery remains required even after shutdown improves.

## Review findings carried forward

Sources: [3 October #644 review](https://github.com/unicef/adt-studio/pull/644#pullrequestreview-5403503410),
[12 December #887 review](https://github.com/unicef/adt-studio/pull/887#pullrequestreview-6313182339)
and [12 December #644 review](https://github.com/unicef/adt-studio/pull/644#pullrequestreview-6313182924).

| Finding | Required disposition / evidence |
|---|---|
| Obsolete base/stack | Rebuild this spec-only PR on `develop`; no old prerequisite implementations |
| Unapproved spec/ADR | Explicit D1–D4 decisions; do not infer approval from author or agent reports |
| P1 stranded writer lock | B + D: startup/read/stage/CLI success from valid committed inputs despite a stranded prompt lock; live/paused writer safety, competing recovery and Settings → Prompts global recovery |
| New production callers | C: setup chat/recommendation, both easy-read engines, Sectioning consent, catalog/speech readers and current stage/agent paths |
| Model variant visibility | C + E: retain the model owner table but revise book precedence; use effective task model/shared reviewer model and effort; task/default transport fixtures and global-generic fallback distinction |
| M6 nested symlink gap | B/D: valid root with nested escaping link; HTTP 400 and no outside write; mutation of guard makes test fail |
| M11 bounded CLI gap | C: actual bounded-Sectioning CLI transport uses global override; mutation removing root makes test fail |
| #644 image prompt reads | C: `ai_image_generation`, `ai_image_edit`, `image_translation` consume saved selected versions |
| #644 misleading save path | D/E: editor displays the actual sent text; saved-model labels remain history metadata |
| #644 optional/missing revisions | D: Save/Reset/Restore require loaded revision; stale/missing attempts retain saved selection and editor draft |
| #644 CLI global regression | C/D: ordinary and bounded CLI use writable global overrides |
| Create prompt files | B/D/E: each target revision, explicit inherited-identical materialization, retained partial results, refreshed missing-only retry and no concurrent overwrite |

The separate model-warning issue #1304 item 3 remains separate; changing that
copy or its model-selection semantics is not silently included here.

## Remaining review and implementation gates

Product decisions are incorporated in the [51-item map](SPEC-0011-acceptance-map.md), including the answers to all four consolidated questions. Alexey and Elias approved the coherent revision at `6b78db760`; approvals are recorded in spec/INDEX/ADR. Their recording clarifications are incorporated here; later technical additions are identified in the specification’s approval-scope record and received [exact-head technical reapproval](https://github.com/unicef/adt-studio/pull/887#pullrequestreview-6465484149) at `f6ac8f60b`; #887 merged as `9a39d989e`. Implementation changes still require their own review and CI. No repeat product question is needed for settled choices.

The minimal dependency graph is R0 → R → D upgrade candidate, without requiring D implementation before R ships; B (inactive primitives) → C (compatible readers/capture) → D (activation plus essential clients/recovery), with S (Models/Speech storage) parallel but mandatory in D's release; E (presentation/history acceptance) and F (receiver baseline/freshness completion) follow their actual runtime dependencies. C does not activate the changed precedence on its own. The separate shipped-update SPEC-0001 amendment follows D/S; #1375 marker UI remains separate. R0’s manifest must be frozen with D-compatible consumer fixtures before R's first release. If D merges first, @ksokolovic owns a release hold until S is merged and combined 6b/S-1–5 passes, with @rechkunov coordinating evidence. No implementation slice merges merely because #887 lands.

The [transition contract](SPEC-0011-transition.md) records the proposed concrete interface targets for collision-safe rescue and Settings. The installer owner must confirm the concrete physical root/serialization; those are technical coordination items, not unanswered Elias product gates. Create bounded trackers for S and the later freshness amendment after duplicate search, and supersede operative acceptance in #1366/#1367/#1368/#1369/#629 while preserving historical reports. This document does not claim those external updates are done.

Carry [the 13 December technical review](https://github.com/unicef/adt-studio/pull/887#pullrequestreview-6316378476)
into C/E: derive task inheritance and associated prompts from `STEP_TASK_MODEL_TARGETS`,
including Translation-only Easy Read coverage (#1367 / #629). D must specify and
test mounted-volume recovery-copy/selection storage and precedence after a changed
`PROMPT_OVERRIDES_DIR` before activation (#1368). Every new string targets all
supported locales, currently six including Ukrainian, from the locale registry.

Before D merges, @rechkunov coordinates the Windows build and scheduling
with @gbergengruen and records results in #1368. Assignment alone is not execution.
The implementation owner supplies the remaining desktop, Docker, editor and
freshness/portability evidence. All 19 ACs remain open until their owning slices
supply evidence; merging this spec closes no runtime acceptance criterion.

## Dependent PR handling

#888's repair changes actually call `resolvePromptOverridesDir` and use captured
prompt engines in `apps/api/src/services/page-edit-service.ts`. Moving its old
head directly to `develop` would not remove that dependency or its old stack.
Before rewriting #887, #888's base was moved to
`archive/pr-887-implementation-20261212`, exactly the same old base commit. Its
head and byte-for-byte GitHub diff were verified unchanged. #889's head and diff
also remain unchanged, and it retains its current #888 base;
#885, further downstream of #889, is untouched.

This is temporary preservation, not a landing base. The owner must reconstruct
#888's own synchronization changes on current `develop`, using the new prompt
reader/capture slice only where its runtime imports require it, and then rebase
#889's own recovery changes onto the appropriate current dependency. Preserve
their actual publication/protection contracts; do not mechanically replay old
prerequisite implementations. Coordinate that separate work with @rechkunov.
Do not delete the archive while it is an open PR base. Do not let #887's eventual
auto-deletion change this temporary base.

## Verification of this spec-only preparation

Historical measurements at `develop` `01fbc374f4dbbedf998c4034d9caefa1cec93f9a`, virtual merges confirmed
173 conflicted files for old #887, 30 for September #887, and 19 for #644. The
September diff alone has 4,541 changed code/test lines excluding docs/catalogs,
which is why it is source material for multiple slices.

This change adds only documentation. Local verification checks whitespace,
document links, AC/decision coverage, ADR indexes and consistent spec/INDEX state.
No application tests, platform smoke tests, browser acceptance or paid-provider
calls are claimed for this preparation. Historical test/CI/platform reports stay
attached to their old commits and must be replaced by current slice evidence.

## Evidence and non-goals for the revision

The released Windows baseline demonstrating lost global prompts/default-model/Speech settings is diagnostic evidence, not candidate acceptance. Idle force-kill is not kill-during-write. The platform ledger must distinguish real-PC packaged run, actual updater-button path, silent/manual installer, all-users installation and macOS; do not infer one from another. Initial macOS loss is accepted only with documented backup/release guidance; post-D upgrades retain edits.

#1370 graceful shutdown stays non-blocking; #1374 automation owned separately cannot replace the packaged Sandbox/VM merge gate or real-PC/in-app-update pre-release gate. Old-template required-input failures belong to #1015/#1359. Only #1304 item 2 model/effort alignment belongs to C. Collapse UI and #958/#849 speech behavior remain separate. #1312/#1313 own frozen Storyboard receipts/recipes and must coordinate selection-revision consent with C/D.

## Recording-revision acceptance additions

AC-12/13/L01 includes consent surviving only a proved equivalent migration (same family choice and bytes, or the captured per-consumer/model sources and bytes with unchanged model/config for unresolved migration), and refusal after managed Save/Restore/Use default including A→B→A. AC-19 adds the dynamic-include 1/20 edited-family fixture: record the [accepted current edited-family bound](SPEC-0011-prompt-persistence.md#accepted-dynamic-include-measurement-and-follow-up), measured separately from history/page scaling, while retaining initial-preview consent. The delivery owner assigns C’s owner to track the narrower dependency-inventory follow-up alongside #1312; this is not a prerequisite to accepting the current bound; no runtime AC is closed by that acceptance. Deterministic counts remain required and five-run macOS/Windows timings support Alexey’s judgment; expanded Windows timing dates are agreed at artifact handoff.

D’s mixed-version fixture uses a released stable build and D beta against one shared books folder. An enforced incompatibility or scoped conflict must prevent silent legacy Save loss; the engineering mechanism remains to be reviewed before activation. Docker disclosure/backup and persistent S overlay, Linux AppImage/deb unverified status, and out-of-scope global render templates are explicit in the transition contract. No platform test is claimed by this recording revision.
