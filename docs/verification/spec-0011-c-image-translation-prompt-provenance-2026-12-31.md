# SPEC-0011 C: image translation's admitted prompt becomes a typed prompt-input record (2026-12-31)

This note records local evidence for one bounded unit of [#1367](https://github.com/unicef/adt-studio/issues/1367).
The base is develop `84d99f60d`.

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

The manifest field for the translated image is not part of this change; see "Not done".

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

One existing test asserted that any context capture is refused. Its fixture now uses an evaluated context capture, which
is still refused.

Results:

- The test file passes 37/37.
- The four existing prompt context and phase test files pass 91/91.
- Two mutations fail one new test each:
  - reading root identities from the wrong capture;
  - removing the inherited-source refinement.
- A strict typecheck of the test file passes, and so does `tsc --build` of `packages/types` and `packages/llm`.

## Not done

- **Manifest field.** The optional `promptInput` field on `TranslatedImageAsset` is not added. A direct import of
  `CapturedPromptInput` into `output-freshness.ts` compiles, but the built `@adt/types` then fails to load: the
  prompt-input schema's imports already reach `output-freshness.ts`, so the new import makes a module cycle. The field
  needs a placement decision.
- **Stage and storage.** Stage wiring, storage and readers are separate work.

## Not verified

- The full test suite.
- Any provider call.
- A stage run.
