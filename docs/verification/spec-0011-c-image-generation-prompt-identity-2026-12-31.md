# SPEC-0011 C: the image generator's prompt input has a task identity (2026-12-31)

This note records local evidence for one bounded unit of [#1367](https://github.com/unicef/adt-studio/issues/1367).
The base is develop `84d99f60d`.

## Gap

Storyboard's "Generate new" image action renders the `ai_image_generation` prompt and runs on
`default_image_generation_model`, falling back to the built-in image model. It is not a pipeline step, a render strategy or a
setup task, so the shared prompt-input request schema had no task for it. A capture of this prompt could not become a
`CapturedPromptInput` record. A test written before the change showed that `deriveAdmittedPromptInput` and
`captureTaskPromptInput` both refused it.

## Change

- `packages/types/src/prompt-inputs.ts` adds `BookOperationPromptInputTask = z.enum(["image-generation"])` to the request and
  record task unions. The value is the operation's existing call-log task type. It adds no step alias.
- Two refinements cover a book-operation task:
  - It uses legacy precedence before D.
  - Its model source is `default`. The model is a task-specific default with no own pin and no inheritance, so no other
    source would be true. `TaskModelSource` is unchanged.
- A book operation needs a book root. The existing setup/non-setup rule already enforces this.
- The producer in `packages/llm/src/prompt-inputs.ts` is unchanged.

The image edit and image translation identities are out of scope. So is route wiring.

## Evidence

Five new tests in `packages/llm/src/__tests__/prompt-inputs.test.ts` use the route's capture shape (book prompts dir, then the
shared prompts dir, one request):

- The record selects the book file, binds the sha256 of the original untrimmed bytes and the whole capture digest, and
  records source `default`.
- After the record is made, the files are edited and deleted and every file-system read is trapped. Deriving again makes no
  file-system call and returns the identical record.
- The derived record equals the producer's own record, whether or not the book sets a base prompt model.
- When the book has no file, the record selects the shared prompts dir.
- It refuses:
  - an `own` or `task` model source;
  - namespace precedence;
  - a missing book root;
  - the prompt name, the task-kind name and the edit prompt name as task spellings.

Results:

- The test file passes 35/35: 30 existing and 5 new.
- Removing either new refinement makes one new test fail (34/35).
- A strict typecheck of the test file passes.
- `tsc --build` of `packages/types` and `packages/llm` passes.

## Not verified

- The full test suite.
- Any provider call.
- The route's use of the record, which is separate work.
