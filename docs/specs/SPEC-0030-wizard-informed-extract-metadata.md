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
the API stage runner and the CLI DAG runner.  It accepts extracted page descriptors and
an optional validated setup recommendation, and returns a bounded, ordered input plan:

1. retain visual evidence for the cover and a small number of early title/credit pages;
2. prefer wizard-labelled front matter and skip labelled blanks when wizard evidence is
   available;
3. without wizard evidence, use deterministic page-text signals to prefer early,
   nonblank likely-front-matter pages;
4. attach text for the selected evidence pages and images only for the bounded visual
   subset.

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

The implementation adds explicit field-level metadata provenance/overrides.  An
ordinary Metadata rerun may create a new version from fresh evidence, but must retain
fields explicitly edited by a user.  An explicit user-requested re-detection may offer
replacement under the existing Extract-only admission/confirmation rules; it still
creates, rather than overwrites, a version.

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

## Impact map

- `packages/types`: metadata provenance/override schema and validated setup-note shape;
  this is an entity-schema and cross-package contract change.
- `packages/pipeline`: shared evidence planner, metadata prompt/context and cache-input
  construction; `pipeline-dag.ts` consumes the planner.
- `apps/api`: setup-note reader, stage runner consumption, metadata edit/re-detect API
  semantics and package invalidation where the effective language changes.
- `apps/studio`: wizard no longer persists automatic source variety as an override;
  Extract header distinguishes source language from working-language override, with
  all strings translated.
- `packages/storage`: versioned metadata/provenance persistence and setup-note access;
  book-level storage remains the sole location of the evidence.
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
- [ ] AC-3: A valid wizard recommendation prioritizes its cover/front-matter labels,
  skips labelled blanks and supplies its locale as inspectable advisory evidence.
- [ ] AC-4: Without a wizard recommendation, Extract produces a bounded deterministic
  evidence plan and does not require the original wizard workflow.
- [ ] AC-5: The cache input changes when the planner version, selected page identities
  or validated wizard recommendation changes, and is stable when they do not.
- [ ] AC-6: A new auto-wizard book stores its detected source locale in Metadata, not
  as an automatic `editing_language` override.
- [ ] AC-7: Studio distinguishes source language from working-language override; source
  metadata edits and override edits affect the corresponding persisted record.
- [ ] AC-8: An ordinary Metadata rerun retains every explicitly user-edited metadata
  field and creates a new entity version for generated changes.
- [ ] AC-9: Existing books retain their present effective-language behavior until an
  explicit edit or opt-in re-detection; deployment performs no bulk rewrite.
- [ ] AC-10: Package/export output uses the current versioned metadata for author,
  canonical language and cover, and a source-language change invalidates only outputs
  that actually depend on it.
- [ ] AC-11: All new Studio copy is present and translated in `en`, `pt-BR`, `es`, `fr`,
  `sq` and `uk`.

## Test plan

| AC | Level | Test file | Test title |
|----|-------|-----------|------------|
| AC-1, AC-4 | unit/integration | `packages/pipeline/src/__tests__/metadata-evidence.test.ts` | `AC-1: API and DAG share the deterministic metadata evidence plan` |
| AC-2 | integration | `apps/api/src/services/stage-runner.test.ts` | `AC-2: reads credits and author beyond the old three-page prefix` |
| AC-3 | unit/integration | `packages/pipeline/src/__tests__/metadata-evidence.test.ts` | `AC-3: prioritizes labelled wizard front matter and skips blanks` |
| AC-5 | unit | `packages/llm/src/**/cache*.test.ts` or metadata evidence tests | `AC-5: metadata cache key binds evidence plan and setup recommendation` |
| AC-6 | API/Studio | `apps/api/src/routes/setup-recommendation.test.ts`, wizard creation tests | `AC-6: auto wizard leaves source locale to Metadata` |
| AC-7 | API/Studio | `apps/api/src/routes/books.test.ts`, Extract header tests | `AC-7: source and working language edits have separate effects` |
| AC-8, AC-9 | API/storage | `apps/api/src/routes/books.test.ts`, rerun integration tests | `AC-8: rerun retains user metadata overrides and history` |
| AC-10 | integration | package/export tests | `AC-10: package reads current versioned metadata` |
| AC-11 | lint/i18n | `apps/studio` catalogs and lint | `AC-11: Extract language controls are fully localized` |

Before implementation, measure metadata call image count, input tokens, cache-hit rate
and elapsed time on the reference books.  The implementation PR records before/after
figures and proves ordinary Extract status/read paths remain constant-time.

## Rollout

1. Land the approved spec.
2. Land the types/storage provenance contract and pure evidence planner with fixtures.
3. Switch both Extract runners to it and add wizard setup-note consumption.
4. Land the wizard and Extract-language UI/API semantics with locale catalogs.
5. Offer an explicit Extract metadata re-detection action for existing books only after
   its versioning/confirmation behavior is tested; do not migrate records at startup.

Each implementation PR is independently revertible.  Reverting returns new runs to the
previous selection behavior while retaining newly created metadata history; it must not
delete the setup notes or historical metadata versions.

## Open questions

None blocking for review.  Reviewers should ratify the four decisions above, especially
the meaning of legacy `editing_language` and the field-level override representation.
