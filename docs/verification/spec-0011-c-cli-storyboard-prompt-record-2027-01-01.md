# SPEC-0011 C (#1367): CLI Storyboard prompt records: verification

**Scope:** one new publication arm in `packages/pipeline/src/storyboard-protected-publication.ts`. An operation the CLI Storyboard executor prepared (mode `cli`) now attaches the existing static prompt-input record (`WebRenderingOutput.sections[].promptInputs`, `render` + `output`) to the sections this attempt rendered, exactly as the API stage arm does.

**Unchanged:**
- the producer (`deriveAdmittedPromptInput`) and the shared attach helper with its refinement gate and its refusals;
- the schema and every other origin arm;
- the CLI executor, admission, capture, reuse, protection, manual-edit and history rules;
- live guards and version selection.

## Behaviour
- **Sections with a record:** only the owners the CLI attempt rendered, i.e. the `sectionIds` the executor already passes to `publishPage`, excluding retained accepted owners.
- **Reused pages:** a page reused whole writes no new version and gets no record.
- **Retained owners:** a retained accepted owner keeps no record in the new version; its record stays on the version that generated it.
- **What is recorded:** the operation's admitted capture, so a prompt edit after admission changes neither the bytes sent nor the record.
- **Refusals:** a publication refused by the existing guards stores no version and no record.
- **Unsupported, unrecorded as before:** fixed and template layouts (no LLM call), dynamic and context captures, late phases, hard-default strategies, a single prompts root, and a configured visual refinement.

## Tests
`apps/api/src/services/storyboard-cli-provenance.test.ts` (new) drives the actual CLI entry, `runFullPipeline`. Only the web-rendering executor is scheduled, extraction admission is isolated, and only the provider transport is replaced. It reads the stored versions through the existing debug versions reader, called in-process rather than over a network server.
- **Generated:**
  - mode `cli`;
  - both sections published;
  - the admitted bytes are sent despite mid-run edits;
  - one guarded version, whose entries carry the admitted record for each section's output.
- **Refused:** a source change during the render rejects the run; no version and no record.
- **Reuse and history:**
  - an unchanged second run adds no version;
  - after one section's source changes, the new version records only the owners published by that run;
  - earlier versions are unchanged.

`packages/pipeline/src/__tests__/pipeline-dag-rendered-prompts.test.ts` (updated). The existing CLI reuse case had pinned "no record in the CLI version". It now asserts:
- the two owners this run rendered carry the record;
- the retained accepted owner carries none;
- its generating version is byte-identical;
- the record is input identity, equal for the same admitted bytes.

## Verification
| Check | Result |
|---|---|
| New API test on the unchanged base | 2 failed / 1 passed. Transport, mode, owners, version count, refusal and reuse all held; the record was missing. |
| Updated pipeline case on the unchanged base | failed: no record |
| After the change | 3/3 new tests, 118/118 in 4 pipeline CLI and publication files, 97/97 in 4 API Storyboard provenance and targeted-operation files |
| `tsc --build apps/api` | exit 0 |
| Strict no-emit typecheck of both test files | exit 0 |

## Not verified
- CLI resume is not claimed.
- Remaining CLI stages have no Storyboard record.
- The full suite was not run.
