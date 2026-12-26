# Model-Specific Prompt Variants

This guide explains how ADT Studio stores model-specific prompts, how to add
prompt variants for a new model, and which prompt templates should be reviewed.

## Storage Model

Prompt templates are Liquid files on disk. They are not stored in the database.

Bundled templates and legacy global edits use the following tree. Under SPEC-0011, shipped files remain read-only and new global edits use the separate writable deployment root (`PROMPT_OVERRIDES_DIR` or desktop user data); the model naming convention remains the same.

Bundled/legacy tree:

```text
prompts/
```

Book-level prompt edits made from Studio live inside the book directory:

```text
books/<book-label>/prompts/.versions/
```

This preserves book-level portability and entity-level versioning. A prompt edit
made in the Studio pipeline UI writes a new versioned file for that book only; it
does not modify the global `prompts/*.liquid` files.

## Directory And Naming Convention

The base prompt name remains unchanged:

```text
prompts/page_sectioning.liquid
```

Model-specific global prompts should live in a directory named after the
filesystem-safe model id:

```text
prompts/openai_gpt_5_5/page_sectioning.liquid
```

The current folder-name sanitizer lowercases the model id, replaces
non-alphanumeric runs with `_`, and trims leading/trailing `_`. This avoids
characters such as `:` that are not valid in Windows folder names.

Examples:

| Model id | Folder name |
| --- | --- |
| `openai:gpt-5.5` | `openai_gpt_5_5` |
| `openai:gpt-6.1-sol` | `openai_gpt_6_1_sol` |
| `openai:gpt-6-luna` | `openai_gpt_6_luna` |
| `anthropic:claude-opus-4.1` | `anthropic_claude_opus_4_1` |
| `google:gemini-2.5-pro` | `google_gemini_2_5_pro` |

The older flat filename format is still supported for compatibility:

```text
prompts/page_sectioning__openai_gpt_5_5.liquid
```

New project-level prompt variants should use model folders instead of the flat
filename format.

Historical book-level variants used the resolved prompt name and immutable
versions (SPEC-0011 migrates these without deleting history):

```text
books/<book-label>/prompts/.versions/page_sectioning__openai_gpt_5_5/<timestamp>-000.liquid
```

## Runtime Resolution

[SPEC-0011](specs/SPEC-0011-prompt-persistence.md) defines the revised contract below; its reader/migration slices must land before this is claimed as runtime behavior. The historical implementation searched exact-model candidates across book/global/bundled roots before generic candidates, hiding a book-base edit behind shipped variants. The revised contract intentionally reverses that case.

1. A newly saved or materialized active book edit for the logical prompt family wins for **every model**. Its immutable version records the model at Save for history display, not applicability. Save/Restore selects one family edit.
2. With no active book edit, search the requested exact-model variant in writable global then bundled roots; if absent, search generic global then bundled text. Global variants remain exact-model based. A generic global edit may be shadowed by a shipped variant.
3. Book **Use default** clears the family edit and inherits applicable global then shipped text. Global **Use default** suppresses that candidate’s global/legacy history and resolves shipped model then shipped generic text, including custom variants without a shipped counterpart. Both retain history. Show a tuned-model hint only when reset actually yields tuned text.
4. Explicit selected immutable versions supersede compatible legacy files; never select an uncommitted orphan by filename order. Legacy per-model copies migrate with retained history and a reviewed deterministic winner, as specified in SPEC-0011; timestamps cannot establish intent.

Use the effective task model after `STEP_TASK_MODEL_TARGETS` inheritance, not just `default_model`. Shared reviewer prompts use their owning editing model; `html_edit_verify` also uses its effort. Editor, API, agent and CLI must resolve and log the same actual text. Sol → Luna retains the edit; Use default resumes model-aware inheritance. No model-switch popup or book fallback badge is added.

### Shipped Sol variants

The distributed execution default is `openai:gpt-6.1-sol`, so every text task
runs on Sol; tasks without their own effort use Sol's default, `low`. GPT-6 Luna
remains selectable and keeps its prompt variants, but no task uses it by
default. The shipped
`config.yaml` pins `openai:gpt-6.1-sol` for visual review (`visual_review.model`)
and for every activity render strategy (`render_strategies.activity_*.config.model`),
and `openai:gpt-6.1-sol` for book outline at `low` effort (`book_outline.model`,
`book_outline.reasoning_effort`) and page sectioning at `medium` (`page_sectioning.model`,
`page_sectioning.reasoning_effort`); agents keep the provider's agent default, `gpt-6.1-sol`. Each of these is a
task-model override shown in Settings > Models. Base prompt provenance remains `openai:gpt-5.4`;
selecting GPT-5.4 still resolves the legacy base prompts.

Under the Sol default those 13 pins change nothing. They are there for another
OpenAI default: with GPT-6 Luna as the Default LLM, for example, the other 16
text tasks move to Luna and these harder tasks stay on Sol. To move every task
to another OpenAI model, GPT-5.4 included, change the Default LLM and reset
those 13 rows in Settings > Models; a reset row follows the default from then
on and keeps its effort.

Page sectioning moved to Sol after blind tests on the #964 test books. Section
and activity types were equally accurate on Luna and Sol (92% of sections on 78
activity-book pages, against 82% for GPT-5.4), but Sol read non-Latin and
scanned pages far more accurately (an Urdu book with no text layer: 3–5 misread
words in 9 pages, against 28–34 for Luna and 40–67 for GPT-5.4) and kept more
tables as tables (15 of 16, against 12 of 16). Sol has no sectioning variant, so
it resolves the base `page_sectioning` prompt.

Translation, quiz generation, image captioning, glossary and TOC generation
follow `default_model` when they set none (Easy Read and speech preparation
follow translation). They do not inherit `page_sectioning.model`, so moving
sectioning to Sol changes no other task, and changing the Default LLM moves all
of them with no pin to reset.

### Non-OpenAI default models

Every shipped task pin names GPT-6.1 Sol
(`SHIPPED_TASK_MODEL_IDS` in `@adt/types`). Those pins apply only while the
default LLM (`default_model`, globally or in a book's own config) is an OpenAI
model. With another provider as the default, `withApplicableTaskModels` drops
them, with their `reasoning_effort`, when the config is loaded (`loadConfig`,
`loadBookConfig`), so those tasks follow the default model. A user with only an
Anthropic, Google, Ollama, custom or CLI login can then run every stage without
an OpenAI key. A task set to any other model, an OpenAI one included, keeps it:
that is the user's choice, and a missing key is still reported before the run.
Settings > Models shows the resolved models and notes the rule when the default
is not an OpenAI model.

One consequence: while the default is not an OpenAI model, a task set to Sol by
hand also follows the default. Making OpenAI the default again restores
every pin, because the file itself is never rewritten.

Visual review runs at `medium` effort (`visual_review.reasoning_effort`). The
activity strategies also set `reasoning_effort: medium`, which applies to
activity HTML generation and answers only: review reads
`visual_review.reasoning_effort` and `visual_refinement.reasoning_effort`, never
the strategy's own `reasoning_effort`. Without `visual_review.reasoning_effort`,
review would run at Sol's default `low`, including on activity sections.

Visual review resolves its model as `visual_review.model`, then `default_model`
(`resolveVisualReviewModelId` in `packages/pipeline/src/visual-review.ts`).

The `openai_gpt_6_1_sol` directory ships six variants:

- `web_generation_html`: leads with the goal, input authority, output format,
  and instruction priority, then separates HTML contracts from layout decisions
  and completion criteria. It retains the source-relative image sizing fix:
  Sol applied the base "standalone image fills the column" rule literally.
- `visual_review`: leads with accept/repair/blocked outcomes, then content
  authority, concrete quality criteria and minimal repair guidance. It retains
  source layout relationships while accommodating the fixed accessible type
  scale and treats raw LaTeX as a packaging artifact (see #951).
- `visual_review_flexible`: uses the same decision and repair structure for
  functional review of web adaptations and editor-directed rerenders. It
  preserves the requested design and fixes the base prompt's contradictory
  mobile-first breakpoint advice. No source-fidelity requirement is added.
- `book_outline`, `book_outline_chunk` and `book_outline_synthesis`: the
  single-pass prompt (books up to 24 pages) and the chunk and synthesis prompts
  (longer books). They lead with the goal and input authority, define what is
  and is not an outline heading (inline labels and full-sentence tips are not),
  define each `kind`, and end with completion criteria that mirror the outline
  validator. Two rules carry the hierarchy: STACKED HEADINGS (a unit title and
  its first lesson sharing a page are two entries at two levels), and, in
  synthesis, NORMALIZE STRUCTURE, NOT ONLY STYLE — a chunk that saw no other
  unit opener may propose one a level too deep, so synthesis gives every
  opener the levels of the others. When the TOC indentation guide is empty,
  the printed TOC's same-page-number rows are read as parent and first child.

  Evaluation (one 102-page Albanian workbook without TOC indentation; scored
  against its printed TOC's 4 units and 28 lessons): Luna placed 1 of 4 units
  at level 1 in both runs; Sol on the base prompts and Sol on these variants
  both placed all 32 correctly in every run. The variants raised run-to-run
  level agreement from 98% to 100% and dropped the base chunk prompt's habit
  of merging the unit and lesson banners into one heading, which only the
  synthesis call had been undoing. They add about 4% input tokens.

The `openai_gpt_6_luna` directory ships four variants. `web_generation_html`
sizes and places images by their footprint on the original page. It retains the
earlier prompt wording; the goal-first Sol rewrite does not change Luna.

Luna follows the wording of a prompt more literally than GPT-5.4 and gives the
page image less weight, so every Luna variant opens by telling it to look at
the page (or the candidate image) before applying any rule, and states that no
rule asks it to add, drop, merge, repeat or split content the page does not show
that way. A 22-book, 440-page comparison against GPT-5.4
(`books/_comparisons/relatorio-bateria-gpt54-vs-gpt61.md`, local only) traced
these Luna failures to that literal reading:

- `page_sectioning` summarised very dense pages (50–92% of the text dropped
  with a successful response) and dropped a paragraph on an ordinary page;
  wrote captions the page does not print; split one numbered exercise into
  several sections because its answer fields differed (the MIXED MECHANICS rule
  read field by field); added a second `___` leaf beside a blank that already
  had one; wrapped plain arithmetic in an unpaired `$`; and placed text-only
  crops as images with their words repeated as caption leaves. The variant now
  has a READ THE PAGE BEFORE APPLYING ANY RULE section, transcription rules
  (no summary, each sentence once, nothing invented, exact spelling, LaTeX only
  where plain text cannot express the notation), an INSIDE ONE EXERCISE no-split
  rule, answer leaves that mirror the printed writing spaces, and an OMIT rule
  for text crops.
- `image_meaningfulness` kept composites that are page layout (portraits beside
  their descriptive paragraphs, a side label plus page number plus instruction)
  because the base prompt says to keep when uncertain and to favor raster
  content. GPT-5.4 rejected the same candidates. The variant asks first whether
  the candidate is a picture or a piece of the page and limits the
  keep-when-uncertain rule to real pictures.
- `image_cropping` cut figures in half or kept only a detail. The variant states
  that a crop only removes edge strips and must still contain the whole
  picture, and that coordinates stay inside the image.
- `web_generation_html` added inputs for rhetorical questions and speech
  bubbles on reading pages (the Sol variant already had this guard) and left
  headings outside `<hN>`. It now limits the learner-control rules to real
  response tasks, hides a text-only crop whose words are also supplied as
  leaves, and lists heading tags in its completion check.

Page sectioning also validates the tree against the page's selectable text
(`findSourceFidelityIssues` in `packages/pipeline/src/page-sectioning.ts`, all
models): a 30-word window of page text with under 25% of its word pairs in the
tree, or a sentence of eight or more words that the tree repeats more often
than the page prints it, fails the attempt with feedback naming the passage.
Pages with fewer than 60 selectable words are exempt. At most two attempts are
rejected for fidelity, so a page that cannot be transcribed in full is still
saved rather than lost.

The shipped config runs `image_segmentation` and `image_cropping` at `low`
reasoning effort. At Luna's default `medium`, 55–71% of the output of those
tasks was reasoning, the cropping step took three times as long as on GPT-5.4,
and three calls ran out of their 4,096 output tokens.

`page_sectioning` (used when a book or Settings > Models selects Luna for
sectioning; the shipped default is Sol) keeps the base wording and adds targeted
fixes for the validation failures Luna produced on the base prompt (about 10% of pages on a
102-page workbook, against about 3% for GPT-5.4):

- It separates the ROLE TYPES and SECTION TYPES vocabularies. Luna wrote the
  section type `activity_open_ended_answer` as a leaf role on writing lines,
  because `activity_fill_in_the_blank` is the one key present in both lists.
- Every writable answer space is an `activity_fill_in_the_blank` leaf in every
  activity section type, one leaf per distinct response field (several ruled
  lines for one answer are one leaf). This matches the
  `activity_open_ended_answer` render prompt, which emits one editable element
  per response field.
- A captioned or labelled image lives only inside its `image_group`, and every
  book-outline entry listed for the page must appear as a heading leaf, including
  callout headings.
- Writing lines count as a response area only when something on the page asks
  the learner to respond. The base prompt's WRITABLE-PAGE PRECEDENCE makes any
  lined page an activity; GPT-5.4 used judgment there, but Luna (and Sol and
  Terra) labelled a notebook-paper divider page `activity_open_ended_answer`. A
  page of lines or decoration with no question, instruction, prompt or labelled
  field is a `separator`.
- It adds a WRONG/RIGHT open-ended answer example, short execution guidance and
  a DONE WHEN checklist.

Every other task resolves the base prompts on Luna.

The web prompt replaces the appended execution-guidance block with goals and
conditional layout decisions. It removes repeated instructions, qualifies
sidebar placement by saved reading order, clarifies tablet image/text pairing,
uses allowed breakpoints in the TOC example, and places HTML in the existing
`content` field rather than asking for a raw-HTML response. Both review prompts
replace repeated instructions with explicit completion criteria. Task data is
delimited with XML tags:
`<content_tree>` in web generation and strict review, `<user_instructions>` in the
`web_generation_html` user message and the flexible review system message,
and `<current_html>` in the visual-review
user message (built by `packages/pipeline/src/visual-review.ts` for every
model). `web_generation_html` states the instruction priority explicitly:
`<user_instructions>` override the default visual choices and the styleguide,
but never the `data-id`, exact-text, reading-order, allowed-tag or `adt-*`
type-scale rules.

The web prompt also names the reader's existing `data-word-bank-*` hooks,
limits blank markers to the section types that actually hydrate them, and
keeps image-associated text visible unless it is legible in the displayed
image. These constraints matter beyond HTML validation: a valid page can
still have inactive controls or unreadable diagram labels.

The rewrite applies the goal/context/constraints/completion structure in
[OpenAI's Codex guidance](https://learn.chatgpt.com/guides/best-practices#strong-first-use-context-and-prompts).
This is an adaptation to this rendering task, not evidence of a measured Sol
quality improvement. The [GPT-6 prompting guidance](https://developers.openai.com/api/docs/guides/latest-model#prompting-best-practices)
is based on Astra behavior and explicitly calls for evaluation on the chosen
model and workload. Liquid tokens, shared includes, the response schema, and
validator expectations remain unchanged. Focused tests check compatibility;
representative before/after model runs are still needed to measure fidelity,
validation retries, cost, and consistency.

Sol generation and review distinguish actual response tasks from rhetorical
reading content. Question marks, "Big Question"/"Think About" headings, and
questions answered by nearby prose do not justify controls. Saved activity
roles and explicit source response tasks still require controls, including
exercises without printed answer lines and accessible oral/pair-work tasks.
The reviewer may remove an unsupported generated response field attached only
to rhetorical content, preserving every source ID and text; this is a narrow
exception to preserving controls. If the removed field carries an `adt-*`
class, preserve it on a non-interactive content wrapper with the source text
sizes unchanged, so the existing typography guard accepts the repair. It must
not reclassify saved activity nodes.
If extraction already mislabeled a rhetorical question as `activity_question`,
correct that upstream role rather than bypassing the response validator.

Saved reading order controls DOM order, the main prose sequence and each
sidebar's internal order; it does not force a sidebar into a full-width row
above the prose. When the source stacks consecutive sidebar boxes on the
right, Sol generation and strict review keep them in one right-floating
vertical stack, letting following prose wrap beside and below them. Mobile
returns to the saved DOM sequence. This preserves the content contract
without collecting sidebars across intervening content.

The strict review prompt applies to ordinary rendering. When a rerender has
nonempty editor instructions and its configured review prompt is
`visual_review`, `render-llm.ts` selects `visual_review_flexible` automatically.
A saved book-level Sol override can supersede either shipped variant.

The review optimization targets unnecessary full-HTML output and repeat calls,
not just prompt length. It asks for a complete minimal repair across all three
widths, distinguishes normal whitespace from disruptive gaps, avoids unnecessary
float/grid swaps, and preserves valid nested activity markup. Repair utilities
go directly on affected elements: HTML serialization can escape `&` in ancestor
selectors before Tailwind scans the source, leaving those repairs ineffective.
A rejected
revision in validation feedback was never applied; the current HTML remains
the repair baseline. Shared includes and the existing response schema remain
unchanged. No iteration limits, models, effort settings or validators change.

`approved: false, content: ""` stops review without approval. The caller still
uses the current validated HTML, and a final repair at the iteration limit is
not visually rechecked. These are existing harness behaviors, not a quality
pass or proof that the prompt solved an unrepairable page. The loop detects
repeated normalized HTML, but different markup that produces the same visual
problem can still consume the whole budget. Measure cost per independently
accepted section, including retries and final quality; a higher approval rate
alone is not a success metric.

A four-section development replay compared the old strict prompt with the
layout-focused rewrite on the same initial screenshots and HTML, then captured and
reviewed corrections for up to three calls. Both used seven calls; input tokens
fell from 77,441 to 70,596, output tokens from 4,839 to 4,807. Summed model time
increased from 98.7s to 104.1s. One layout case needed fewer calls; another
needed an extra call to repair a source-fidelity issue the baseline accepted.
All sequences ended model-approved and passed the evaluated HTML/typography
checks. This small, tuned-on sample is not an independent quality benchmark
or proof of broader cost savings; flexible review was not live-evaluated in that
sample. Those measurements predate the rhetorical-question and stacked-sidebar guardrails; the
old sample also missed unsupported controls on rhetorical captions, so model
approval there did not establish correct pedagogical intent.

Every other task resolves the base prompts on Sol. Shared `_*.liquid` includes
keep their existing lookup and contracts. The broader rewrite and representative
50-page evaluation are proposed in #954; these targeted rewrites do not
complete that evaluation or claim its acceptance criteria.

Image generation/editing and image translation use specialized image models.
The shipped config pins the book-outline task to `openai:gpt-6.1-sol` at `low`
effort through `book_outline.model` and `book_outline.reasoning_effort`, which
resolves the Sol outline variants above; without those values it follows
`default_model` like any other task, with no mini-model fallback. Uploaded overrides and saved book files are never rewritten by the
default change.

Settings > Models shows the model each task actually runs on. A task without its
own model shows its inherited model as the placeholder, with the source under it:
another task (easy read and TTS preparation inherit `translation`; image cropping inherits
`image_meaningfulness`). The
chains are declared in `STEP_TASK_MODEL_TARGETS` (`packages/types/src/task-models.ts`),
and `apps/api/src/services/task-models.test.ts` checks them against the pipeline's
own config builders, so a change to a fallback chain fails that test until the
table is updated.

Sol and Luna use Responses for all inference, including structured tool-call
fallback and agent turns. The installed AI SDK 4/OpenAI 1.3 adapter does not
recognize GPT-6 reasoning or preserve opaque reasoning output, so both use a
scoped REST adapter (`packages/llm/src/providers/openai/sol.ts`) without changing
dependencies or other providers. When omitted, effective effort is `low` on Sol
and `medium` on Luna. Sol rejects `none` and `minimal`, so they become `low`;
Luna accepts `none` and maps only `minimal` to `low`. Explicit supported efforts are preserved, and each
model has its own adapter version in the cache fingerprint.

### Reasoning effort per step

Settings > Models sets the effort per task and a general default, next to each
task's model. Both are written to the global `config.yaml`; a book config can
override them the same way:

```yaml
default_reasoning_effort: medium
page_sectioning:
  reasoning_effort: high
visual_review:
  reasoning_effort: high
render_strategies:
  llm:
    render_type: llm
    config:
      reasoning_effort: medium
```

The field exists on every `StepConfig` step (`metadata`, `book_summary`,
`book_outline`, `page_sectioning`, `image_meaningfulness`, `image_segmentation`,
`image_cropping`, `image_captioning`, `translation`, `quiz_generation`,
`glossary`, `toc_generation`, `easy_read`, `font_assignment`,
`styleguide_generation`, `storyboard_design`, `visual_review`), on `core_tts` and on a render
strategy's `config` (HTML generation and activity answers). A task without its
own value uses `default_reasoning_effort`; with neither, the model's own default
applies (`low` on Sol, `medium` on Luna). Visual review reads `visual_review.reasoning_effort`,
then the strategy's `visual_refinement.reasoning_effort`, then the default.

Which levels a model accepts is declared in its provider manifest
(`capabilities["structured-text"].reasoningEfforts`: a model-id pattern, the
accepted levels and the model default). Sol accepts `low`–`max`, Luna `none`–`max`,
and other OpenAI reasoning models (`gpt-5`, `o`-series) `low`–`high`. Models
without an entry, including every non-OpenAI provider, have no effort setting.

Setting an effort is checked against the task's model: the settings screen only
offers accepted levels and blocks saving an unsupported one, and the API rejects
it with 400.

A saved effort is kept when the task's model changes, whether that is the task's
own model or the Default LLM it follows:

- **The new model has no effort setting** (the Default LLM moves to Anthropic or
  Google, for example). The effort stays in `config.yaml` and is not applied.
  Settings > Models shows "Not supported" for the task and does not block
  saving, the API accepts the model change, and the request is sent without an
  effort, so its LLM cache key is the one a task with no effort has. Nothing is
  rewritten, so the saved level applies again as soon as the task runs on a
  model with an effort setting. The shipped `image_segmentation` and
  `image_cropping` efforts have no model of their own and rely on this.
- **The new model has an effort setting but not that level** (`max` under
  GPT-5.4). Settings > Models marks the task and blocks saving until another
  level is chosen, and the API rejects a task model change with 400.

At request time `fitReasoningEffort` (`packages/types/src/reasoning-effort.ts`)
applies the same two cases to whatever reaches the pipeline, a hand-edited config
or a book file included: it drops the value for a model with no effort setting
and moves it to the closest accepted level otherwise. The adjustment is logged
and recorded as `reasoningEffortAdjustment` in the call's parameters.

The effort is sent as `providerOptions.openai.reasoningEffort`. A different effort
is a different request, so it misses the LLM cache. The on-demand actions follow
their task's value, then `default_reasoning_effort`, as the pipeline does: an
HTML edit reads `page_sectioning.reasoning_effort`, activity feedback
`quiz_generation.reasoning_effort` and manual image re-segmentation
`image_segmentation.reasoning_effort`. The activity agent has no task value and
uses `default_reasoning_effort`. The verification pass after an HTML edit
(`html_edit_verify`), translation evaluation and Add Book's setup recommender do
not read the field yet. SPEC-0011 slice C requires `html_edit_verify` to use the editing model and its effort, with default-install and divergent-model transport tests; the other two actions remain outside that change. The effective options and
adapter/endpoint identity participate in caching; legacy caches cannot satisfy
Sol requests. Reasoning continuation travels with the cached book transcript
using `store: false` and encrypted reasoning items.

### Books with their own model settings

A book's `config.yaml` is deep-merged onto the global one (`loadBookConfig` and
`deepMerge` in `packages/pipeline/src/config.ts`): each key the book sets wins,
and every key it leaves out comes from the global config. Changing the shipped
defaults never rewrites a book file, so a book can end up on a mix of models:

- Studio saved full `render_strategies` blocks into some book configs, with
  `model: openai:gpt-5.4` in each strategy. Those strategies keep GPT-5.4, while
  every task the book does not pin follows the global defaults: Sol page
  sectioning, Sol book outline and Sol visual review.
- Global keys the book does not set still merge into its pinned blocks. The
  activity strategies' `reasoning_effort: medium` reaches a book's GPT-5.4
  activity strategies, which changes those requests and misses their LLM cache.
  A key the book sets to `null` removes the global value instead, so a saved
  block with `reasoning_effort: null` keeps the model's own default effort.
- A book-level `default_model` from OpenAI does not replace a task model pinned
  in the global config: page sectioning, visual review, book outline and the
  activity strategies stay on Sol unless the book sets their own `model`. Under
  a book default from another provider those pins do not apply, and the tasks
  follow the book's default (see "Non-OpenAI default models").

The book's Settings > Models tab shows the same table as the global Settings >
Models screen, scoped to the book. Each row shows the book's own value, with the
value it inherits from the global config as the placeholder. Setting a row writes
the key into the book's `config.yaml`; resetting it removes the key, so the task
follows the global settings again. To move a pinned book onto the new defaults,
reset its pinned activity rows; to keep it on GPT-5.4 throughout, set the
remaining rows to GPT-5.4 and the effort rows as needed.

## Adding a New Model

1. Add the model option to Studio model selection if it is not already present
   in `apps/studio/src/components/pipeline/components/ModelSelect.tsx`.
2. Add or verify provider support in the LLM client/config layer.
3. Create a model folder in `prompts/` using the sanitized folder convention
   above.
4. Add only the prompt files that need model-specific instructions inside that
   folder, using the same base filenames as the root prompts.
5. Keep the Liquid variables, `{% chat %}` blocks, `{% image %}` tags, and
   expected output shape compatible with the base prompt.
6. Run focused prompt/pipeline tests and `pnpm typecheck`.

## Authoring Rules

- Start from the base prompt and adapt only the parts that are model-sensitive:
  instruction order, response-format strictness, examples, reasoning guidance,
  image handling, and verbosity constraints.
- Preserve all Liquid variables exactly unless the pipeline code is changed to
  provide different inputs.
- Preserve output schemas and IDs. Validators and downstream steps depend on the
  same response shape across models.
- Prefer model-specific strengths. For example, a stricter JSON-oriented model
  may need less repetition around schema shape, while a model that is prone to
  creative rewrites may need stronger "copy exact text" constraints.
- Do not create family-level prompts such as `__gpt` or `__gemini`. Variants are
  per exact model id.

## Liquid Runtime Contract

Every prompt variant is rendered by `packages/llm/src/prompt.ts` with Liquid.
The prompt file must remain a valid `.liquid` template and may use only the
runtime context supplied by the pipeline step that calls it.

ADT Studio supports these prompt-specific tags:

```liquid
{% chat role: "system" %}
System instructions.
{% endchat %}

{% chat role: "user" %}
Prompt body with {{ variables }}.
{% image page_image_base64 %}
{% endchat %}
```

Rules:

- Keep `{% chat %}` message structure valid. Roles are `system`, `user`, and
  `assistant`.
- Keep `{% image <base64-variable> %}` tags for multimodal inputs. Do not
  replace them with raw `data:image/...` strings.
- Keep `{% include "_render_node", nodes: nodes, depth: 0 %}` in render and
  activity prompts unless the variant intentionally rewrites equivalent node
  serialization and still preserves the same input/output contract.
- Do not rename Liquid variables. If a model needs clearer instructions, add
  prose around the same variables.
- Treat `openai:gpt-5.4` and bare `gpt-5.4` as the base prompt model; they do
  not produce a model folder. The runtime `default_model` is independent: when
  it names another model, that model's prompt folder is still resolved first.
- Bare model ids are canonicalized as OpenAI model ids. For example, `gpt-5.5`
  resolves to `openai:gpt-5.5` and folder `openai_gpt_5_5`.

### Common Object Shapes

These shapes are used repeatedly. Individual prompts receive only the variables
listed in the prompt variable table below.

| Variable/object | Meaning |
| --- | --- |
| `pages[]` | Source pages used as context. Usually includes `pageNumber`, `text`, and sometimes `imageBase64`. |
| `page` | Current page for page-level work. Includes `pageNumber`, `text`, and `imageBase64`. |
| `page_image_base64` | Base64 image for the full source page or screenshot under review. Used with `{% image page_image_base64 %}`. |
| `images[]` | Extracted images available to the prompt. Image field spelling depends on the step: extraction/caption prompts use `imageId` and `imageBase64`; sectioning/render prompts use `image_id` and `image_base64`. Preserve the spelling used by the base prompt. |
| `structure_types[]` | Allowed content tree container types. Each entry has at least `key` and `description`. |
| `role_types[]` | Allowed leaf/text roles. Each entry has at least `key` and `description`. |
| `section_types[]` | Allowed top-level section types. Each entry has at least `key` and `description`. |
| `nodes` | Content tree nodes for a section. Passed to `_render_node` in render/activity prompts. |
| `leaf_texts[]` | Flat list of text leaves from the content tree. Used by answer extraction and visual review. |
| `viewports[]` | Responsive viewport definitions. Entries include `label`, `width`, and `tailwind_prefix`. |
| `book_fonts[]` | Font assignment context. Entries include `family`, `role`, and optional `category`/`usage_notes`. |
| `styleguide` | Styleguide text/JSON-like guidance for HTML rendering. May be an empty string. |
| `user_instructions` | User-provided extra instructions for captioning/glossary/rendering. May be an empty string. |
| `language` / `language_code` | Human language name and locale/code for generated output. |
| `source_language` / `target_language` | Translation source/target human language names. |
| `source_language_code` / `target_language_code` | Translation source/target locale codes. |

## Prompt Variables

Use this table when creating variants from zero. A model-specific prompt may use
fewer variables than listed only if the base prompt also does; it must not
introduce new required variables without a matching pipeline code change.

| Prompt | Variables supplied by the runtime |
| --- | --- |
| `metadata_extraction` | `pages`, `pages[].pageNumber`, `pages[].text`, `pages[].imageBase64` |
| `image_meaningfulness` | `page_image_base64`, `page_text`, `figure_extraction_mode`, `images`, `images[].imageId`, `images[].imageBase64`, `images[].width`, `images[].height`, `images[].renderMethod`, `images[].figureContext`, `images[].figureContext.coveredImageIds`, `images[].containedInFigureId` |
| `image_cropping` | `page_image_base64`, `images`, `images[].imageId`, `images[].imageBase64`, `images[].width`, `images[].height` |
| `image_segmentation` | `page_image_base64`, `images`, `images[].imageId`, `images[].imageBase64`, `images[].width`, `images[].height` |
| `page_sectioning` | `page`, `page.pageNumber`, `page.text`, `page.imageBase64`, `images`, `images[].image_id`, `images[].imageBase64`, `structure_types`, `role_types`, `section_types`, `mode` |
| `page_sectioning_refinement` | `page`, `page.pageNumber`, `page.text`, `page.imageBase64`, `images`, `structure_types`, `role_types`, `section_types`, `mode`, `max_refinements`, `iteration`, `prior_notes`, `candidate`, `candidate.reasoning`, `candidate.sections_json` |
| `image_captioning` | `page_image_base64`, `images`, `images[].imageId`, `images[].imageBase64`, `language`, `language_code`, `book_summary`, `user_instructions`, `grade_level` |
| `translation` | `source_language`, `source_language_code`, `target_language`, `target_language_code`, `texts`, `texts[].index`, `texts[].text` |
| `image_translation` | No Liquid variables in the current root prompt. The API passes image context to the image model separately. |
| `easy_read` | `language`, `language_code`, `section_text`, `section_type`, `texts`, `texts[].index`, `texts[].text` |
| `glossary` | `language`, `language_code`, `pages`, `amount`, `user_instructions`, `seed_terms`, `excluded_words` |
| `glossary_one` | `language`, `language_code`, `word`, `context`, `candidate_variations` |
| `book_summary` | `pages`, `pages[].pageNumber`, `pages[].text`, `output_language`, `output_language_code` |
| `toc_generation` | `language`, `language_code`, `headings`, `headings[].sectionId`, `headings[].title`, `headings[].textType`, `has_original_toc`, `original_toc_text`, `mode` |
| `quiz_generation` | `language`, `language_code`, `page_texts`, `page_texts[].pageId`, `page_texts[].text` |
| `font_assignment` | `fonts`, `page_images`, `book_summary`, `book_title` |
| `styleguide_generation` | `page_images`, `book_fonts` |
| `storyboard_design_foundation` | `patterns`, `patterns[].section_type`, `patterns[].roles`, `patterns[].structures`, `patterns[].count`, `patterns[].pages`, `total_pages`, `sampled_pages`, `sampled_pages[].page_id`, `sampled_pages[].page_number`, `sampled_pages[].image_base64`, `sampled_pages[].section_types`, `styleguide`, `typography`, `book_fonts`, `max_style_guide_chars`, `min_tokens`, `max_tokens`, `max_token_class_chars`, `max_token_description_chars` |
| `storyboard_design_plan` | Same inventory and pages as `storyboard_design_foundation`, plus `design_guide`, `design_tokens`, `categories`, `max_components`, `max_per_category`, `max_pattern_refs`, `max_pattern_ref_chars`, `max_slots`, `max_description_chars`, `max_part_description_chars` |
| `storyboard_design_components` | Same inventory and pages as `storyboard_design_foundation`, plus `design_guide`, `design_tokens`, `stage`, `category`, `has_exercise`, `anchors`, `other_components`, `components`, `max_variants`, `max_variant_parts`, `max_class_chars`, `max_template_chars`, `max_template_elements`, `max_template_depth`, `max_example_chars`, `max_part_description_chars` |
| `web_generation_html` | `label`, `page_image_base64`, `source_pages`, `source_pages[].page_id`, `source_pages[].image_base64`, `section_id`, `section_type`, `nodes`, `leaf_texts`, `images`, `group_ids`, `styleguide`, `book_fonts`, `typography`, `viewports`, `user_instructions`; with a book design (through `_storyboard_components`): `design_guide`, `design_tokens`, `design_components` |
| `web_generation_html_overlay` | `label`, `page_image_base64`, `section_id`, `section_type`, `nodes`, `leaf_texts`, `images`, `group_ids`, `styleguide`, `book_fonts`, `viewports`, `user_instructions` |
| `visual_review` | `page_image_base64`, `section_type`, `current_html`, `nodes`, `leaf_texts`, `has_merged_content`, `viewports`; with a book design (through `_storyboard_review`): `styleguide`, `design_guide`, `design_tokens`, `design_components` |
| `visual_review_flexible` | `page_image_base64`, `section_type`, `current_html`, `nodes`, `leaf_texts`, `has_merged_content`, `user_instructions`, `viewports`; with a book design (through `_storyboard_review`): `styleguide`, `design_guide`, `design_tokens`, `design_components` |
| `html_edit` | `current_html`, `instruction`, `screenshots`, `previous_attempt_failure` |
| `html_edit_verify` | `instruction`, `before_base64`, `after_base64` |
| `activity_*` | Same as render prompts: `label`, `page_image_base64`, `section_id`, `section_type`, `nodes`, `leaf_texts`, `images`, `group_ids`, `styleguide`, `book_fonts`, `viewports`, `user_instructions`; with a book design (through `_storyboard_design`, not in `activity_*_answers`): `design_guide`, `design_tokens` |
| `activity_*_answers` | Same as `activity_*`, plus `activity_html` |
| `activity_open_ended_answer` | Same as `activity_*` |
| `ai_image_generation` | `user_prompt`, `style`, `image_type` |
| `ai_image_edit` | `user_prompt`, `style`, `image_type` |
| `_render_node` | Include-only helper. Called with `nodes` and `depth`; internally iterates `node`, `node.node_id`, `node.role`, `node.text`, `node.structure`, and `node.children`. |
| `web_generation_html_old` | Legacy prompt using `styleguide`, `page_image_base64`, `section_type`, `images`, `images[].image_id`, `images[].image_base64`, `texts`, `texts[].text_id`, `texts[].text_type`, `texts[].text`. |
| `visual_review_edit` | Legacy/alternate prompt using `instruction`, `viewports`, and visual review screenshot context. |

## Context Needed To Generate Variant Files

When asking an AI model to generate prompt variants, provide enough context for
the model to preserve ADT Studio's contracts instead of inventing new inputs.
At minimum, include:

1. Target model id, for example `openai:gpt-5.5`.
2. Target folder name, for example `prompts/openai_gpt_5_5/`.
3. The exact base prompt file contents for every prompt to convert.
4. This document's storage rules, runtime resolution order, authoring rules, and
   prompt variable table.
5. The expected output format: a file path and full `.liquid` file content for
   each generated variant.
6. Which prompts to generate. Use the minimum recommended set below unless full
   parity is required.
7. Any model-specific behavior to account for: multimodal syntax expectations,
   JSON reliability, tool limitations, maximum output length, verbosity, and
   whether the model needs stricter schema reminders.

Use this brief template:

```text
You are generating ADT Studio model-specific Liquid prompt variants.

Target model id: <provider:model>
Target prompt folder: prompts/<sanitized_model_id>/

Rules:
- Start from the supplied base prompt content.
- Preserve all Liquid variables, custom tags, includes, output schemas, IDs, and
  validation-sensitive wording unless the change is explicitly model-specific.
- Do not introduce new required variables.
- Keep {% chat %}, {% image %}, and {% include %} syntax valid.
- Keep the same filename as the base prompt inside the target folder.
- Output one complete file per prompt, with path and full content.

Available runtime variables are exactly the variables listed for each prompt in
the "Prompt Variables" table.

Generate variants for:
<prompt-name-1>
<prompt-name-2>
...

For each prompt, I will provide:
--- BEGIN prompts/<prompt-name>.liquid ---
<base prompt content>
--- END prompts/<prompt-name>.liquid ---
```

Expected response format from the generator:

```text
FILE: prompts/<sanitized_model_id>/<prompt-name>.liquid
<full Liquid content>

FILE: prompts/<sanitized_model_id>/<next-prompt-name>.liquid
<full Liquid content>
```

After receiving generated files, review manually for:

- No new Liquid variables beyond the table above.
- No removed required variables, image tags, or includes.
- Same output schema and JSON field names as the base prompt.
- Same downstream IDs (`image_id`, `node_id`, `section_id`, text indexes).
- No provider-specific API syntax inside the prompt body unless it is plain
  instruction text intended for the model.
- No markdown fences around final JSON when the base prompt requires raw JSON.

## Prompt Inventory

For full model parity, review every prompt below and create a variant when the
new model benefits from different instructions. A model can be enabled without
all variants because the base prompt is the fallback, but missing variants mean
that step is not optimized for the model.

### Extraction And Structure

| Prompt | Purpose |
| --- | --- |
| `metadata_extraction` | Extracts book metadata from source pages/PDF context. |
| `image_segmentation` | Detects and describes image regions on page images. |
| `image_meaningfulness` | Classifies extracted images as meaningful or decorative/noise. |
| `image_cropping` | Refines crop boxes for extracted page images. |
| `page_sectioning` | Converts a textbook page into ordered pedagogical sections and content nodes. |
| `page_sectioning_refinement` | Repairs or refines page-sectioning output after validation or quality issues. |

### Captions, Translation, And Accessibility

| Prompt | Purpose |
| --- | --- |
| `image_captioning` | Writes accessible captions for meaningful extracted images. |
| `translation` | Translates text catalog entries while preserving IDs and structure. |
| `image_translation` | Translates image text/labels or image-related text when image translation is enabled. |
| `easy_read` | Rewrites text into easier reading-level variants. |
| `glossary` | Generates glossary terms and definitions from book/page content. |
| `glossary_one` | Generates or repairs a single glossary entry. |

### Book-Level Generation

| Prompt | Purpose |
| --- | --- |
| `book_summary` | Produces a concise book summary used as context by downstream steps. |
| `toc_generation` | Generates or normalizes table-of-contents data. |
| `quiz_generation` | Generates quizzes from book/page content. |
| `styleguide_generation` | Derives a visual style guide for rendering pages. |
| `storyboard_design_foundation` | Derives the book's concise style guide and design tokens before Storyboard renders pages. |
| `storyboard_design_plan` | Plans the reusable components of the book, without markup. |
| `storyboard_design_components` | Builds the planned components in batches. |
| `font_assignment` | Assigns uploaded/detected fonts to semantic roles such as heading, body, caption, or decorative. |

### HTML Rendering And Review

| Prompt | Purpose |
| --- | --- |
| `web_generation_html` | Renders a section/content tree into responsive HTML. |
| `web_generation_html_overlay` | Renders overlay-oriented HTML for strategies that preserve source-page positioning more closely. |
| `visual_review` | Reviews rendered screenshots against source imagery and returns corrected HTML when needed. |
| `visual_review_flexible` | Alternative visual-review prompt with looser visual matching rules. |
| `html_edit` | Applies a user edit instruction to existing generated HTML. |
| `html_edit_verify` | Verifies a user HTML edit against screenshots and the edit instruction. |

### Activity Rendering

| Prompt | Purpose |
| --- | --- |
| `activity_multiple_choice` | Renders multiple-choice activity sections as HTML. |
| `activity_multiple_choice_answers` | Extracts or generates answer data for multiple-choice activities. |
| `activity_multi_select` | Renders select-all-that-apply activity sections as HTML. |
| `activity_multi_select_answers` | Extracts or generates answer data for multi-select activities. |
| `activity_true_false` | Renders true/false activity sections as HTML. |
| `activity_true_false_answers` | Extracts or generates answer data for true/false activities. |
| `activity_fill_in_the_blank` | Renders fill-in-the-blank activity sections as HTML. |
| `activity_fill_in_the_blank_answers` | Extracts or generates answer data for fill-in-the-blank activities. |
| `activity_fill_in_a_table` | Renders table-completion activity sections as HTML. |
| `activity_fill_in_a_table_answers` | Extracts or generates answer data for table-completion activities. |
| `activity_matching` | Renders matching activity sections as HTML. |
| `activity_matching_answers` | Extracts or generates answer data for matching activities. |
| `activity_sorting` | Renders category-sorting activity sections as HTML. |
| `activity_sorting_answers` | Extracts or generates answer data for category-sorting activities. |
| `activity_ordering` | Renders ordered-sequence HTML; validated order metadata deterministically supplies answer ranks. |
| `activity_open_ended_answer` | Generates answer/support data for open-ended activities. |

### AI Image Tools

| Prompt | Purpose |
| --- | --- |
| `ai_image_generation` | Builds the text prompt used for AI image generation from user/page context. |
| `ai_image_edit` | Builds the text prompt used for AI image editing from user/page context and a reference image. |

### Auxiliary Or Legacy Templates

| Prompt/template | Purpose |
| --- | --- |
| `_render_node` | Liquid include partial used by rendering prompts to serialize content nodes. This is deterministic template glue, not a model-specific prompt target. |
| `web_generation_html_old` | Legacy HTML rendering prompt. Add a model variant only if a config still references it. |
| `visual_review_edit` | Legacy/alternate visual edit-review prompt. Add a model variant only if a workflow references it. |

## Minimum Recommended Set

When adding a high-quality production model, create variants for at least:

```text
metadata_extraction
image_segmentation
image_meaningfulness
image_cropping
page_sectioning
page_sectioning_refinement
image_captioning
translation
glossary
quiz_generation
book_summary
toc_generation
styleguide_generation
storyboard_design_foundation
storyboard_design_plan
storyboard_design_components
font_assignment
web_generation_html
web_generation_html_overlay
visual_review
html_edit
html_edit_verify
```

If activity rendering is enabled for the model, also create all
`activity_*` and `activity_*_answers` variants. If accessibility/language
features are enabled, include `easy_read` and `image_translation`. If AI image
generation/editing routes use the model-specific prompt engine, include
`ai_image_generation` and `ai_image_edit`.
