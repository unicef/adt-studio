# SPEC-0011 product and review coverage

This retains 51 stable obligation IDs for the revised [specification](SPEC-0011-prompt-persistence.md), [transition contract](SPEC-0011-transition.md) and [delivery record](SPEC-0011-delivery.md). All entries below have a contract destination; implementation/evidence remains pending unless identified as a completed decision or documentation item. They do not close an AC. Implementation PRs attach exact-head test, platform and reviewer evidence to the listed IDs.

Names: Alexey is @rechkunov (technical review/coordinator), Elias is @elasticsounds (product), Guillermo is @gbergengruen (Windows execution), and @ksokolovic owns delivery. Stable IDs `S01–S08` are snapshot/performance obligations, distinct from Settings slice S and its hyphenated `S-1–5` criteria. `F01–F08` are later policy obligations, distinct from implementation slice F (imports). Keep these stable IDs rather than renumbering historical references.

Sources are the six product decisions and small points linked in the specification, [Alexey's refinement](https://github.com/unicef/adt-studio/pull/887#issuecomment-7706188370), [later technical reply](https://github.com/unicef/adt-studio/pull/887#issuecomment-7736938597), and the answered Q1–Q4. Q3 fixes global inheritance on book Use default; Q4 fixes release coupling/loss disclosure. Supersede older acceptance text without rewriting historical reports.

| ID | Obligation | Slice / acceptance | Contract location |
|---|---|---|---|
| P01 | One active book edit per logical prompt survives model switches; globals remain per-model and no-book-edit lookup retains its intended fallback. Record the accepted costs: an edit can bypass a tuned prompt, stops shipped prompt improvements reaching that prompt until reset, and replaces automatic per-model switching within a book with manual version restoration. | B/C/D; AC-3/9 | Scope and precedence; transition migration |
| P02 | Add all three named AC-3/4 fixtures: edited Sol → Luna, then Use default selects Luna's shipped prompt in the no-global-override fixture (applicable globals tested separately); edited base → Sol, including Rendering, Visual Review and Book outline; saved-model-labelled versions that can be restored. | C/E; AC-3/4 | Named transport/model fixtures |
| P03 | Define deterministic legacy base/model migration, off-model-only copies, at most one active family edit, and retained history; no timestamp guesses. | B/C/D; AC-3/14 | State marker and transition migration |
| P04 | Assess freshness when hidden base edits reactivate, including actual Outline/Extract/Sectioning and #1313 consumers; classify user-input effects separately from shipped-only updates. | C/F; AC-12/13 | User-input freshness classification |
| P05 | Revise Scope and precedence, AC-3/4, D1, ADR 027, `MODEL_PROMPT_VARIANTS.md`, matching test/INDEX/invariant references. | @ksokolovic; documentation revised | Spec/ADR/model guide/INDEX/invariants |
| P06 | No model-switch popup or fallback warning in a book; show current-model default without an edit and stable saved text with an edit. | D/E; AC-1/4 | Minimal editor behavior |
| P07 | Obtain renewed shared-lookup review from Alexey; Zig was invited to flag objections, not made an extra approval gate. | @rechkunov; re-review pending | Final technical re-review |
| I01 | Replace the receiving-host-difference sentence and AC-17; cover import and merged-back parts across all consuming stages. | F; AC-17 | Receiver baseline |
| I02 | Preserve sender-current evidence through receiving baselines, sender-stale state, and conservative unknown/conflicting cases; do not reuse evidence-less legacy baselines blindly. | F; AC-17 | Sender evidence and conservative import |
| I03 | Book edits/history and actual sent-prompt logs travel; copying global prompts/settings between computers remains excluded. | F; AC-17 | Book-only portability |
| I04 | Saving a prompt later in the book or global Settings still affects actual consumers; Save itself starts no generation. | C/D/F; AC-12/13 | Actual consumer invalidation |
| U01 | Remove permanent source/destination labels and new path/success messaging. Put the book-scope sentence in the existing description. | E; AC-1 | Editor description |
| U02 | Keep existing dirty dot/bottom bar; no extra unsaved-state label. Retain draft/error/conflict/history/navigation guards. | D/E; AC-5/11 | Draft/leave guards |
| U03 | Contextual Using your edit / Use default below toolbar; absent without edit; tuned hint reflects actual reset result including globals. | D/E; AC-1/4 | Actual reset result |
| U04 | Toolbar contains Model, Retries, Versions and Liquid guide on one line; Reset leaves it. Use 1100px as a useful regression scenario from Elias's mock-up, not an independently approved minimum-window policy. | E; AC-1 | 1100px browser fixture |
| U05 | Remove the book fallback badge; in global Settings use the neutral grey Standard prompt badge and applicable override explanation. The same edit line/Use default may serve global edits. No source/destination labels there either. | E; AC-1/4 | Global neutral badge |
| U06 | Editor text must match actual execution; retain logs, existing save bar/leave guard and no false success on errors. | C/D/E; AC-4/11/12 | Displayed/sent parity |
| S01 | Capture prompts at run admission once for pages/images/languages and keep the same resources through retries/review/publication. | C; AC-12/19 | Run capture |
| S02 | Stage status, Library and Speech refreshes add no lock/migration/history reads and no prompt-file work beyond baseline. | C/D; AC-19 | Status operation counts |
| S03 | Startup/Library listing performs zero per-book prompt work; initialize a book on first Save or stage run rather than every read/open. | C/D; AC-14/19 | Lazy initialization |
| S04 | History enumeration is deferred until Versions; 0 versus 300 saved versions must not change run/status operation counts. | B/C/D; AC-19 | History-independent steady-state reads |
| S05 | If any cache is introduced, new admissions observe app, CLI and manual-file edits; an admitted run keeps its captured inputs. An in-memory cache is optional. | C/F; AC-12/19 | New-admission visibility |
| S06 | Add deterministic counts for 1/20 pages and 1/3 languages, status against develop, 0/300 history, and zero per-book startup/Library work. | C/D; AC-19 | Deterministic count matrix |
| S07 | Supplement counts with before/after real-book stage and status timings on macOS and Windows; cached model responses, five-run medians. Put the proof in the implementation PR, linked to #1368 evidence where applicable. | C/D; @rechkunov judges evidence | Five-run Mac/Windows timing proof |
| S08 | Fix #1312 whole-directory receipts before its merge, per Alexey's section 5 requirement; capture only actual resolved resources while preserving live page/consent guards. Name mid-run Captions Save and Global prompts Save fixtures and repeat with 300 history versions. #1313 must consume the same snapshot rather than rereading live files. | #1312/#1313 respective owners; C interface coordination | Frozen actual resources and selection revisions |
| W01 | Change AC-15 and all delivery-gate wording from platform acceptance to before D merges into develop. | D; AC-15 | Merge gate |
| W02 | Guillermo executes Windows evidence; Alexey coordinates artifacts. Final handoff includes expanded step 6 and timings beyond the original steps 1–5 availability confirmation. | @gbergengruen executor; @rechkunov coordination | Expanded artifact/run handoff |
| W03 | Record actual candidate SHA/artifact, environment and steps 1–5/6a prompt results before D merge, plus combined D+S 6b before release. Installer build or CI success alone does not pass the gate. | D; AC-15 | Actual candidate evidence |
| W04 | #1370 stays non-blocking; #1374 automation is separate and cannot replace the real-PC run. | #1370/#1374 existing owners | Independent follow-ups, no replacement of gate |
| M01 | Rename global scope/recovery wording to Global prompts / Recover global prompts across spec, issues and all supported locales. | D/E; AC-18 | Global prompts/recovery strings |
| M02 | Create prompt files displays one concise honest result plus Retry. Retain internal per-target completion/unknown/failure reconciliation and concurrency safety. | D/E; AC-7/11 | Truthful partial result and retry |
| M03 | Default-model Rendering AND Visual Review displayed→edit/Save/send→Use default/send fixtures; shipped reset when no global override, global inheritance separately. | C/E; AC-3/4/12 | Rendering/Visual Review transport |
| M04 | Rewrite the existing AC-4 test in `packages/llm/src/__tests__/prompt.test.ts` that keeps global Sol ahead of book-base edits. | C; AC-3/4 | Reversed global-Sol/book-base fixture |
| M05 | `html_edit_verify` uses the editing model and associated effort; align model table, editor and execution (`page-edit-service.ts`). Check Elias's stated unchanged default-install behavior as well as a divergent task/default fixture; report any actual effort difference. | C; AC-3/4/12; #1304 item 2 only | Editing model and effort |
| M06 | Record known shipped-base identity on D first global writes; preserve unknown legacy provenance. #1375 global marker UI stays separate. | B/D; AC-9/12; #1375 separate | Version and captured source provenance |
| M07 | Consolidate all decisions, obtain Alexey technical re-review and Elias final approval; do not apply old approval to the changed contract. | @ksokolovic revision; Alexey/Elias re-review | Approval records remain pending |
| M08 | Retain accepted two scopes, read-only shipped files, version retention, error drafts and scoped recovery panel. | B/C/D/E; AC-2/5/8/9 | Retained core storage/recovery contracts |
| G01 | Apply accepted Windows rescue plus loss disclosure, initial macOS backup guidance, and post-D durability; Q4 is answered. | Product settled Q4; R/D/S delivery pending | Platform transition/loss disclosure |
| G02 | Alexey assesses options and Settings exposure. | Alexey assessment completed; runtime proof pending | 14 December technical response |
| G03 | AC-14 starts from a real installed-release update, not only a fabricated legacy folder. | R/D; AC-14/15 | Real installed-release fixture |
| G04 | Save both a global prompt and a book prompt, then exercise previous-release upgrade through silent and manual paths and same-source candidate with higher version. Verify both edits, text visibility and actual sent prompt. | D; AC-15 steps 6a; S step 6b | Matching identity and transport |
| G05 | Automate the update scenario in #1374 while preserving the manual gate. | Zig / #1374 existing owner | Automated upgrade independent of manual gate |
| G06 | Record exact upgrade artifacts, paths, identity, environments and results. Settings S-1–5 is mandatory in D release; keep a precise platform coverage ledger. | R/D/S; AC-15 and S-1–5 | Exact platform/evidence ledger |
| F01 | Distinguish app-shipped prompt/default-model changes from user content/prompt/model/settings changes using the existing freshness system. | @ksokolovic amendment owner; tracker creation pending | Later SPEC-0001 policy after D/S; not slice F |
| F02 | Apply accepted-current semantics consistently to sidebar, stage page, items, dependent stages, Preview and Export. Include #1313's incoming prompt/model-aware recipes. | @ksokolovic amendment owner; tracker creation pending | Later SPEC-0001 policy after D/S; not slice F |
| F03 | Only when applicable, show the specified one-line grey offer, without an icon or accent colour, on the stage page; Re-run links to Settings and starts no generation. | @ksokolovic amendment owner; tracker creation pending | Later SPEC-0001 policy after D/S; not slice F |
| F04 | Dismissal persists per book/stage until a later shipped update; Settings retains its line after dismissal. | @ksokolovic amendment owner; tracker creation pending | Later SPEC-0001 policy after D/S; not slice F |
| F05 | No Library/sidebar/top-bar warning, attention box, Update all button or item out-of-sync marker for shipped-only changes. Storyboard permits at most the line in its Re-run dialog. | @ksokolovic amendment owner; tracker creation pending | Later SPEC-0001 policy after D/S; not slice F |
| F06 | Remove the offer after the run actually adopts newer inputs; account truthfully for partial/protected runs while retaining replacement protection and real request/cache identity. An ordinary re-run does not discard a book prompt edit or adopt the shipped prompt it overrides; apply the accepted costs in P01 when determining offer eligibility/completion. | @ksokolovic amendment owner; tracker creation pending | Later SPEC-0001 policy after D/S; not slice F |
| F07 | Separate SPEC-0001 amendment after D/S, using one freshness system. Storyboard may precede it; historical proven shipped-only repair permitted, unknown stale remains. Reported 0.11.0→0.12.0/default-model cases are fixtures, not assumed proof. | @ksokolovic amendment owner; tracker creation pending | Later SPEC-0001 policy after D/S; not slice F |
| F08 | Mock-ups are available if needed; obtain them only if placement remains uncertain. | @ksokolovic amendment owner; tracker creation pending | Later SPEC-0001 policy after D/S; not slice F |

## Later findings retained alongside the 51 IDs

| ID | Obligation | Owner / evidence |
|---|---|---|
| L01 | New Save/Restore A→B→A invalidates destructive consent even when content returns to A; ordinary runs retain snapshots. | C/D; AC-12/13 transport/API tests |
| L02 | Stable matching installer identity and actual step-6 replacement; beta side-by-side is insufficient. | R/D; AC-14/15 artifact ledger |
| L03 | Sparse durable Models/Speech choices, explicit-equal-default provenance and S-1–5, mandatory in D release. | Separate S tracker/PR; transition contract |
| L04 | R may precede D but freezes concrete interface with D fixtures and passes its own upgrade acceptance before release. | R/D coordination, no retroactive certification |
| L05 | Historical signature replay can match values without proving provenance; explicit user choice equal to old default remains conservative. | Later amendment; historical compatibility fixtures |
| L06 | Off-model-only copies and multi-consumer ambiguity are engineering migration decisions for Alexey, not another product gate. | C/D pure projection + materialization tests |
| L08 | Reactivated rescued global edits are user-input changes; pending/conflicting ingest retains the previous effective values and scoped Settings recovery. | D/F; AC-12/13/14 |
| L07 | Actual required-input template failures stay with #1015/#1359; #1304 only item 2; collapse UI and #958/#849 remain separate. | Respective existing owners |

No runtime tests, platform acceptance or final human approval are claimed by this map. The delivery owner supplies evidence; Alexey coordinates technical review and Guillermo executes the Windows run.

The installer R/R0 tracker, Settings tracker and later-policy tracker have draft scopes in the publication handoff; they are not yet created or claimed assigned to an implementer. B does not depend on their public issue numbers.
