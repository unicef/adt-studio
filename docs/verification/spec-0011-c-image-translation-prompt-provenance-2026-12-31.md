# SPEC-0011 C: image translation's admitted prompt becomes a typed prompt-input record (2026-12-31)

This note records local evidence for one bounded unit of [#1367](https://github.com/unicef/adt-studio/issues/1367).
The base is develop `70845410b`.

## Gap

The Translate stage's image translation step admits its prompt once, with a context capture that requests the selected
prompt and evaluates no context. The shared producer `deriveAdmittedPromptInput` accepted only a static source capture, and
the prompt-input schema had no task for this step. So the admitted prompt could not become a `CapturedPromptInput` record
without reading the prompt files again. A test written before the change confirmed the refusal.

## Change

- **Identity.** `packages/types/src/prompt-inputs.ts` adds `ImageStepPromptInputTask = z.enum(["image-translation"])` to the
  request and record task unions.
  - The value is the step's existing pipeline name. It is also the step's call-log task type and output identity kind, so
    no alias is added.
  - The step is not a text-model step task: its config pins `image_model`, not `model`.
- **Model source.** The existing `TaskModelSource` covers it with no new policy:
  - `image_model` set: `own`;
  - otherwise the book or platform image default, then the built-in image model: `default`.
  - Nothing is inherited, so a `task` source is refused.
- **Precedence.** Legacy only before D. The existing rule already requires a book root.
- **Producer.** `deriveAdmittedPromptInput` also accepts a factory-issued context capture, but only when it evaluated no
  context and is complete (no render-time include). The record is derived from that capture's own static evidence:
  - It makes no file access.
  - Its `content.closureDigest` is the capture's `digest`, and its revision binds the capture's root identities.
  - A context capture that evaluated contexts, or is incomplete, is refused with its own reason.
  - Look-alike copies are refused, as before.
- **Accessor.** `packages/llm/src/prompt.ts` adds one package-internal accessor for that evidence, not exported from the
  package index.
  - It returns the capture's existing frozen source view and root identities, and only for the supported capture.
  - Engines and resolvers are unchanged.
  - The root-identity computation is shared with `capturedRootIdentities` and does not change its output.

- **Manifest field.** The translated-image manifest `TranslatedImageAsset` gains an optional, server-owned
  `promptInput: CapturedPromptInput`.
  - It is evidence only: it never affects classification or freshness.
  - The schema moves, unchanged otherwise, from `output-freshness.ts` to a new `translated-image-asset.ts`, and the package
    index re-exports it from there. The prompt-input schema's imports already reach `output-freshness.ts`, so the field
    could not live there without an import cycle.
  - The public `@adt/types` export, every existing manifest shape and its consumers are unchanged.

## Evidence

In `packages/llm/src/__tests__/prompt-inputs.test.ts`, seven new tests use the stage's capture shape: the book prompts
dir, then the shared prompts dir, one request and no evaluated context.

- **No-read proof:** after admission the files are edited, added and deleted, and every file-system read is trapped.
  Deriving makes no file-system call and returns the identical record, which binds the admitted bytes' sha256. The
  admitted engine still renders those bytes.
- **Same evidence as a static capture:** the selection, content hash and book evidence equal those of a static capture and
  of the producer's own record for the same files, including a model-variant selection from the shared dir. The record
  binds the context capture's own digest.
- **Root identities:** the same bytes under a new book directory give the same digest but a different revision.
- **Configured name and default source:** a configured prompt name and the `default` model source are recorded.
- **Refusals:**
  - an inherited model source;
  - namespace precedence;
  - a missing book root;
  - other task spellings;
  - evaluated, incomplete and look-alike context captures, with no file-system call.
- **Missing prompt:** reported as unavailable (`missing`), never as an empty record.

Manifest field:

- A real record survives the stored JSON round trip through the manifest schema.
- A manifest without the record parses unchanged, with no added key.
- An invalid record is rejected.
- In the built package:
  - the index, the new module, `output-freshness` and `prompt-inputs` all load;
  - legacy-shaped and `null` (retired) manifests parse unchanged.
- The storage and pipeline packages build against the changed types.

One existing test asserted that any context capture is refused. Its fixture now uses an evaluated context capture, which
is still refused.

Results:

- The test file passes 37/37: 30 before the change, 7 new, and 1 existing fixture updated.
- The four existing prompt context and phase test files pass 91/91. This was measured on the first commit, before it was
  reconciled with develop; `prompt.ts` is unchanged since, and develop's delta touches no package file.
- Three mutations fail one new test each:
  - reading root identities from the wrong capture;
  - removing the inherited-source refinement;
  - removing the manifest field.
- A strict typecheck of the test file passes, and so does `tsc --build` of `packages/types` and `packages/llm`.

## Not done

- **Stage and storage.** Writing the field (stage wiring and the storage generated branch) and its readers are separate
  work.

## Not verified

- The full test suite.
- Any provider call.
- A stage run.
- A typecheck of the API app.
