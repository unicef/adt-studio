---
id: SPEC-0011
title: Explicit prompt scope and durable prompt persistence
status: in-progress
owner: "@ksokolovic"
approvers: ["@rechkunov", "@elasticsounds"]
decision_review:
  reviewer: "@rechkunov"
  date: 2026-12-22
  source: "https://github.com/unicef/adt-studio/pull/887#pullrequestreview-6465484149"
  decisions: [D1, D2, D3, D4]
  outcome: approved
  final_approval: recorded
  approved_head: "f6ac8f60be14557fad925f14d2f0d14b97562443"
product_review:
  reviewer: "@elasticsounds"
  date: 2026-12-21
  source: "https://github.com/unicef/adt-studio/pull/887#pullrequestreview-6449051737"
  outcome: approved
windows_acceptance_executor: "@gbergengruen"
issues: ["#629"]
prs: ["#887"]
adr: "docs/DECISIONS.md#027-prompt-overrides-use-writable-roots-and-versioned-selections"
created: 2026-09-22
updated: 2026-12-26
---

## Approved decision

The book prompt editor preserves one active user edit across model changes and uses a minimal contextual edit/default control. Saved overrides are immutable, versioned files in a writable book or global override directory; bundled application prompts remain read-only. Save, reset and version selection have one conflict-safe persistence contract, and every production caller resolves the same effective template.

The specification landed in spec-only [#887](https://github.com/unicef/adt-studio/pull/887). [#629](https://github.com/unicef/adt-studio/issues/629) remains the user-facing delivery issue. Owner: **@ksokolovic**. Review and coordination: **@rechkunov**. Approval records remain separate from delivery ownership.

### Current integration basis

Use current `develop`, refreshed at `5ea3588d7516b0b50d6173ac0709902e6b4dd2e7` for this revision. [#879 / SPEC-0001](https://github.com/unicef/adt-studio/pull/879), [#880 / SPEC-0002](https://github.com/unicef/adt-studio/pull/880) and [#884 / SPEC-0003](https://github.com/unicef/adt-studio/pull/884) have merged. Preserve their current scope, protection and publication contracts; merged code is not blanket approval of new behavior. SPEC-0001's recorded integration/acceptance limits remain unchanged.

[#886](https://github.com/unicef/adt-studio/pull/886) is not a prerequisite for durable prompt persistence. Do not import its old full-resume implementation or broaden Storyboard/source-generator regeneration. Freshness work extends existing catalog/input comparison; it does not create another invalidation engine.

### Problem and reusable evidence

[Rechkunov's 12 December review](https://github.com/unicef/adt-studio/pull/887#pullrequestreview-6313182339) reproduced a global Save failure on current `develop` with read-only bundled prompts (`EACCES` creating `PROMPTS_DIR/.versions`). The historical #887 implementation saved to writable storage but had a P1 recovery defect: a stranded prompt writer lock stopped API startup and ordinary prompt reads. Its passing tests/CI do not establish current integration or recovery acceptance.

The September range `737d3314..bb9e6420` contains the reusable persistence/editor work, including all four #644 commits with attribution. [The delivery record](SPEC-0011-delivery.md) preserves exact heads, attribution, review findings and the split. #644 is superseded; its separate merge is unnecessary. The original issue requires reliable storage and understandable book scope, dirty state and save behavior. The later product decisions replace its original label-heavy presentation; storage alone cannot close #629.

This changes storage and cross-package contracts and belongs in the spec lane under [SDD §3](../SPEC_DRIVEN_DEVELOPMENT.md#3-choosing-a-lane).

## Goals

- Make book scope, dirty state and effective saved text unambiguous without permanent source/destination labels.
- Survive app/browser restart and supported desktop/container packaging without writing bundled resources.
- Retain every saved version through reset and restore, and reject conflicting edits rather than overwriting them.
- Make editor preview, API generation, agents and CLI consume the same selected prompt content.

## Non-goals

- A prompt database, new role/permission system, cloud synchronization or a persistent session-only prompt mode.
- Changing prompt output schemas, tuning prompt quality or rewriting provider/model discovery.
- Replacing user-edited render templates, StyleGuide storage or unrelated editor implementations.
- Automatic paid regeneration after Save, or guaranteeing identical behavior on a machine with different global settings.

## Proposed design

### Options

| Option | Relative cost | Decision |
|---|---|---|
| Add labels to current writes in the bundled directory | Small | Insufficient for packaged read-only resources and reset history. |
| Writable override roots plus immutable files and shared resolution | Moderate cross-layer integration | Recommended; extends the current storage model. |
| Database-backed prompt service | Large migration and duplicate source-of-truth risk | Rejected for this issue. |

### Scope and precedence

Only two save scopes exist: **This book** and **Global prompts**. Bundled defaults are a read-only source. An unsaved buffer uses the existing dirty indicator and save bar, not another persistence scope or label. A book editor always saves to that book; changing a global prompt requires the explicit global settings surface.

**Selected model means the effective model the task actually runs with**, not simply the book's `default_model` or the prompt family's base model. Use the task's model (for example `page_sectioning.model`) after normal configuration resolution, including configured task-to-task inheritance before `default_model`. Derive inheritance and associated prompts from `STEP_TASK_MODEL_TARGETS` in `packages/types/src/task-models.ts` (`inheritsFrom` and `extraPrompts`), not a parallel list. Easy Read and core TTS inherit Translation; Image Cropping inherits Image Meaningfulness. A prompt without its own model picker inherits its owning task's model: Sectioning owns `page_sectioning_refinement`, `html_edit` and `html_edit_verify`. Global prompt settings may explicitly select a model candidate, but a step's editor preview and Save destination must agree with that step's runtime model. Include a fixture where the task model differs from `default_model` and exercise the reviewer prompt without a separate picker, plus Easy Read with only the Translation model configured.

Resolve an active **book edit first**, by logical prompt family, regardless of the selected model. Each materialized book family has one active selection; the model at Save is retained as version metadata, not an applicability restriction. Switching Sol → Luna never hides a newly saved or materialized edit. This intentionally lets an edit bypass tuned prompts and shipped improvements until Use default; per-model history is restored explicitly instead of switched automatically. Without an active book edit, resolve the requested exact-model candidate across writable global and bundled roots, then generic fallback across those roots. A global generic edit may therefore still be shadowed by a shipped model variant; the book-family rule does not change global variant selection. Use this same algorithm in every reader and execution path. The [model guide](../MODEL_PROMPT_VARIANTS.md#runtime-resolution) distinguishes the target contract from historical behavior.

Within a global candidate, an explicit immutable selection wins over compatible legacy files. **Book Use default** clears the active book edit and inherits the applicable global prompt, then shipped defaults. **Global Use default** publishes a shipped-default selection for the requested candidate, suppressing its legacy/global saved versions. Resolve shipped exact-model then shipped generic text, including a custom variant with no shipped counterpart; do not fall through to a global generic edit for this explicitly reset candidate. Both retain history. Book Use default publishes an explicit family inherit selection suppressing every legacy per-model copy; inherited global edits do not show the book’s “Using your edit.” line. The tuned-model hint is shown only when the actual result of Use default is tuned text, not merely because a shipped variant exists. Global overrides may prevent that result. Restoring a historical book version creates a new active family selection and preserves its saved-model label.

| Storage target | Proposed location |
|---|---|
| Book override | `<book>/prompts/`, including immutable versions and selection metadata. |
| Server/CLI global override | `PROMPT_OVERRIDES_DIR`, default `<BOOKS_DIR>/.adt-studio/prompt-overrides`. |
| Desktop global override | Writable Electron application user-data path supplied by the desktop host. |
| Bundled defaults | Existing `PROMPTS_DIR`, never mutated by editor saves. |

Global overrides are application settings, not book-specific content. Book overrides, the prompts actually used in call logs, and book run provenance stay within the book. Moving or merging back an archive preserves book overrides and actual call provenance. A receiver baseline preserves outputs proved current at export despite receiving-host global differences; it does not rewrite their generation provenance. Sender-stale outputs stay stale. Missing, contradictory or unprovable sender evidence remains conservative. Subsequent user changes still affect actual consumers. Global settings are not portable book content.

The deployment adapter resolves filesystem roots; pure prompt functions receive those roots as parameters. Pipeline/LLM packages must not import the API service to discover them. Shared schemas belong in `@adt/types`, and Studio uses HTTP only for persistence/resolution.

### Read and mutation contracts

Read responses include requested name/model, resolved candidate, content, source (`book`, `global`, `bundled`), save target, version if applicable, a logical destination path and an opaque revision. Keep physical host paths out of ordinary UI unless an explicit diagnostic needs them.

The revision covers the owning root selection, selected candidate, effective content and inheritance/selection state, so a changed inherited template or a reset-to-default conflicts with an older editor even if the filename is unchanged. It must also distinguish an A→B→A selection sequence when mutation ordering matters; a content-only hash is insufficient as a write concurrency token.

Save, reset and selecting an old version all supply the revision read by the client. A missing revision returns `428` with a structured precondition error; a mismatch returns `409 PROMPT_CONFLICT` with the current readable state. Do not let a caller bypass protection by omitting the field. This is a deliberate tightening of PR #644 and requires coordinated client migration before enforcement.

Under a per-target writer gate, re-read and compare the revision, validate input, then publish exactly one selection. Concurrent requests with the same revision have one winner; others conflict. The gate covers reset and restore as well as Save, including supported processes sharing a root. An ordinary Save with a current revision that changes neither effective bytes nor the requested selection/materialization state is a no-op. Explicitly creating a missing model variant changes that state even when its bytes equal the inherited generic prompt; it must create and select the variant. A retry after an ambiguous network outcome first re-reads the state; it does not blindly create another version.

**Create prompt files** for a new model is an explicit create-variant operation, not an ordinary identical-content Save. For each missing prompt, read the **target variant's** current revision (including its absent/inherited state), then submit that revision with the copied generic bytes and explicit creation intent. Never reuse the generic source revision or bypass 428/409. The mutation must materialize the target variant, so later generic changes do not silently change that copy.

The copy loop is a sequence of independently atomic mutations, not an all-or-nothing batch. Stop on the first failed or ambiguous response: retain the model registration and every successfully selected variant/history; a rejected mutation leaves its target's prior selection unchanged, and unattempted targets remain untouched. Keep per-target created/skipped/failed/remaining/unknown states internally; show one concise truthful result sentence and Retry. Do not count an unresolved response as a confirmed failure or success. Do not announce full success or roll back successful copies. Refresh target states before retry; skip variants now present and retry only still-missing ones with newly read target revisions. A concurrent target creation/edit conflicts rather than being overwritten. Reconcile an ambiguous response by reading the target before retrying, preserving newer content and avoiding duplicate versions. Cover partial failure, same-byte materialization, concurrent creation and ambiguous success in AC-5/7/11 tests.

Validate names, model/candidate identity, book labels, content and version selections using Zod and existing path-containment rules. A client cannot choose a filesystem root or arbitrary version path. Unsupported/missing prompts return a clear error. Preserve the current trusted-user permission boundary; this task does not grant global-edit access to new roles or add role management.

### Durable publication, reset and history

A durable format/state marker is **per book family**, and per canonical `(logical family, exact model key or generic)` candidate for globals, not a whole-root initialization flag. The first committed new-format family namespace publishes its marker and selection state together; temporary preparation directories are not committed namespaces. A family with no committed namespace uses legacy projection, while a present namespace with a missing/corrupt marker or state-specific payload is an error. Saving one family never marks unrelated families initialized. Each book family has a state `legacy`, `materialized` (selected version or explicit inherit), or `unresolved`; global state is per candidate. State, root identity and monotonic selection generation participate in revisions. Before a namespace exists, a legacy revision binds the captured legacy inputs and absence of that namespace; the first managed Save/Restore/Use default publishes a new namespace generation and invalidates legacy consent. Pure equivalent migration follows the narrowly defined consent translation below. Managed A→B→A mutations are detectable; unrecorded external historical ABA cannot be reconstructed from equal bytes and is not claimed detected. A materialized state requires a valid selected-version or inherit payload. An unresolved state instead requires a validated immutable compatibility snapshot of the effective per-model selections; readers use that snapshot, not fresh latest-history discovery. Missing/corrupt state-specific payloads are errors, never reinterpreted as legacy. An unresolved family is a scoped migration conflict, not an activated family edit; explicit Save/Restore/Use default resolves it. The cross-model guarantee applies to materialized selections. These state semantics are settled before B schemas/tests; C implements the read projection and D activates it.

**Consent across first materialization:** a migration alone may translate legacy consent to the resulting namespace only when it proves the same logical family choice and exactly the same effective bytes as the legacy projection the user confirmed, with no intervening managed selection change. A structural namespace/revision change alone must not force an otherwise identical first Retry/Replace to fail once. A changed winner/content, unknown equivalence, or managed Save/Restore/Use default still requires fresh consent; matching bytes alone cannot excuse those user actions. This translation changes only the prompt namespace revision check; all existing dependency and replacement guards still apply, including when migration retains an unresolved compatibility snapshot. For an `unresolved` snapshot, equivalence means the same selected source and bytes for every consumer/model used by the consented operation, compared against the captured consent (not a fresh legacy read), with the same model/config snapshot; an uncovered consumer/model or any differing entry requires fresh consent. Test both the equivalent-migration (including unresolved snapshots) and managed A→B→A cases through the admission/API boundary.

Create a new immutable version with exclusive creation, then atomically publish the selection pointer in the same directory. Report success only after the durable version and selection are readable through the normal resolver. Failure before pointer publication leaves the old selection active. Unselected orphan version files must not become current just because they sort latest.

A corrupt/missing selection in the new format is an explicit recoverable error, not license to silently choose arbitrary content. Legacy “latest file” discovery is allowed in the read-only legacy projection and migration only where the family has no committed new-format namespace; materialize a validated selection before new-format writes begin.

Reset publishes an inherit/default selection while retaining all saved bytes. Selecting an older version records a new selection revision; it does not rewrite that version. A later return to an earlier version remains possible after reset. Temporary files and migration artifacts may be cleaned, but only when they are not referenced by any retained selection/history record.

### Startup, reads and writer recovery

A stranded prompt lock must not stop application startup or reads of valid committed prompts. Read/list operations do not run migrations or acquire a mutation gate. If migration/editing is unavailable, expose a scoped, translated reason and next action; keep unaffected books, saved content, Preview and export usable. Never silently substitute bundled defaults for corrupt or unreadable saved selections.

Serialize mutations across supported local processes sharing a writable root. Record a unique ownership token and enough host/process identity to prove a dead owner where supported; A responding PID alone or elapsed time is not proof of death; same-host ESRCH remains valid under the existing identity/namespace checks. A live/paused writer, permission-denied probe, ambiguous PID reuse, unknown host or container namespace must not be guessed away. Two recovery attempts have at most one winner; a former owner's cleanup cannot remove a successor's lock. Preserve ownership evidence and prompt history through interrupted recovery.

Ownership classification follows the existing `book-writer.ts` proof boundary. B records a unique token, host/PID and available process incarnation/namespace evidence (currently Linux boot ID, start ticks and namespace/container identity). Do not invent equivalent macOS/Windows evidence that the implementation cannot obtain.

| Ownership evidence | Permitted action |
|---|---|
| Proven dead in the same verified identity domain, or explicitly abandoned local lease | Automatic token-safe recovery; never remove a successor's lock. |
| Known live/paused owner | Refuse both unlock and copy activation; close the owning app and retry. |
| Same-host PID responds or probe returns permission denied, with no matching incarnation proof | Unverifiable-live: refuse both unlock and copy activation. PID reuse alone is not proof. |
| Missing legacy owner/PID, foreign host or unverifiable foreign namespace | No in-place unlock. Explicit coherent copy recovery may proceed without source mutation if no known local live owner exists; preserve source identity/history. Cross-host/network certification remains excluded. |

Use the actual existing proof predicates: a native Linux boot/namespace mismatch without matching recognized container identity is copy-only, not automatic death proof; unprovable Docker legacy layouts cannot fall through to native ESRCH. Copy refusal checks active local leases/admissions and every parseable current/previous reservation owner; malformed evidence is retained under the existing copy/path validation, never a license to unlock. Retry always re-probes ownership. On platforms lacking incarnation proof, restarting may resolve the PID but is not guaranteed proof; if it remains unverifiable-live, mutation/copy activation stays refused for that root with precise guidance, while committed reads and unrelated work remain available. No hidden-directory deletion or time-based waiver is the fallback. Test this terminal refusal as well as the successful dead-owner path.

Recover proven-dead ownership automatically. For the table’s unknown/foreign ownership class, recovery is copy-only: preserve original root/history, refuse a known or unverifiable-live local writer and revalidate before enabling edits in the new copy. It never unlocks or resumes mutations in the original root. A user must not have to delete a hidden directory to reopen the application. Recovery cannot silently claim a copied snapshot is current or discard a newer selection. The global recovery entry is **Settings → Prompts**, in the scoped global-storage error panel, with **Recover global prompts** and **Retry** actions; it is available even when no book is open. This applies to desktop user-data globals and server/Docker configured globals. It is separate from Library's per-book **Recover a copy** action. Do not add an always-visible warning to healthy books.

The global action preserves the original root/history and ownership evidence, captures a validated copy of committed selections and their retained versions into a fresh writable location managed by the deployment adapter, and makes the recovered location active only after successful validation/publication of the application's durable root selection. Choosing Recover global prompts requests that copy and activation; no second generic confirmation is required. A failed copy, changed source snapshot, concurrent recovery or failed activation leaves the previous root selection intact. The UI reports that this is a recovered copy, not an unlock or overwrite of the original. A root switch invalidates loaded editor revisions. Other instances are not silently redirected or allowed to delete the old root. Copy recovery does not waive the refusal: a known-live or unverifiable live PID blocks both in-place unlock and copy activation. For other unprovable legacy ownership, record the source snapshot identity and retained root in the recovered root; if the original later advances, surface a scoped divergence notice without overwriting either history. A known-live or unverifiable live PID is not overridden: explain how to close other instances/restart and retry. On macOS/Windows, PID reuse without incarnation proof follows this conservative path. No user edits an environment variable or deletes a hidden directory in this recovery flow; arbitrary network/cross-host activation is outside certified scope.

Use the applicable ownership/recovery semantics already present in `packages/storage/src/book-writer.ts`; avoid a separate weaker lock protocol or an unrelated wholesale storage refactor. Keep pure prompt resolution independent of API services. Shared-root network filesystems and unverifiable cross-host recovery are not certified by local-process tests.

Ordinary reads of immutable selections remain independent of writer admission. Generation spanning several calls and archive creation still require a coherent captured input set; remove migration-on-read without weakening snapshot or publication guarantees. A busy lock must not cause a five-second wait on every prompt GET.

**Stage and CLI runs use valid committed selections despite a stranded prompt lock.** The same rule applies to global and book prompt roots, ordinary stage runs and bounded-Sectioning CLI runs. After any optional one-time initialization attempt described below, capture the operation’s coherent committed prompt inputs without acquiring a prompt mutation gate or repeating migration, then proceed with those captured bytes; the stranded lock alone is not a refusal condition. Existing book-writer admission and guarded output publication still apply. If the required committed selection is corrupt/unreadable, the legacy projection cannot be computed coherently, or a coherent snapshot cannot be obtained, report that precise affected operation and recovery action before its provider calls; preserve prior output and keep unrelated work available. Never choose an orphan or silently switch to bundled defaults just to let the run proceed.

### Editor behavior

Use the existing description to say “Changes apply to this book only.” Keep the existing dirty dot, save bar and leave guard. Do not add permanent Using/Save to labels, a saved-path message, another dirty label, a model-switch popup or a book fallback badge. Under the toolbar, show “Using your edit.” and “Use default” only when an edit is active; it appears after successful Save. The hint “{model} has its own tuned prompt.” reflects the actual reset result. Model, Retries, Versions and Liquid guide remain on one line; Reset leaves the toolbar. Exercise the 1100px mock-up as a regression case, not an invented minimum-window contract. Global Settings uses the neutral grey “Standard prompt” badge and applicable edit/default line, with no source/destination labels or warning styling. Review existing tooltips for obsolete precedence explanations.

Dirty state compares the draft to its loaded revision. Saving disables duplicate submission but may allow continued typing: a response only clears dirty state for the exact draft sent, never newer unsaved keystrokes. Success refreshes the effective prompt and Versions without adding new success copy. Reload/restart returns committed text. Errors and conflicts retain the draft and dirty state, show the scoped error and never report success; offer explicit reload/review/retry without automatic merge. Use default and Restore resolve unsaved edits through the same guard. Late replies cannot cross books or model/editor contexts.

Saving starts no generation. User prompt/model/content/settings changes affect actual consuming inputs under SPEC-0001; unchanged effective content permits cache reuse. Ordinary in-flight runs retain captured inputs; a newer Save does not invalidate a safe unrelated run or relabel its logs. Consent for a destructive operation additionally binds the prompt selection revision: Save/Restore A → B → A must invalidate old consent even when cache content identity returns to A.

The accepted later shipped-update policy preserves existing-current output when **only shipped defaults** change. It is a separate SPEC-0001 amendment after D and durable Settings provenance, not F's import baseline or a second freshness engine. Storyboard may ship first. Until that separate amendment lands, existing shipped-change stale behavior remains; the independently approved collapse UI changes presentation only. Proven historical shipped-only cases may be repaired; unknown historical cases remain stale, with no automatic run. Matching an old default value or historical signature is not proof of source provenance: a user explicitly choosing that same value is the counterexample. Reactivating an old book edit (P04) is an effective user-input change, not automatically shipped-only because an app update exposed it. Assess actual affected consumers, including Outline/Extract/Sectioning and incoming #1313 recipes, without declaring every output stale.

The later amendment must keep sidebar, stage, item, dependency, Preview and Export results consistent; show only an applicable slim grey stage offer: “New prompts or models are available. Re-run if you want to use them. ×”. It is one line at the top of the stage page with no icon/accent; “Re-run” links to that stage’s settings screen and starts no run. Dismissal persists per book/stage until a later applicable shipped identity; the same sentence remains as one grey line above the Re-run button in that stage’s settings. No Library/sidebar/top-bar warning, Update all or item out-of-sync marker arises from shipped-only changes. Storyboard permits at most the line in its Re-run dialog. Clear adoption only for relevant newer inputs actually used, including partial/protected runs; a retained book edit may prevent adopting a shipped prompt. Preserve true request/cache identity, replacement protection and user/unknown-origin content.

### Production resolution, caches and migration

Use one resolution algorithm for API reads, prompt preview, stage runs, targeted page edits, agent tools and both regular and bounded-Sectioning CLI/DAG calls. Include all three image prompts (`ai_image_generation`, `ai_image_edit`, `image_translation`), setup chat/recommendation, both easy-read engines, output-catalog/speech fingerprints and Sectioning replacement consent. Pre-book setup uses global + bundled roots; only an owned book contributes a book root. Include effective template content and relevant includes in the existing request/cache input, not merely a filename or selected version label. The log records what was actually rendered/sent using the existing inspectable-call mechanism. Keep selection revisions distinct from effective-content cache keys: a same-byte restore changes mutation/consent identity while permitting valid cache reuse. In-flight calls retain captured bytes and fingerprints, including static includes/layouts. Dynamic dependency proof remains bounded and explicit, never a broad block on unrelated or saved work. No global cache deletion is required.

Use controlled global initialization without blocking startup or scanning books. Initialize each legacy/imported book lazily on its first Save or stage admission, never during startup, Library listing or status polling. Before capture, the first stage admission may attempt materialization once without waiting for the prompt gate; capture and execution themselves are gate-free. If it cannot acquire it, it may consume the same coherent pure legacy projection read-only; materialization is best-effort for that run, not a prerequisite when valid inputs are available. Save still requires successful guarded materialization. An unresolved migration uses its explicitly retained immutable compatibility snapshot and scoped recovery state; it cannot masquerade as a materialized cross-model edit. Record successful initialization, expose scoped failures, and offer an explicit retry; do not perform migration on every read or assume a process-level flag covers books imported later. A busy migration must not terminate startup. Migration remains idempotent. Keep source files and all saved versions intact. Never overwrite a newer target selection. If a same-named version has different bytes, preserve both with unambiguous identity or stop and surface a migration conflict; file existence alone is not proof of equivalence. A failed migration cannot announce success or fall back to writing bundled resources. Hand-edited flat files remain readable compatibility inputs; do not guess which shipped-looking files are user edits and move them destructively.

Legacy book migration uses the pure read projection and deterministic activation rules in the [transition contract](SPEC-0011-transition.md#d--rescue-consumption-and-active-book-migration). Effective-model saved edit precedes base edit; off-model-only copies remain retained history until explicitly selected. Multiple incompatible winners need scoped resolution, never a timestamp guess. C's new precedence is activated with D so a standalone C release does not change saved behavior without compatible mutation clients. A newly explicit Save always takes effect across models. The compatibility tests remain alongside the new-rule tests until D activates the latter. Alexey reviews the migration design before activation.

Capture relevant templates/includes once at run admission, shared across pages, images, languages, retries and review. Status performs no migration, locks or history enumeration and no more prompt file operations than the measured develop baseline. Startup and Library perform zero per-book prompt work. Versions enumeration occurs only when requested; 0 versus 300 versions must not change run/status operation counts. If caching is introduced, new admissions observe app, CLI and manual-file edits while admitted runs keep their snapshot. No cache architecture or unrelated optimization is mandated.

The [transition contract](SPEC-0011-transition.md) separates Windows installer rescue, D consumption, and mandatory durable Models/Speech settings. Every D global version records the applicable shipped-base identity when known, beginning with the first write, for future #1375; legacy provenance stays explicitly unknown. Captured run inputs retain source tier, selection identity and trusted shipped identity when available, separately from content digest. C owns capturing provenance and D owns version metadata; an immutable shipped-identity artifact, if introduced, is a bounded packaging responsibility coordinated with those slices. It is optional while unknown provenance is represented conservatively. A trusted build/release manifest can supply shipped identity; hashing a mutable `PROMPTS_DIR` alone cannot. Unknown identity remains unknown, not a guessed shipped attribution. #1375 marker UI is separate and non-blocking.

Docker defaults must place global overrides on persistent writable storage; document custom mounts. Before slice D activates recovery, its design and tests must specify mounted-volume locations for both the recovered copy and durable root-selection record, plus precedence when an operator changes `PROMPT_OVERRIDES_DIR`. Container recreation with unchanged configuration must retain the recovered selection; changed-configuration behavior must be explicit and preserve prior roots/history. These implementation obligations are tracked in #1368 and reviewed before activation. Desktop uses its writable user-data root. `templates/` remains derived from the bundled prompt location as today; moving overrides must not move template lookup to a nonexistent sibling of the override directory.

## Impact map

| Area | Expected work / coordination |
|---|---|
| Types/LLM | Shared persistence and revision schemas; one variant/fallback/pointer resolver. |
| API + agents + pipeline | Root injection for all generation paths, guarded mutations, migration and error mapping. |
| Studio | Minimal edit/default UI, effective-model parity, retained drafts/history and translations. |
| Desktop/Docker/CLI | Writable roots and persistence across restart; preserve template-root behavior. |
| PR #644 | Superseded; preserve attribution and carry all four reviewed gaps into the implementation tests. Closure does not close #629. |
| SPEC-0001 | Prompt-content changes are consumed as freshness inputs; this spec does not build a second invalidation engine. |

The approved decision is recorded in [ADR 027](../DECISIONS.md#027-prompt-overrides-use-writable-roots-and-versioned-selections). Technical and product approvals are recorded below; implementation acceptance remains pending. Historical implementation evidence is linked from the [delivery record](SPEC-0011-delivery.md); this spec-only PR makes no current implementation or release acceptance claim.

## Acceptance criteria

- [ ] AC-1 Editors use the minimal book-scope description, existing dirty/save controls and contextual edit/default line without permanent source/destination labels.
- [ ] AC-2 Book/global saves survive reload and process restart while bundled resources remain unchanged/read-only.
- [ ] AC-3 Materialized active book edits win across models; without one, exact-model/global/bundled fallback and scoped Use default agree in every reader, using effective task inheritance.
- [ ] AC-4 Editor text equals executed text for effective task/default/shared-reviewer models; model switches retain book edits and Versions shows saved-model labels without popups or fallback badges.
- [ ] AC-5 Save/reset/restore require the loaded revision and reject conflicts without changing selection or losing the draft.
- [ ] AC-6 Two concurrent mutations/recovery attempts have one winner; no live/paused owner is stolen or successor lock deleted; A→B→A selections cannot evade revision checks.
- [ ] AC-7 Ordinary identical-state/content Save is a no-op; explicit creation materializes a missing variant even with inherited-identical bytes. Partial copy failures retain completed variants and reconcile retries without overwrite or duplicate versions.
- [ ] AC-8 Write/pointer failures never activate an orphan or report success. A stranded prompt lock does not prevent startup, valid committed reads, stage runs or regular/bounded CLI runs using coherent committed inputs; Settings → Prompts provides safe global recovery and unprovable ownership remains scoped.
- [ ] AC-9 Reset and selecting historical versions retain all previous bytes, saved-model labels, known/unknown shipped-base provenance and recoverable selections.
- [ ] AC-10 Invalid names, model collisions, labels, pointer content, traversal and symlinks below an otherwise valid root cannot write outside the owning root.
- [ ] AC-11 A Save response cannot clear newer typing; conflicts/errors preserve dirty state and navigation guards. Create prompt files reports partial results honestly and retries only missing targets after rereading their revisions.
- [ ] AC-12 API, stage, targeted edit, agent, image and regular/bounded CLI use the same captured effective inputs with source/selection/shipped-or-unknown provenance; destructive consent binds selection revision including Save/Restore A→B→A independently of cache identity.
- [ ] AC-13 User effective template/include changes affect actual consumers and caches without generation on Save or mislabeling in-flight work. P04 reactivated edits are assessed explicitly; later shipped-only accepted-current policy is separately amended after D.
- [ ] AC-14 Idempotent migration retains all source history, deterministic legacy winners and ambiguous copies, handles collisions/newer targets, and is tested from a real installed-release upgrade with the accepted initial macOS limitation explicit; ordinary reads never migrate.
- [ ] AC-15 Desktop/Docker work with read-only bundles and persistent volumes. Guillermo runs Windows steps 1–5 and 6a on the actual D candidate (Windows Sandbox or a VM is acceptable for this merge gate), recording artifacts/head and prompt results for steps 1–6a in #1368 BEFORE D merges into develop. Installer rescue shipping earlier requires its own upgrade evidence before that release. Before release, require one real Windows PC run including the in-app update button, plus Settings criteria S-1–5 and step 6b on the combined D+S candidate. Step 6a covers per-user default/custom folders; the D merge evidence also includes an all-users global Save check, preceded by a released-build global Save baseline check that runs before R’s release or D’s merge, whichever comes first.
- [ ] AC-16 Changing override roots leaves bundled render-template lookup intact.
- [ ] AC-17 Archive/import and merged-back parts retain book edits/history and actual sent-prompt provenance; sender-current evidence allows a receiving-host baseline, sender-stale remains stale, unknown/conflicting evidence is conservative, and later user edits still invalidate consumers.
- [ ] AC-18 All new editor/errors are translated in all supported locales from `apps/studio/src/i18n/locales.ts` (currently `en`, `pt-BR`, `es`, `fr`, `sq`, `uk`); no new dependencies are added.

- [ ] AC-19 Prompt I/O is bounded by captured relevant inputs, not page/language/history count; startup/Library do zero per-book work. For initial preview with a user-written dynamic include, the current accepted bound may grow with edited-family count while remaining independent of page/language/history count; retain the initial-preview consent guarantee. Measure 1/20 edited families and report selected-source inventory/probe operations separately. The follow-up target is work bounded by dependencies the run’s prompts name, once pages retain a usable dynamic-dependency inventory; see the accepted measurement below. Deterministic counts and cached real-book five-run medians on macOS/Windows are supplied for Alexey’s judgment.

## Test plan

Implementation PRs add `AC-n:` test-title tags and maintain an evidence ledger with the test path, exact tested head, CI result, platform scope and remaining limitations. Grouped criteria below do not imply current completion.

| Layer | Criteria | Required fixtures |
|---|---|---|
| Resolver | AC-3, AC-4, AC-9, AC-10, AC-16 | Book/global/bundled generic + current model variants, task override ≠ default_model, inherited Translation-only Easy Read model, shared reviewer/edit models, book/global Use default, legacy flat/version directories, corrupt/missing pointers, static partials/layouts and bundled sibling templates. |
| Filesystem/API | AC-2, AC-5, AC-6, AC-7, AC-8, AC-9, AC-10, AC-14 | Read-only defaults, independent writers, ABA, stale-identical retry, explicit inherited-identical variant creation, partial-copy failure/retry, failed publication, dead/live/paused owners, competing reclaimers, interrupted recovery, source-retaining migration/collisions/newer selections/imported books. |
| Security regression M6 | AC-10 | `.versions/<name>` symlink below a valid book root: HTTP 400, no outside write; removing the child-link guard makes the test fail. |
| Studio | AC-1, AC-4, AC-5, AC-7, AC-8, AC-11, AC-18 | Continued/reverted typing, cross-book/model late replies, conflict/error drafts, ambiguous responses, real navigation, Reset/Restore, global recovery in Settings without a book, one-sentence partial-copy result/Retry, usable recovery and all supported locales. |
| Caller parity / M11 | AC-3, AC-8, AC-12, AC-13 | Transport captures from actual entry points, including bounded-Sectioning CLI; removing that DAG engine's global root makes M11 fail. Include setup, image prompts, latest easy-read and consent/fingerprint readers. With a stranded global/book prompt lock, stage and regular/bounded CLI runs consume valid coherent committed inputs without migration/gate waits; corrupt or unstable required inputs fail only the affected operation before provider calls. |
| Freshness/cache | AC-12, AC-13, AC-19 | No generation on Save; unchanged/unrelated input reuse; static dependency changes; captured multi-call inputs; preservation of manual/unknown content and assets; scoped unsupported dependency behavior. |
| Packaging/portability | AC-2, AC-8, AC-15, AC-16, AC-17 | Docker app/default/custom volumes and recreation; packaged desktop user data, quit/crash/relaunch including Windows; sender-current/stale/unknown import and merged-back ZIP/SQLite provenance across differing host globals; no exported locks/temp files; coherent concurrent export. |

Named regressions are mandatory, not replaced by resolver unit tests:

- Edited Sol → Luna → Use default; base edit → Sol for Rendering, Visual Review and Outline; restoring a version retains its saved-model label. Reverse the old test that put global Sol ahead of a book-base edit.
- New-book/default-model Rendering and Visual Review: displayed text → edit/Save → actual transport text → Use default → actual transport text. Cover an empty Rendering model field and hidden Visual Review picker. Without a global override reset sends shipped model text; add applicable-global cases separately.
- `html_edit_verify` uses editing model **and effort**, with default-install and divergent task/default fixtures. This closes only #1304 item 2. Translation-only Easy Read and `STEP_TASK_MODEL_TARGETS.extraPrompts` remain covered.
- New Save/Restore APIs change selection A → B → A between consent and execution; reject stale destructive consent while allowing content cache reuse and ordinary admitted runs to finish safely.
- Counts: 1/20 pages, 1/3 languages, 0/300 history; status ≤ develop, no status locks/migration/history; startup/Library zero per-book prompt operations. Cache-hit real-book stage/status five-run medians on macOS and Windows include environment, base/head and relevant operations. Publish proof in the implementation PR for Alexey’s judgment.
- Legacy generic book file equal to shipped generic text plus a shipped Sol variant: retain unknown provenance, choose book text after activation and classify actual changes under P04. Check whether old releases created such files automatically before C activation; record any resulting compatibility impact for technical review.
- Dynamic include in a saved book prompt with 1 versus 20 edited families and 0/300 history: count file operations and report any selected-source inventory/probing cost separately. Compare with the accepted edited-family bound below; retain initial-preview consent and record the narrower dependency-inventory follow-up.
- Equivalent legacy materialization preserves consent only with the same family choice and bytes; include unresolved per-consumer/model snapshots, changed model/config snapshots and uncovered consumers/models. Save/Restore/Use default still invalidates it, including A→B→A.
- Pre-D stable opens the same book folder after D materializes a family and saves a prompt: D must prevent that unsafe write through enforced compatibility, or detect/preserve the legacy change and expose a scoped conflict, never silently ignore it. Include stable and D beta on one machine and one shared books folder.
- Mid-run unrelated Captions Save and Global prompts Save do not invalidate a captured safe Storyboard run; repeat with 300 versions. #1312 owns removing broad directory receipts before its merge; #1313 uses that same resolved snapshot. These are separate implementation owners.

The [51-item coverage map](SPEC-0011-acceptance-map.md) retains every product/review obligation and its owning slice. The [transition contract](SPEC-0011-transition.md) adds concrete installer/Settings boundaries and tests.

### B1 implementation evidence

The dormant B1 unit for [#1366](https://github.com/unicef/adt-studio/issues/1366)
adds immutable storage schemas/publication and gate-free committed reads. Its
[evidence and residuals](../verification/spec-0011-b1-prompt-storage-primitives-2026-12-21.md)
record the current base, source pins, local checks and remaining B2/C/D obligations.
No AC is complete: cross-process fencing/recovery, consent-equivalence proof,
legacy migration and production activation remain outstanding. The governing
specification merged in #887 at `9a39d989`; its final technical review approved
`f6ac8f60`. This evidence note does not alter those decisions or certify runtime delivery.

### B2 book prompt writer evidence

A dormant book-only adapter serializes the B1 primitives for `<book>/prompts`
through the existing book writer admission, unchanged. Its
[evidence and residuals](../verification/spec-0011-b2-book-prompt-writer-2026-12-26.md)
record the contract, local checks and what remains. It is not the whole of B2: the
global root, migration, readers and activation are outstanding, and no AC is complete.

### B2 process-ownership seam evidence

A behaviour-preserving B2 unit for [#1366](https://github.com/unicef/adt-studio/issues/1366)
moves the existing `book-writer.ts` proof predicates into a module private to
`@adt/storage`, so a later global slice reuses them instead of a weaker copy. Its
[evidence and residuals](../verification/spec-0011-b2-process-ownership-seam-2026-12-26.md)
record the checks, the Linux cases not run locally and the remaining obligations.
The predicates are evidence, never authority: "neither proven dead nor known live"
does not by itself permit a copy. Callers still enforce local leases/admissions and
inspect every reservation owner, as the ownership table above requires. No AC is
complete and no global gate, lock artifact or recovery flow exists yet.

### B2 book admission protocol evidence

A second behaviour-preserving B2 unit for [#1366](https://github.com/unicef/adt-studio/issues/1366)
moves the existing reservation chain and owner publication out of `book-writer.ts`
into a module private to `@adt/storage`, bodies unchanged. Its
[evidence and residuals](../verification/spec-0011-b2-admission-protocol-2026-12-26.md)
record the checks and what was not run. The recovery decision is passed in as a
callback and stays in `book-writer.ts` with every registry, lease and database rule;
`BookBusyError` remains one constructor. It is fixed to the book lock: no factory,
configuration or lock-name parameter exists, so this is not a generic lock framework.
No AC is complete and no global gate, lock artifact or recovery flow exists yet.

### B2 closed two-domain admission protocol evidence

A third B2 unit for [#1366](https://github.com/unicef/adt-studio/issues/1366) closes
those mechanics over exactly two fixed domains, the book and global prompts, through a
private factory called twice with literals; `book-writer.ts` is unchanged. No caller
can add a domain or supply its name, format, schema or error; the existing
`recoverable` and `markIssued` callbacks remain per-call parameters. Its
[evidence and residuals](../verification/spec-0011-b2-closed-admission-protocol-2026-12-26.md)
record the checks and limits. The global owner record carries a required format
literal, so neither domain's strict schema accepts the other's owner or reservation,
and the artifacts use separate names. This supplies mechanics only: no global gate,
recovery authority, lease lifetime, root, cleanup, adapter or production caller
exists, and no AC is complete.

### B2 global prompt writer gate evidence

A fourth B2 unit for [#1366](https://github.com/unicef/adt-studio/issues/1366) adds
the dormant, private gate over the global instance: `withGlobalPromptWriter`, its
ownership check and a read-only scope witness. The lock partition is the physical
directory (canonical path, device and inode), never a logical root id; a missing root
is refused and never created. Before owner publication, reservation release and residue
removal, the gate confirms that the path still names the admitted directory. These
path-based checks do not exclude replacement between a check and its following call.
Recovery uses the existing process-ownership predicate
and this process's own unwound tokens for that same directory, as the book does. A
failed release is reported in place of the operation's outcome, which it carries;
nothing is rolled back. Recognition of inert protocol artifacts moved from
`book-writer.ts` into the closed two-domain protocol without changing book behaviour.
Its [evidence and residuals](../verification/spec-0011-b2-global-writer-gate-2026-12-27.md)
record the checks and limits. No mutation adapter, root location or provisioning, copy
recovery, reader or production caller exists, and no AC is complete.

### B2 global prompt mutation adapter evidence

A fifth B2 unit for [#1366](https://github.com/unicef/adt-studio/issues/1366) adds the
dormant, private global counterpart of the book adapter. It serializes the B1 primitives for
one global candidate through the global gate, unchanged, and adds two gate-free reads. The
physical root (canonical path, device and inode) decides admission; the logical `rootId`
enters revisions only and grants no lock. A missing root is refused before admission and never
created. `prepare` is trusted, synchronous plain data. After it returns, the root's identity and
then the gate's witness are re-checked before the single primitive call. These checks act by
path, and no atomicity against concurrent replacement is claimed. A release failure after the
primitive was invoked is an unknown outcome, never a busy refusal. Its
[evidence and residuals](../verification/spec-0011-b2-global-mutation-adapter-2026-12-27.md)
record the checks, mutants and limits. No production caller, root location or provisioning,
migration, resolver, copy recovery or Settings flow exists, and no AC is complete.

### B2 global known-live owner inspection evidence

A sixth B2 unit for [#1366](https://github.com/unicef/adt-studio/issues/1366) adds the dormant,
private global counterpart of the book's known-live owner inspection to the global gate. It refuses
while this process holds or is admitting the physical root (canonical path, device and inode) in any
async context, and when any parseable current or previous owner in the gate's fixed artifacts is
known-live or unverifiable-live under the shared predicate. Links, hard links, non-regular entries
and records the strict schema rejects are unknown: not followed, retained, no authority. A record it
cannot read, or a root that moves or changes during the inspection, is refused rather than read as a
negative result. It writes, removes, cleans and admits nothing. Returning normally is negative
evidence at that instant only: not copy authorization, source coherence or writer authority. Its
[evidence and residuals](../verification/spec-0011-b2-global-copy-inspection-2026-12-27.md) record
the checks, mutants and limits. No copy, activation, root selection or provisioning, resolver,
Settings flow or production caller exists, and no AC is complete.

Historical green CI and the API-target Docker build do not certify these current integrated/platform behaviors. Run focused tests and the current repository checks on each completed slice, and obtain non-author re-review of the fixed findings. Release verification remains separate.

### Accepted dynamic-include measurement and follow-up

[Alexey accepted edited-family growth for the initial preview](https://github.com/unicef/adt-studio/pull/1312#issuecomment-7960633345) until pages record their dynamic dependencies. Preserve the existing initial-preview confirmation boundary; the cheaper prototype that weakens it is not authorized by this cost acceptance.

The [reported actual-operation fixture](https://github.com/unicef/adt-studio/pull/1312#issuecomment-7944467466) measured the book prompt namespace:

| Edited families | Reads | Stats | Realpaths | Namespace listings |
|---|---:|---:|---:|---:|
| 1 | 14 | 98 | 142 | 4 |
| 20 | 90 | 364 | 674 | 4 |

Counts and observed traces were unchanged at 1/20 pages and 0/300 unused versions; no family history directory was listed. Two synchronous protection captures account for the family growth, not async context capture. This is the current measured fixture, not a universal I/O budget: it covers instrumented synchronous calls with valid `.current`, not all I/O, no-pointer legacy fallback, language scaling, timings or provider-derived late-target existence. Retain the other AC-19 checks. The delivery owner assigns C’s owner to track the follow-up dependency inventory alongside #1312 and narrower named-dependency bound; no inventory is claimed implemented, its implementation is not a prerequisite to the accepted current bound, and cost acceptance closes no runtime AC by itself.

## Rollout and completion

The [delivery record](SPEC-0011-delivery.md) owns the exact source preservation, issue/PR mapping and review checklist. Review budget: about 1,000 changed lines per PR; measure the actual diff and split coherent behavior or obtain a reasoned exception rather than separating essential tests.

1. **A — merged #887:** SPEC-0011/ADR 027 approvals and merge are recorded; implementation acceptance remains separate.
2. **B — primitives/recovery ([#1366](https://github.com/unicef/adt-studio/issues/1366)):** schemas, immutable publication and safe ownership/recovery, tested but not yet enabled in production.
3. **C — reader/root parity ([#1367](https://github.com/unicef/adt-studio/issues/1367)):** all consumers and existing fingerprint/consent readers understand the new format; preserve legacy reads and bundled template lookup. Do not activate new-format writes before every matching reader is ready.
4. **D — migration/mutations ([#1368](https://github.com/unicef/adt-studio/issues/1368)):** activate writable roots and controlled migration; enforce loaded revisions with all client revision plumbing, essential draft/error behavior and translated recovery UX in the same slice. Never release strict 428 enforcement without compatible clients.
5. **E — editor completion:** minimal contextual edit/default controls, history and navigation acceptance, all supported locales. D + E close #629 only after its user-facing acceptance, refined by the later minimal-UI decisions, passes.
6. **F — freshness/portability completion ([#1369](https://github.com/unicef/adt-studio/issues/1369)):** finish AC-13 and AC-17 using current shared APIs. A temporary warning-only remainder needs a named issue/owner and cannot silently certify output freshness. Keep implementation delivery in progress until all ACs are evidenced; specification approval is separate.

R0/R are a separate installer track: freeze the shared rescue schema/fixtures (R0), implement pre-uninstall rescue (R), then include R in D's actual upgrade candidate. R may ship before D with its own evidence. S is separate durable Models/Speech storage with S-1–5 acceptance. These are named in the delivery table; issue drafts remain unpublished. A release containing D is held until S is merged and combined step 6b passes; @ksokolovic owns that release hold with @rechkunov coordinating evidence. This does not prevent local implementation or technical review.

Each implementation PR updates the spec/INDEX and its AC evidence. #887 merging means the specification landed, not that the feature shipped. #644 is closed unmerged with attribution and preserved source recorded; leave #629 open until D/E acceptance. No application merges are authorized by specification approval alone.

D must enforce the [mixed-version compatibility requirement](SPEC-0011-transition.md#mixed-version-book-compatibility) before activating materialization; a released old binary cannot be assumed to understand new selections. Rollback retains migrated roots, immutable versions/selections and legacy sources. A binary unable to read new selections needs an explicit compatibility path; preserve readable committed content and disable unsafe edits rather than deleting data or restoring destructive Reset. Root configuration remains an operational setting, not another user-selectable persistence mode.

## Decision record and approval scope

[Alexey’s technical approval](https://github.com/unicef/adt-studio/pull/887#pullrequestreview-6445677276) and [Elias’s product approval](https://github.com/unicef/adt-studio/pull/887#pullrequestreview-6449051737) approve `6b78db760` on 21 December. This recording revision incorporates their two technical clarifications and three platform decisions. It also records the subsequent mixed-version requirement/fixture, released-build all-users baseline, and Linux/global-template dispositions requested by Guillermo and Alexey; these additions received [technical reapproval](https://github.com/unicef/adt-studio/pull/887#pullrequestreview-6465484149) at `f6ac8f60b` on 22 December, subsequently merged as `9a39d989e`. That review also accepts the Docker Settings path and clarifies unresolved consent and baseline timing. The 6a artifact supplier remains unassigned; Alexey declined that role. The concrete installer layout remains provisional. This follow-up also records [Alexey’s AC-19 cost acceptance](https://github.com/unicef/adt-studio/pull/1312#issuecomment-7960633345); its exact wording still requires review in the follow-up PR. The recorded approved head identifies the prior approved revision, not approval of these later documentation edits. Specification approval does not establish runtime delivery, installer acceptance or approval of future implementation commits. The [earlier conditional review](https://github.com/unicef/adt-studio/pull/887#pullrequestreview-6313530054) remains historical evidence.

| Decision | Agreed direction and added contract | Final state |
|---|---|---|
| D1: scopes, precedence and model feedback | Two persisted scopes and active book-family edit precedence; selected model is the effective task model with configured task inheritance before default fallback, including shared reviewer prompts; task/default divergence fixtures in AC-3/4. | Approved specification; implementation/evidence pending |
| D2: mutation/client compatibility | Required target revisions for every write, including Create prompt files; explicit variant creation is not an inherited-identical no-op; independently atomic copy loop retains and reports partial results. | Approved specification; implementation/evidence pending |
| D3: shared-root recovery and migration | Proof-based dead-owner recovery; global recovery in Settings → Prompts; stage/CLI runs proceed from coherent valid committed inputs despite a stranded prompt lock, without weakening book admission/publication. | Approved specification; implementation/evidence pending |
| D4: bounded delivery and platform acceptance | B/C remain minimal preparation for D, where the live Save failure is fixed; Windows executor is Guillermo Bergengruen (@gbergengruen); @rechkunov coordinates technical review; @ksokolovic coordinates the artifact supplier; no unverified platform is called accepted. | Approved specification; implementation/evidence pending |

Owner @ksokolovic supplies revisions; @rechkunov coordinates final review and any additional product/platform reviewer. Delivery ownership does not constitute non-author approval.

The 13–18 December product decisions supersede the original model-first book behavior and label-heavy UI. Sources: [book edits](https://github.com/unicef/adt-studio/pull/887#issuecomment-7678051143), [imports](https://github.com/unicef/adt-studio/pull/887#issuecomment-7678102955), [UI](https://github.com/unicef/adt-studio/pull/887#issuecomment-7678961680), [performance](https://github.com/unicef/adt-studio/pull/887#issuecomment-7679052663), [Windows merge gate](https://github.com/unicef/adt-studio/pull/887#issuecomment-7679477263), [small points](https://github.com/unicef/adt-studio/pull/887#issuecomment-7679617372), and the later [shipped-update request](https://github.com/unicef/adt-studio/pull/887#issuecomment-7681438439). Subsequent [Q1](https://github.com/unicef/adt-studio/pull/887#issuecomment-7817140451), [Q2](https://github.com/unicef/adt-studio/pull/887#issuecomment-7817281984), [Q3](https://github.com/unicef/adt-studio/pull/887#issuecomment-7824460604) and [Q4](https://github.com/unicef/adt-studio/pull/887#issuecomment-7856171732) are answered; none remains a product-question blocker. Specification approval is recorded; runtime acceptance remains separate.
