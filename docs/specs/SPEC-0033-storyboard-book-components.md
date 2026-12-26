---
id: SPEC-0033
title: Book-local Web Components and style guide before Storyboard rendering
status: in-review # draft | in-review | approved | in-progress | implemented | verified | superseded
owner: "@zignaggo"
approvers: []
issues: ["#1466"]
prs: []
adr: ""
created: 2026-12-12
updated: 2026-12-26
---

> Number: SPEC-0033. Drafted as SPEC-0032 on 2026-12-12; renumbered on 2026-12-26
> because #1394 (ADT Wizard visual identity) already holds SPEC-0032.

## Branches this spec builds on

| Branch | Base | Content | Status |
|---|---|---|---|
| `feature/storyboard-book-components` | `origin/develop` @ `9bb3796e8` | Implementation of the design in this spec; the spec itself is proposed in its own PR | Draft PR, opened after this one |

## Problem (with evidence)

Storyboard currently generates each section independently. Its prompt receives the
page image, section tree, fonts, typography and the selected style guide
(`packages/pipeline/src/render-llm.ts:68–89`). The complete guide is inserted into
each request (`prompts/web_generation_html.liquid:67–72`), while the model still
reconstructs recurring layouts and decoration.

There is already a page-image-based guide generator in
`packages/pipeline/src/styleguide-generation.ts`, but it does not consume Sectioning
or produce reusable component definitions. Repeated callouts, chapter headers,
figures and exercise panels can therefore be reconstructed differently on each page.

### Measured on one real book (2026-12-25 and 2026-12-26)

One 30-page activity workbook, 59 sections, one provider and model, Storyboard only.
Each run is a single trial, and Sectioning was regenerated for runs 2 and 3, so the
section mix differs slightly between them. This is evidence for the problem and for
the gate in section 1, not the experiment that the Rollout asks for.

| Run | Sections with the design | Preparation | Input tokens | Output tokens |
|---|---|---|---|---|
| 1. No design | 0 of 59 | None | 1,634,113 | 134,408 |
| 2. Components for non-activity sections only, no gate (25 pages) | 6 of 46 | 3 calls, 47,671 input, 41 s | 1,404,998 | 131,855 |
| 3. This spec: gate, and guide and tokens for activities | 59 of 59 | 1 call, 34,567 input, 24 s | 1,819,292 | 155,994 |

- **Consistency without a design.** The 8 non-activity sections used 23 distinct
  colors, many of them near-duplicates of one another (`#FFB342`, `#FFB343`,
  `#FFB643`). 37 of the 51 activity sections used Tailwind's generic `amber-50`
  panel instead of a color from the book, with 21 distinct backgrounds.
- **Components alone did not pay.** Re-rendering the same 8 non-activity sections of
  run 1 with components cost 313,098 input tokens against 167,158, and preparation
  alone cost 71,807 input tokens and 58 s. Output per section did not fall: a table of
  contents went from 2,436 to 3,842 output tokens, because the page still wrote each
  row's leader inside the slots. Three of the 8 sections failed their first visual
  review, against none before.
- **Tokens as a closed palette cost fidelity.** Two decorative pages lost their
  backgrounds and illustration colors in run 2, because the prompt told the page to
  use the tokens instead of other colors and the tokens did not cover them.
- **Run 3.** 44 of the 46 activity sections with a colored background used a token,
  and distinct activity backgrounds fell from 21 to 11. Both decorative pages kept
  their decoration. The run cost 11% more input and 16% more output tokens than
  run 1. The book has 9 component-capable sections, so no components were prepared
  and the nesting and leader rules in sections 3 and 4 were not exercised.
- **Found, not addressed here.** Distinct text colors in activity sections rose from
  17 to 39, nearly all variants of one charcoal, because the prepared tokens had no
  text color. All 12 sampled pages were activity pages, so the cover, contents and
  foreword were not seen by the foundation request (34 of 55 patterns covered).
  In all three runs, 35 to 45 visual-review rejections were for response controls
  without a unique ID or `data-activity-item`, which is independent of this spec.

Net savings from components remain unmeasured: no book with at least 16
component-capable sections has been run.

Related work, not approval of this proposal:

- [#744](https://github.com/unicef/adt-studio/issues/744): comprehensive editable
  styles and deterministic visual-style detection; overlaps style ownership, not
  this proposal's LLM-assisted component preparation.
- SPEC-0004's reserved scope: style guide, Styles panel and token enforcement.
  Its coordination with this proposal must be resolved before approval.
- [#706](https://github.com/unicef/adt-studio/issues/706),
  [#711](https://github.com/unicef/adt-studio/pull/711) and
  [#974](https://github.com/unicef/adt-studio/pull/974): component editing.
- [Reusable-block finding](https://github.com/unicef/adt-studio/blob/exp/706-responsive-editor-controls/docs/experiments/responsive-block-model.md):
  separates content, layout and style; recommends ordinary rendered HTML and
  book-local definitions. This proposal adds preparation before generation, not
  the finding's block-editor feature set.
- [#985](https://github.com/unicef/adt-studio/issues/985): manual image-to-text
  conversion, which remains separate.

## Goals

- Analyze saved Sectioning and the source PDF's existing page renders once,
  before the first page-generation call of a component-enabled Storyboard run.
- Produce a book-local component library and style guide shared by that run.
- Generate pages by composing components with authoritative section content,
  instead of repeatedly generating their implementations.
- Measure net token/cost savings and consistent styling without losing content,
  accessibility, responsive behavior or editability.

## Non-goals

- A new stage, DAG step, mandatory wizard or replacement for Sectioning.
- Rewriting the PDF, changing extracted content, or minting replacement content IDs.
- A general visual component builder, cross-book registry or automatic restyling
  of saved pages when a definition changes.
- Generated executable JavaScript, Shadow DOM, remote component imports or a new
  framework inside exported books.
- New activity grading, learner-state or audio behavior.
- Fixed-layout rendering in the first version.
- Mandatory UI SDK adoption or claims of savings before the experiment.

## Proposed design

### 1. An initial task inside Storyboard

The sequence is:

`saved Sectioning → prepare book design → render pages → existing downstream work`.

Preparation is an internal, awaited task of the existing `web-rendering` execution,
not an entry in `StepName` or a new user-visible step. It emits existing progress
events with a translated message such as “Preparing reusable book styles”.
`PIPELINE` remains the source of stage/step truth.

The per-book `storyboard_components` boolean is enabled unless set to `false`
(owner decision, 2026-12-25; it was opt-in in the first draft). A missing key and
an explicit `true` are the same input for run and merge signatures. Studio shows
the switch on the Storyboard landing page and in Advanced Settings → General,
only where it has an effect, and locks it with an explanation while Storyboard runs.
It is labelled "Shared book design", because many books get only the guide and tokens,
and it also shows for books whose only AI sections are activities. Studio cannot read
prompt contents, so a book whose prompts lack both partials still shows the switch.

What a section gets is decided from the prompt actually resolved for the book and
model, by the partials it includes, not from its file name:

| Prompt | Render type | Gets |
|---|---|---|
| Includes `_storyboard_components` (which builds on `_storyboard_design`) | `llm` | Guide, tokens and components |
| Includes `_storyboard_design` only | `llm` | Guide and tokens |
| Includes either partial | `activity` | Guide and tokens, never components |
| Includes neither, such as the shipped overlay prompt | `llm`, `activity` | Nothing |
| Not used | `template` | Nothing |

The guide and token text exists once, in `_storyboard_design`. A renamed or custom
prompt that includes a partial takes part; an override that drops it does not, and an
unreadable prompt counts as not taking part. All shipped activity render prompts
include `_storyboard_design`; the answer prompts do not. Activity prompts do not show
the user's Style Guide, so they follow it only through the design guide.
Activity HTML that contains any `adt-c-*` tag is rejected, in generation and review.

**Preparation gate.** Preparation is decided once, on every saved section of the
book, before any provider call:

| Sections | Prepared |
|---|---|
| Fewer than 8 receive the design | Nothing; pages render as they do without a design |
| At least 8 receive it, fewer than 16 can use components | Foundation only: guide and tokens, zero components |
| At least 16 can use components | Everything |

The thresholds are `STORYBOARD_DESIGN_MIN_SECTIONS` and
`STORYBOARD_COMPONENTS_MIN_SECTIONS` in `packages/types/src/storyboard-design.ts`.
They are provisional: no break-even has been measured. In one real run 8 of 59
sections could use components, and preparation cost 71,807 input tokens and 58 s.

Skipping is not a failure. A run reports it as `STORYBOARD_DESIGN_SKIPPED`, separately
for the whole design and for components only; the Book Design tab says which one
happened, and a design without components records `coverage.componentsSkipped`.
The option being off, a fixed-layout book and a book where no section receives the
design keep their own reasons and also make no provider call.

The result of the gate is part of the design fingerprint, so a book that crosses a
threshold changes at its next full Storyboard run:

- Up past 8, a guide and tokens are prepared. Up past 16, a new design version with
  components replaces it. Down below 16, a new version without components is prepared.
- Down below 8, full runs use no design. The stored versions are kept.
- Changes that stay on one side of a threshold follow the frequency bands of section 5.
- Saved pages do not change; the landing page notice says when they no longer match.
- Returning to an earlier state reuses the LLM cache when its inputs are identical.

A targeted rerender and a part never apply the gate: they reuse the stored design if
there is one. A page rerendered alone in a book that dropped below 8 sections
therefore still uses the last stored design.

Resolve the design once before concurrent page work, and capture an immutable
snapshot for that run. API stage execution and CLI/DAG execution use the same
preparation service. A targeted page/section rerender never prepares: it reuses
the latest stored design, even when its fingerprint is stale, because the rest of
the book was rendered with it; with no stored design it renders without components
and reports `not-prepared`.
No preparation happens on GET, status polling, opening a page or export download.

### 2. Analyze the book without sending the whole PDF repeatedly

Build a deterministic inventory from saved Sectioning: ordered page/section IDs,
section types, semantic roles, hierarchy and recurring structural patterns.
Sectioning is authoritative for content and reading order; PDF imagery is evidence
for appearance, never permission to restore deleted text or reorder edited content.

Use existing source page renders, not a fresh extraction. Select representative
pages deterministically by structural variety and position, initially at most 12
pages with a bounded image resolution and request budget. Record the selection,
omitted patterns and coverage. Never claim all pages were visually inspected.
Respect part-book windows and merged sections' source-page references. A merged
section is evidenced by its active source pages; the page that hosts it counts only
when the section still holds content of its own.

Preparation is staged so one book shares one look across up to 50 components
(at most 15 per category):

1. **Foundation** — one request over a sample of the sections that receive the design: a concise style guide and 3–12
   named design tokens (Tailwind class lists for surfaces, borders, corners,
   padding and rhythm). Every later request and every prompt that receives the design
   gets them. Tokens cover recurring decisions only: they are not the whole palette,
   and the guide may not forbid other colors.
2. **Plan** — one request, over the sections that can use components and their own
   sample of at most 12 pages: the component inventory (key, category, purpose,
   section types/roles from the inventory, ordered slots). No markup. Every component
   is self-contained: none is meant to sit inside another.
3. **Anchors** — one request builds the most used planned component of each
   category together, fixing how panels are framed, padded and spaced.
4. **Batches** — the remaining components, grouped by category in batches of at
   most five, at most four requests at a time. Each batch receives the guide,
   tokens and the finished anchors as its reference implementation.

Each build request sees a few pages where its own patterns occur, chosen
deterministically from the whole book and loaded on demand; every page actually
sent is recorded as a source.

The `storyboard_design` task block sets the model, effort, `max_retries` and
`timeout` of all three kinds of request, and follows the same defaults as other
tasks (`default_model`, `default_reasoning_effort`). Its `prompt` field is not used,
because the task has three prompts. Defaults are 3 retries for the foundation, plan
and anchors and a 300 s timeout; a batch retries at most twice. The worst case is
16 requests (foundation, plan, anchors, 13 batches) and 51 attempts. A request that
times out gets one more attempt with twice the time and then ends, and high, xhigh
and max effort multiply the timeout by 1.5, 2 and 2.5.
A failed foundation, plan or anchor request falls back to legacy for the run; a
failed batch loses only its components, which are recorded and retried by the
next run. Examples are a chapter header, callout, figure/caption, exercise panel
and common flow containers. Unsupported patterns retain ordinary HTML; the
library is not a completeness gate.

Reuse the existing guide-generation/provider/cache plumbing where compatible,
but give this structured output its own Zod schema and prompt contract. Do not
change the existing guide generator's output contract for its current callers.

### 3. Library contract and Web Components

The versioned design artifact contains:

- Schema version, input/content fingerprints, selected source references,
  effective model/prompt identities and analysis coverage.
- Shared design tokens represented by permitted Tailwind utilities and existing
  typography roles; a short human-readable style guide.
- Component keys, namespaced custom-element tags, descriptions, typed attributes,
  named content slots, supported variants and semantic HTML/Tailwind templates.
- Compact usage examples and the mapping from section patterns to candidates.

These are genuine autonomous custom elements in preview/reader documents, using
a small trusted registration layer. Definitions are declarative data, not model-
authored classes. The trusted composer expands validated templates into **light
DOM before validation and persistence**, and registration must not rebuild,
duplicate or move content on connection. No `attachShadow`, hydration requirement
or text stored exclusively in attributes, JSON, templates or runtime state.

For example, a generated callout invocation supplies a heading and body through
named slots. Expansion retains their actual native heading/paragraph elements and
existing `data-id`s beneath the custom-element host. The library contains no
page-specific text or content IDs. Decoration has no content IDs.

Templates are restricted HTML structures and Tailwind classes. Unknown tags,
attributes, variants, recursive definitions and invalid slot placement are rejected.
Classes may not take content out of the flow or out of sight: `fixed` and `sticky`
are refused everywhere, and hiding utilities are refused on hosts, tokens, variant
parts and every wrapper that holds content. Only decoration that is
`aria-hidden="true"` and holds no slot may be hidden, for example at one breakpoint;
a slot inside `aria-hidden` is refused.
The component element itself takes no background class: a surface belongs to the
template part that draws it. This is checked when a design is prepared, so designs
stored earlier stay valid.
Decoration that repeats in every instance, such as dotted leaders, dividers, bullets
and frames, belongs in the template as slot-free `aria-hidden` parts; slots carry only
content.
Set explicit limits for template nesting, template/output size and expansion count.
Reject scripts, event handlers, executable URLs, remote CSS/imports and active
embedded documents. Validate asset references against book-local assets and
contained paths; treat PDF text and all model output as untrusted data.

Semantic structure comes from native descendants, not the custom tag: lists,
tables, figures, labels, inputs and headings keep their existing contracts.
Every source leaf and image appears with the same stable ID and expected text,
exactly as required by current validators. Component keys are not content IDs.
No generated template may introduce an activity control contract of its own.

### 4. Compose rather than repeat implementation

Page-generation prompts receive the concise guide, the tokens and the relevant
component interfaces/examples, not every template's full source. Select
candidates deterministically from section types/roles, ranked (section-type match,
then matching roles, then library order) and capped at eight per section, with
ordinary HTML always available.

A token answers the recurring purpose it names. A color, background or decoration that
is visible on the page image and that no token covers keeps its own value: a page never
swaps a visibly different source color for a token and never drops a decoration because
no token matches.

A component inside another component, at any depth, is a composition error in newly
generated HTML. Saved sections that contain nested components stay valid.
In a table of contents, a row component that draws its own leader is left as it is. When
the title and page number are one text, the canonical row draws the leader, so that
component becomes ordinary HTML instead of showing two.

Generated output may only invoke components; a host that already carries the
expansion markers is rejected. When a section has no design, any component tag in the
output is an error, so an unexpanded tag is never saved. An AI edit may keep the
components already in the section but cannot introduce another. Visual review receives expanded HTML and may
change slot content or replace a whole component with ordinary HTML, but each
remaining host must still match its definition and variant in the full library.
Keep source images needed for page-specific fidelity; removing them is a separate
experiment, not an assumed saving.

Activity sections record the design they were rendered with, as other sections do, and
their visual review gets the same guide and tokens. A design change therefore makes
activity sections stale too.

The model returns constrained component composition plus ordinary HTML for unique
content. Expand it deterministically, then run existing HTML, typography, ID,
activity and content validation over the expanded result. Visual review must use
the same design snapshot and may not introduce undefined components.

Precedence is: content/accessibility/reading-order contracts, explicit user
instructions and configured typography/fonts/style guide, then inferred design.
Generated guidance fills gaps; it never replaces the user's selected guide.
No same-name overwrite of files in `styleguides/`.

Stored pages contain the expanded, self-contained light DOM and their design
version/content fingerprint. They do not require the latest library to render.
Instance edits save ordinary versioned HTML and are never reapplied from a
template on load. Changing a library affects future generation only.
Deleting the last content of a component in the editor removes the empty host too;
images, video, audio and anything with a content ID count as content.

### 5. Versioning, caching and publication

Use the existing versioned node store for a book-level `storyboard-design`
artifact with a fixed book-local item key; introduce the corresponding Zod
contracts in `@adt/types`. Store templates and guide together so publication
cannot pair one version's templates with another version's guide.

Preparation cache identity hashes ordered effective inputs: the structural
inventory, selected image content identities, effective guide bytes, typography,
fonts, model/settings, prompt/static dependencies and contract version.
Prompt identity covers the resolved source of all three preparation prompts and
their partials, with line endings normalized, so editing a prompt or selecting a
model variant prepares again. Retry and timeout settings are not part of it. The API
and the CLI/DAG resolve the Style Guide through the same function and reach the same
fingerprint for the same book.
Page text edits that do not affect those effective design inputs do not force
design regeneration. Pattern frequencies enter the identity as power-of-two bands,
so adding or removing a few sections of an existing pattern keeps the design; a
new pattern or a changed source image does not.
Page generation still compares its actual content inputs.

Distinguish source revision/consent from content identity. Revalidate the captured
source snapshot before publication under existing writer admission. Concurrent
edits cannot publish a design falsely attributed to newer Sectioning.
Unchanged effective inputs reuse the accepted result without a provider call,
new artifact version or changed saved page.

Page freshness and request caches include the actual selected component/token
subset consumed, not every unrelated library definition. Saving an unused
definition cannot make the whole book stale. Rollback/restoration creates a new
selected version using existing versioning semantics and keeps older artifacts.
No artifact update deletes or automatically regenerates existing pages, manual
edits, captions, catalogs, translations or audio.

After bounded preparation retries fail, keep prior designs and pages. Continue
this run through the legacy renderer with its effective configured guide, record
the fallback once and show an actionable explanation. Do not silently substitute
a stale library. Choose the run's mode before page workers start.
Cancellation is not a failure fallback: stop without starting page calls.

Component composition failures are scoped to the affected section: bounded
repair/retry, then legacy generation with an explicit recorded fallback.
Only a composition failure triggers that second request; an ordinary content
validation failure is reported as it is today.
Completed pages remain available progressively through existing publication;
layout-switch atomicity remains as specified by SPEC-0003.

**Books split into parts.** A book has one design, and a part never prepares one.

- The earliest point where the design can be prepared once is the coordinator's own
  Storyboard run, because preparation needs saved Sectioning. A coordinator that
  wants every part to match runs Storyboard before exporting them.
- Exporting a part makes no provider call. It adds the coordinator's design versions
  and selection to the part archive as `storyboard-design.json`. The file lives in
  the part's book directory, so re-running Extract in the part does not lose it.
- The coordinator's gate decides for the whole book. A part reuses the result, with or
  without components, whatever its own section count is.
- A Storyboard run in the part stores that design as its own artifact and only
  reuses it, in the API and in the CLI/DAG.
- A part exported before the coordinator had a design, or from a book below the first
  threshold, renders without a design and reports `not-prepared`. The coordinator can prepare after merging.
- Merging a part adopts its design history when the book has none, and appends the
  part's selected design as a new selected version when its history continues the
  book's. Otherwise the book keeps its own. Nothing is overwritten.
- Pages made with a different design than the book's produce a merge warning naming
  the pages. The merge is not blocked, and the pages keep their recorded fingerprint.

Books that are not parts are unaffected.

### 6. Editor, preview, reader and exports

Catalog, translation, TTS and text editing continue to operate on expanded native
descendants. Serialization must preserve their IDs and authored edits without
re-expanding instances. Verify the installed HTML editor preserves custom hosts;
do not assume it does.

Use one expansion/rendering path for screenshots, Studio preview and the reader.
Books work offline with local assets. Registration is idempotent per document;
different book/library versions never redefine a custom tag incompatibly.
Native descendants remain readable with JavaScript disabled.

Project ZIPs include all design versions and provenance. Web exports include
the trusted registration asset and expanded content; formats that cannot consume
custom elements receive an equivalent deterministic native-HTML projection.
The projection retains text, order, semantics, links and effective styles.

| Format | Component hosts | Registration script |
|---|---|---|
| Web, WebPub | Kept: both are HTML opened by a browser engine | Inline, only on pages that use components |
| EPUB | Projected to `div` | Removed: it would require the `scripted` property on every page |
| PNLD | Projected to `div` | Removed: the format expects scripts under `resources/scripts` |

The projection keeps classes, `data-adt-*` attributes and children, and applying it
twice changes nothing. Tailwind compiles from the same expanded pages for all formats.
No export requires a provider call, package installation or a CDN.

### 7. Where UI SDK might fit

The linked [agent guide](https://ui-sdk.dev/docs/agents/build-with-an-agent)
teaches agents to read version-matched package documentation; it is not a PDF
analysis or component-discovery API. Its
[component guide](https://ui-sdk.dev/docs/core/build-a-component) separates
behavior primitives from framework rendering adapters. The documentation labels
the SDK beta.

The core proposal needs reusable visual structure, not another interaction engine,
so **UI SDK is not a prerequisite and adds no dependency in this spec**.
Its possible role is trusted, hand-authored behavior for future interactive
components or editor controls, not unrestricted SDK code generated from a PDF.

An optional isolated experiment can compare one keyboard-accessible interactive
component using `@ui-sdk/core` against the existing/native implementation.
First verify a supported light-DOM/custom-element rendering path, teardown,
offline bundling, framework/runtime requirements, license and bundle cost.
Do not assume React adapter output is a Web Component.
If tried, pin the package version and give the coding agent its installed
`docs/llms.txt`, `docs/core.md` and `docs/rendering.md` as instructed by the vendor.
No installation is authorized by this document alone. Adoption needs evidence
and a reviewed amendment; inability to fit it does not block the main POC.

## Alternatives and review decisions

| Option | Rough scope | Trade-off |
|---|---|---|
| Guide only | Small extension of existing generator and runner tests | Cheapest baseline, but each page still reconstructs component markup. |
| Declarative Web Components with eager light-DOM expansion | Medium/large: schema, preparation, composer, runner/editor/export integration | Chosen: reuse without hiding content or executing generated code. |
| Model-generated JS or Shadow DOM components | Large: sandbox/runtime and downstream traversal redesign | Rejected: security, editing and catalog incompatibility. |
| UI SDK as the component-generation foundation | Unestimated pending feasibility | Behaviors do not replace source analysis, templates or provenance. |

These are scope estimates, not measured line counts. Ratify the default-on switch,
light-DOM expansion, guide precedence, fallback policy, the preparation gate,
source/request limits and the experiment's success thresholds.

## UX impact

Books with the option on (the default) pay one bounded preparation task on a cold
design; warm runs reuse it. This deliberately adds startup work and provider calls in
exchange for consistent pages. Lower total generation cost is a goal, not a result:
the one measured book cost 11% more input tokens with the design than without it.
Product review must approve that trade; no claim of an unchanged cold happy path is made.

Use the existing run card/progress and design inspection surface, not a new
always-visible panel. A read-only Book Design tab in the Storyboard settings shows
the selected version, model, style guide, tokens, coverage, failed components and
each definition with its template, example and preview. Its previews are expanded by
the server and shown only in the sanitized preview frame. The section panel lists the
components a section still contains and says when it fell back. The tab explains an
empty state; a design stored under an older contract is shown as absent.

The Storyboard landing page says when saved pages do not match the current setting:
made without the design while it is on, made with it while it is off, or made
with an older design. It changes no page by itself and stays hidden during a run and
in a part that has no design. Disabled and older books show no missing-
design warning. Failures identify the cause, fallback and next action.
All new Studio strings use Lingui in en, pt-BR, es, fr, sq and uk.

## Impact map

| Area | Expected integration |
|---|---|
| Types/storage | `packages/types/src/`, versioned node contracts, design provenance and config validation; no rewrite of historical tuples. |
| Preparation/prompts | Existing `styleguide-generation.ts` infrastructure, new preparation/composition modules and prompt contract. |
| All execution paths | `apps/api/src/services/stage-runner.ts`, `packages/pipeline/src/pipeline-dag.ts`, targeted rerenders and their actual call sites. |
| Generation/freshness | `render-llm.ts`, `web-rendering.ts`, visual review, generation-config projection and effective-input signatures. |
| Studio/API | Existing client/query layer, configuration and inspection, HTML editor save/serialization and preview frame. |
| Downstream/output | HTML validation, text catalog, translation, TTS selectors, screenshots, `packages/pipeline/src/packaging/`, runtime and non-web format projections. |
| Portability | Project ZIP import/export, local assets and previous-release book fixtures. |

Affected invariants: 1 (layering), 2/8/10 (retention/versioning), 3 (stable IDs),
4 (no new DAG step), 5 (scoped freshness), 6 (new prompt contract), 7 (log secrets)
and 9 (progressive/safe publication). Add contract tests at these boundaries;
`pnpm lint:invariants` remains planned, not an available verification claim.
An additive schema/compatibility change may be needed; implementation must
inventory actual node/schema consumers before selecting its migration.

## Acceptance criteria

- [ ] AC-1: Enabled reflowable runs prepare once before page calls across API and CLI/DAG; targeted rerender only reuses a stored design; disabled, fixed-layout, too-small and no-design-section paths add zero calls and no DAG step, and a book with few component sections prepares only the guide and tokens.
- [ ] AC-2: Deterministic bounded selection consumes saved Sectioning and PDF renders, respects parts/merges and records sampled coverage without altering source content.
- [ ] AC-3: Contract validation accepts valid definitions and rejects unsafe markup, external assets, invalid slots/variants, cycles and expansion-limit violations before execution/publication.
- [ ] AC-4: Expanded instances preserve source IDs/text/order and native semantics; no content exists exclusively in Shadow DOM, attributes or runtime state.
- [ ] AC-5: Page and visual-review requests use the captured guide/component interfaces, not repeated full implementations; user guide/fonts/typography retain precedence.
- [ ] AC-6: Identical effective inputs cause zero preparation/page provider calls, no new versions and identical output; unused definition changes do not stale unrelated sections.
- [ ] AC-7: Concurrent source edits, cancellation and failed publication retain prior selections/history; pages reference the exact consumed design and manual work survives updates/restoration.
- [ ] AC-8: Preparation/section failures use bounded retry and recorded scoped fallback; cancellation starts no fallback calls, successful pages remain usable and partial output is never marked complete.
- [ ] AC-9: Editor selection, text/style edit, save, reload and history restore preserve custom hosts/expanded content without reapplying templates; catalog, translation and TTS see each source leaf exactly as before.
- [ ] AC-10: Screenshots, preview and exported reader agree at desktop/tablet/mobile widths and in RTL; offline/no-JS content and non-web projections retain semantics, text, images and links.
- [ ] AC-11: Real project ZIP round trips preserve design history/provenance; a previous-release book opens, previews and exports without migration calls or regeneration.
- [ ] AC-12: Progress/inspection/fallback messages are truthful and translated in all six locales; no whole-book preparation runs on reads/polls/downloads and unrelated requests answer within 1 s during preparation.
- [ ] AC-13: The experiment reports end-to-end tokens, cost, timing and consistency against both legacy and guide-only baselines, including preparation/retries/fallbacks, with no missing content or accessibility regression.
- [ ] AC-14: A written UI SDK feasibility finding records either one tested isolated interaction and its compatibility/cost or a documented rejection; neither adds an SDK production dependency implicitly.

## Test plan

Each test title begins with its AC tag. Paths marked "planned" do not exist yet; shared fixtures include repeated callouts/headers, tables, activities,
merged sections, manually edited instances, RTL, an old book and hostile output.

| AC | Level | Planned test location and title suffix |
|---|---|---|
| 1 | Unit + API/CLI integration | `storyboard-design.test.ts`, `storyboard-design-parity.test.ts`: prepares before rendering across entry points |
| 2 | Unit | `storyboard-design.test.ts`: deterministic bounded source coverage |
| 3 | Unit/security | `storyboard-components.test.ts`: rejects unsafe and unbounded definitions |
| 4 | Unit/contract | `storyboard-components.test.ts`: expanded content retains identities and semantics |
| 5 | Provider transport | `storyboard-design-execution.test.ts`: sends compact interfaces and effective user styles |
| 6 | Cache/freshness integration | `storyboard-design-parity.test.ts`, `storyboard-design-execution.test.ts`: unchanged and unused inputs do no work |
| 7 | Storage/concurrency | `storyboard-design-parity.test.ts`, `storyboard-design.test.ts`: retains history under edits, cancel and failed commit |
| 8 | API integration | `storyboard-design-execution.test.ts`: scoped fallback keeps progressive output |
| 9 | Editor helpers | `iframe-html.test.ts`, `StoryboardSectionDetail.test.tsx`, `StoryboardDesignView.test.tsx`: edits round trip and the design can be inspected; editor E2E in `storyboard-components.spec.ts` planned |
| 10 | Output integration | `storyboard-components-packaging.test.ts`: web, WebPub, EPUB and PNLD keep content and styles; viewport and RTL comparison in `storyboard-components.spec.ts` planned |
| 11 | Archive/compatibility | `storyboard-design-parity.test.ts`, `apps/api/src/routes/storyboard-design.test.ts`: real ZIP and older-contract designs remain usable |
| 12 | API/UI/i18n | `storyboard-design-parity.test.ts` (parts), `StoryboardLandingPage.components.test.tsx`: truthful progress and notices |
| 13 | Measured experiment | `docs/experiments/storyboard-book-components.md`: complete baseline comparison |
| 14 | Feasibility experiment | Same finding: UI SDK compatibility and adoption recommendation |

## Rollout and POC

**State on 2026-12-26.** The steps below were written before any code existed. Since
then the owner built the whole design on `feature/storyboard-book-components` and
ran it on one real book (see Problem). That work is a draft PR and does not merge
before this spec is approved. Steps 1 to 5 have not been done: there is one book, one
trial per mode, no guide-only baseline and no finding document. The reviewer decides
whether the experiment must still run before the implementation can merge, or whether
it becomes a follow-up with the switch kept on.

1. **Experiment lane, maximum two weeks.** Create a proposal issue before its
   branch; use disposable copies, not production book data. Compare legacy,
   generated-guide-only and components-plus-guide on the same provider/model,
   settings, page windows and visual-review policy. Separate cold caches from warm
   reruns and run three independent cold trials per mode.
2. Use at least three real books: a repetitive textbook, a visually varied book
   and an RTL book. Include a 100+ page case to measure preparation amortization;
   record exact versions, page ranges, inputs and trial results.
3. Report total input/output/image tokens, billed cost, calls/retries/fallbacks,
   time to first usable page, total runtime, bundle bytes and reuse coverage.
   Compare repeated patterns' computed typography/color/spacing/layout with the
   selected variant, plus human visual review. Separate pattern consistency from
   fidelity to the PDF and from correctness of source content.
4. Proposed promotion target: at least 20% lower median total billed cost against
   legacy on the repetitive book, including preparation, no content loss or new
   accessibility failures, and fewer inconsistent repeated patterns. Report token
   reductions separately and compare with guide-only; these thresholds require
   product agreement, and failures are findings, not numbers to hide.
5. End the experiment with its finding and revised spec. No experiment code ships.
   Resolve the blocking questions and obtain spec approval before implementation.
6. Split production work into reviewable slices: contracts/preparation; shared
   execution/composition; editor/downstream/output compatibility; the Studio switch and
   real-book evidence. Keep the flag unavailable until the complete output path
   passes; do not ship pages that only the new preview can understand.
7. Revert by disabling future component generation. Already saved pages/designs
   remain usable and history is retained; a code rollback needs the tested native
   HTML projection rather than silently stripping or losing custom hosts.

## Open questions

Blocking before approval; proposed owner @zignaggo, review by 2026-12-31:

- Confirm the delivery owner and the scope division with #744/SPEC-0004. The proposal
  issue is #1466. Default: remain in review; do not claim either issue is implemented.
- Decide whether the experiment in the Rollout must run before the implementation
  merges. Default: yes, the implementation PR stays a draft.
- Measure the preparation gate (8 and 16 sections) on real books and set the
  thresholds from the break-even. The one measured book never reached 16.
- Ratify the 12-page sample, 50-component and 16-request budgets, representative
  books and success thresholds, including acceptable cold time-to-first-page
  overhead. The owner chose default-on on 2026-12-25 before these measurements;
  Rollout steps 1–6 and the 20% target still need evidence from real books.
- Confirm the exported formats in real readers. Automated tests check EPUB XML
  well-formedness, content, classes and scripts, and the same for PNLD and WebPub;
  no epubcheck, PNLD validator, reading-system or viewport comparison has run, and
  the default-on decision ships ahead of this gate.
- Part books: confirm that a coordinator must run Storyboard before exporting parts
  to share a design, and that a design mismatch on merge warns instead of blocking.
- Decide whether the POC should include the isolated UI SDK interaction.
  Default: documentary feasibility assessment only, no dependency.
