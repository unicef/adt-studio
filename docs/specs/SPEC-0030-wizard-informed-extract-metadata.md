---
id: SPEC-0030
title: Wizard-informed Extract metadata
status: in-review
owner: "@gbergengruen"
approvers: []
issues: ["#1323", "#1324"]
prs: []
adr: ""
created: 2026-12-10
updated: 2026-12-10
---

## Problem

Extract's Metadata step only sends the first three stored pages to its model.  The
same `DEFAULT_METADATA_PAGES = 3` selection is duplicated in the API runner and the
CLI DAG runner.  This misses ordinary front matter: in the evidence book from
[#1323](https://github.com/unicef/adt-studio/issues/1323), its cover, blank page and
title page are pages 1--3; credits are on page 4 and the author is on page 6.  Metadata
therefore stored no author, no publisher and `es`, while Book Summary, reading every
page's text during the same Extract run, named Ana Solari, Ceibal and Uruguay.
In that run the three-image Metadata request used 3,359 input tokens; the Summary's
all-17-page text request used 3,173. The failure is therefore evidence selection, not
evidence that a fixed three-image prefix is economical.

The Add Book auto wizard already reads the PDF language tag, PDF text and sampled page
images.  It persists its result, including a regional language and page labels such as
`cover`, `front-matter` and `blank`, in the book's `setup-recommendation.json`.  Extract
does not read that record.  Instead the wizard saves an automatically detected regional
source language in `editing_language`; normal language resolution then prefers that
config value over `metadata.language_code`.  As a result, an Extract-header metadata
edit can create a new metadata version but leave the effective downstream language
unchanged (#1324).

Metadata feeds the Extract header, package bibliographic output and cover selection.
Changing its evidence changes the LLM input and cache key.  Metadata is also editable,
so reruns must not silently replace a person's correction.

Wizard labels name original PDF pages, while Extract can begin at a later PDF page or
store a spread as one page. A stored spread beginning at PDF page 2 contains evidence
for PDF pages 2 and 3; treating its stored `pageNumber` alone as the complete mapping
would discard a page-3 front-matter label. Conversely, setup evidence for a page
outside Extract's configured window cannot influence its Metadata call. The current
setup-note envelope also lacks a source fingerprint, so a later source replacement
cannot safely be assumed to match it.

## Goals

- Extract title, author, publisher, cover and source language from relevant front
  matter rather than an arbitrary three-page prefix.
- Reuse applicable, inspectable Add Book evidence without making the wizard mandatory.
- Give metadata one clear source-language meaning, preserving regional variety when
  evidence supports it.
- Preserve explicit user metadata choices and entity history across ordinary reruns.
- Keep API and CLI Extract execution behavior and cache inputs identical.
- Keep existing books and their effective-language behavior stable until an explicit
  user action or re-detection.

## Non-goals

- Redesigning the wizard's recommendations, its page-sampling strategy or its setup
  questions.
- Reading every page image for Metadata, or adding an unbounded full-book image call.
- Changing translation's base-language comparison policy.
- Automatically rewriting existing books' metadata or `editing_language` values.
- Filling bibliographic fields directly from the wizard: it supplies evidence, not
  title/author/publisher assertions.

## Proposed design

### Chosen approach

Introduce a pure, shared metadata-evidence planner in `@adt/pipeline`, used by both
the API stage runner and the CLI DAG runner. It accepts extracted page descriptors,
each with explicit original-PDF `sourcePageNumbers`, and an optional validated setup
recommendation. It returns a bounded, ordered input plan:

1. retain visual evidence for the cover and a small number of early title/credit pages;
2. prefer wizard-labelled front matter and skip labelled blanks when wizard evidence is
   available;
3. without wizard evidence, use deterministic page-text signals to prefer early,
   nonblank likely-front-matter pages;
4. attach text for the selected evidence pages and images only for the bounded visual
   subset.

`sourcePageNumbers` is `[pageNumber]` for a single page and the two original PDF page
numbers for a stored spread. It is written by Extract and recorded in the extraction
manifest; it is not inferred by parsing an ID. A wizard label applies only when its PDF
page intersects that array. Labels outside the extracted window are ignored. Legacy
extraction records without this mapping use the non-wizard fallback until a confirmed
re-extraction writes the mapping.

The setup-note envelope becomes a versioned schema containing the recommendation, the
SHA-256 fingerprint of the PDF attached at book creation, and its original PDF page
count. Before use, the reader validates the schema and requires its fingerprint to
equal the active extraction manifest's source hash. It also requires the stored page
mapping to be within the recommendation's page count. Invalid, stale or mismatched
notes are ignored, with the rejection reason recorded in the Metadata evidence/log;
they never block Extract or become model input.

The metadata call receives the selected pages plus advisory wizard evidence (detected
locale, labelled cover and labelled front-matter pages).  Its rendered prompt/log and
LLM cache input therefore show exactly what influenced the result.  The planner's
version, selected page identities and validated recommendation fingerprint are part of
the metadata call input, so changed evidence cannot reuse a stale result.

The metadata result remains the source-language record.  For newly created wizard
books, an automatically detected regional source language is not written into
`editing_language`; it is supplied as evidence to Metadata.  `editing_language` means
an explicit working-language override only.  Studio presents source language and a
working-language override separately.  Editing source language changes metadata;
editing the override changes config.  Existing configurations retain their current
effective-language behavior until the user explicitly changes either setting.

The implementation adds a versioned `metadata-overrides` companion entity, written in
the same transaction as the resolved Metadata version. Its optional keys are `title`,
`authors`, `publisher` and `language_code`: an absent key means "use detected value",
while `null` (or `[]` for authors) is an explicit user clear. The saved Metadata view is
the detected candidate with present override values applied. A user edit appends both
entity versions; a "use detected value" action removes only that override in a new
override version and appends a new resolved Metadata version. No historical tuple is
changed.

The lifecycle is deliberately conservative:

1. a new book stores a generated Metadata candidate and an empty override entity;
2. an ordinary Metadata rerun generates a new candidate, reapplies current overrides
   and appends a new resolved Metadata version;
3. a legacy book whose current Metadata has no companion override entity is treated as
   protected and is not automatically re-detected;
4. an explicit "Re-detect metadata" action is available only through the existing
   Extract-only confirmation/admission path; it appends a fresh generated candidate and
   starts with no inherited legacy fields unless the user preserves them in that action.

This reconciles new behavior with SPEC-0002 manual-edit preservation and SPEC-0003's
Extract-only re-run rule: ordinary runs retain edits; confirmed Extract replacement
never mutates history in place; and deployment does not reinterpret legacy metadata or
`editing_language`.

### Alternatives considered

| Option | Cost | Decision |
|---|---:|---|
| Increase the prefix from 3 to 8 images | Small implementation, higher image cost, still misses later credits and ignores wizard evidence | Rejected |
| Send text for every page and images for the first 3 | Moderate implementation, improves #1323 but cannot prioritize known front matter or resolve the wizard/Extract contract | Rejected |
| Shared bounded evidence planner with wizard evidence | Larger cross-package change, but deterministic, inspectable, cache-safe and available without the wizard | Chosen |
| Copy wizard language directly into Metadata on creation | Small creation-path change, but creates a second metadata writer and does not solve author/publisher discovery | Rejected |

### Decisions for approval

1. `metadata.language_code` is the canonical source-language field; `editing_language`
   is only an explicit working-language override for new books.
2. A user metadata edit wins over wizard or model output on ordinary reruns.
3. Wizard recommendations are advisory evidence, not direct bibliographic output.
4. Existing books are unchanged by deployment; re-detection is opt-in and visibly
   creates a new metadata version.
5. Wizard labels bind to explicit original-PDF page membership, never an inferred
   stored-page index, and are usable only for a source-bound validated setup note.
6. Per-field overrides use presence semantics so an explicit null/empty value differs
   from "return to detected value".

## Impact map

- `packages/types`: metadata overrides, extracted original-PDF page membership,
  manifest/setup-note schema and evidence-log shape; this is an entity-schema and
  cross-package contract change.
- `packages/pipeline`: shared evidence planner, metadata prompt/context and cache-input
  construction; `pipeline-dag.ts` consumes the planner.
- `apps/api`: setup-note reader, stage runner consumption, metadata edit/re-detect API
  semantics and package invalidation where the effective language changes.
- `apps/studio`: wizard no longer persists automatic source variety as an override;
  Extract header distinguishes source language from working-language override, with
  all strings translated.
- `packages/storage`: versioned override persistence, explicit page membership and
  setup-note access; book-level storage remains the sole location of the evidence.
- `packages/output` and API packaging: verify use of canonical metadata language,
  authors and cover.
- Invariants: entity-level versioning/manual-edit preservation, LLM cache correctness,
  maximum transparency and the Studio/API layer rule.
- Existing work: this builds on the Add Book recommender (#1263 / #333) and must respect
  SPEC-0002 manual-edit preservation and SPEC-0003 Extract-only re-run admission.

## Acceptance criteria

- [ ] AC-1: API and CLI Extract use the same shared planner; neither retains a private
  first-three-pages metadata selection.
- [ ] AC-2: For a fixture with cover, blank, title, credits and author pages, Metadata
  sees the credits/author evidence and can store author, publisher and a regional locale.
- [ ] AC-3: A source-bound valid wizard recommendation prioritizes its
  cover/front-matter labels, skips labelled blanks and supplies its locale as
  inspectable advisory evidence.
- [ ] AC-4: A wizard label applies to every stored page containing its original PDF
  page, including a spread, while labels outside the Extract window do not apply.
- [ ] AC-5: A malformed, stale or source-mismatched setup note is ignored, recorded as
  rejected evidence and never reaches the model.
- [ ] AC-6: Without a wizard recommendation, Extract produces a bounded deterministic
  evidence plan and does not require the original wizard workflow.
- [ ] AC-7: The cache input changes when the planner version, selected page identities
  or validated wizard recommendation changes, and is stable when they do not.
- [ ] AC-8: A new auto-wizard book stores its detected source locale in Metadata, not
  as an automatic `editing_language` override.
- [ ] AC-9: Studio distinguishes source language from working-language override; source
  metadata edits and override edits affect the corresponding persisted record.
- [ ] AC-10: An ordinary Metadata rerun retains each explicitly overridden field,
  including an intentional null/empty clear, and appends a new resolved Metadata
  version without overwriting the override entity.
- [ ] AC-11: A legacy Metadata record remains protected on ordinary runs; a confirmed
  re-detection appends a fresh version under the Extract-only admission rule.
- [ ] AC-12: Existing books retain their present effective-language behavior until an
  explicit edit or opt-in re-detection; deployment performs no bulk rewrite.
- [ ] AC-13: Package/export output uses the current versioned metadata for author,
  canonical language and cover, and a source-language change invalidates only outputs
  that actually depend on it.
- [ ] AC-14: All new Studio copy is present and translated in `en`, `pt-BR`, `es`, `fr`,
  `sq` and `uk`.

## Test plan

| AC | Level | Test file | Test title |
|----|-------|-----------|------------|
| AC-1, AC-6, AC-7 | unit/integration | `packages/pipeline/src/__tests__/metadata-evidence.test.ts` | `AC-1: API and DAG share the deterministic metadata evidence plan` |
| AC-2 | integration | `apps/api/src/services/stage-runner.test.ts` | `AC-2: reads credits and author beyond the old three-page prefix` |
| AC-3--AC-5 | unit/integration | `packages/pipeline/src/__tests__/metadata-evidence.test.ts` | `AC-4: maps wizard labels across a stored spread and ignores out-of-window labels` |
| AC-8 | API/Studio | `apps/api/src/routes/setup-recommendation.test.ts` | `AC-8: auto wizard leaves source locale to Metadata` |
| AC-9 | API/Studio | `apps/api/src/routes/books.test.ts`, `apps/studio/src/components/pipeline/stages/extract/BookHeader.test.tsx` | `AC-9: source and working language edits have separate effects` |
| AC-10--AC-12 | API/storage | `apps/api/src/routes/books.test.ts`, `apps/api/src/services/extract-replace.test.ts` | `AC-10: rerun retains an explicit cleared metadata override and history` |
| AC-13 | integration | `apps/api/src/services/export-service.test.ts` | `AC-13: package reads current versioned metadata` |
| AC-14 | lint/i18n | `apps/studio/src/locales/*.po` | `AC-14: Extract language controls are fully localized` |

Before implementation, measure metadata call image count, input tokens, cache-hit rate
and elapsed time on the reference books.  The implementation PR records before/after
figures and proves ordinary Extract status/read paths remain constant-time.

## Rollout

1. Land the approved spec.
2. Land the types/storage provenance contract and pure evidence planner with fixtures.
3. Add explicit original-PDF page membership and source-bound setup-note persistence;
   switch both Extract runners to the planner.
4. Land the wizard and Extract-language UI/API semantics with locale catalogs.
5. Offer an explicit Extract metadata re-detection action for existing books only after
   its versioning/confirmation behavior is tested; do not migrate records at startup.

Each implementation PR is independently revertible.  Reverting returns new runs to the
previous selection behavior while retaining newly created metadata history; it must not
delete the setup notes or historical metadata versions.

## Open questions

None blocking for review. Reviewers should ratify all six decisions above, especially
the legacy Metadata/re-detection lifecycle and the field-level override representation.
