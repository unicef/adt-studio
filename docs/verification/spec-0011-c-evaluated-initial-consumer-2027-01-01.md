# SPEC-0011 C (#1367): the Storyboard consumer of the evaluated initial prompt record

This consumer attaches `deriveEvaluatedPromptInput` (see `spec-0011-c-evaluated-initial-prompt-input-2027-01-01.md`) to Storyboard output. That document's "no consumer attaches the record yet" limit describes the producer commit alone. With this change it applies only to the cases listed under "Still unrecorded" below.

## Behaviour
- **Publisher** (`storyboard-protected-publication.ts`, `withAdmittedPromptInputs`). When the admission's prompts are a context capture, a section gets an evaluated record when both of these hold:
  - the page has a prepared scope (`preparedStoryboardContextSections(admission)`, where `request.pageId` is the page);
  - that scope has an evaluation whose `sectionId` is the entry's.

  The evaluation's original `contextDigest` selects the evidence. Nothing is rebuilt, re-digested or re-read at publication.
- **Identity.** Task and model source come from `resolveRenderStrategyIdentity`, with `effective = render.modelId`. The roots are exactly the admitted `{book: <book>/prompts, prompts}`, the same as for the static record.
- **Errors.** Only `PromptInputRequestError` leaves an entry unrecorded; any other fault fails the publication closed, as the static arm does. A record never gates execution or publication, and no new status is added.
- **Which entries get a record.** Records attach only to the sections this attempt generated, through the existing arms: section re-render uses its requested owners; the API stage uses its regenerated owners, behind the content-equality guard. The stamp, source, manual, consent, sibling, history and no-backfill rules are unchanged.
- **Phases.** An activity strategy's dynamic initial render is eligible. Its late answer and review phases keep their consumed-phase records, and the phase policy is unchanged.
- **Schema.** `promptInputs.render` is `CapturedPromptInput | CapturedEvaluatedPromptInput`. Readers discriminate on `kind`: absent means static, `"prompt-evaluated"` means evaluated. The debug versions reader returns the stored row, and Studio has no `promptInputs` reader.
- **Meaning.** Every record is input identity only. It is not evidence of freshness, consent, staleness or execution.

## Still unrecorded (today's output)
- a static strategy's section inside an evaluated capture (it has no evaluation);
- the hard-default render: no identity on this base; `web-rendering` is refused by the producer once combined with #1587;
- a missing scope or evaluation;
- a single prompts root: unchanged early return;
- any override lookup: the producer refuses it. Overrides come only from Settings preview sources, not from a publishing operation.

## Evidence
`apps/api/src/services/storyboard-evaluated-initial-provenance.test.ts` runs the actual API stage route, operation, context preparation, LLM client, renderer, publication and debug reader. Only the provider transport and screenshot are replaced.

| case | result | before the change |
|---|---|---|
| two sections with different dynamic includes, prompt files edited during the first provider call | each section carries its own evaluated record: v1 entry bytes plus its own include; distinct context, evaluation and revision; one capture | failed: `promptInputs` undefined |
| a static strategy in the same evaluated capture | the dynamic section is recorded; the static section is unrecorded | failed: the dynamic section had no record |
| hard-default with a dynamic include | unrecorded | passed: unrecorded control |
| activity with a dynamic initial render | evaluated `render` plus the consumed `answer` phase | failed: no `promptInputs` at all |

Limits:
- The single-root and override cases are not reachable through a publishing operation. They are covered by the unchanged early return and the producer's refusal tests.
- The CLI, semantic freshness and S1 are not addressed.
