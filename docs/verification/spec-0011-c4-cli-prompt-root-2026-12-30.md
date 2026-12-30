# SPEC-0011 C4 — the CLI reads the same global prompt root as the API: evidence and residuals (2026-12-30)

Local evidence for one bounded C4/M11 unit of [#1367](https://github.com/unicef/adt-studio/issues/1367),
on develop `f8cc74021`. No AC is closed; the tests are AC-3/12/16 and M11 preparation. Legacy
precedence only; D activation stays disabled.

## Defect reproduced before the change

The API resolves its prompt root as `PROMPTS_DIR`, falling back to the project's `prompts/`
(`apps/api/src/app.ts`). Legacy global prompt edits are saved there (`.versions/<name>/` plus
`.current`), and templates are that root's sibling (`routes/prompts.ts`). The CLI ignored
`PROMPTS_DIR` and always used `<cwd>/prompts` and `<cwd>/templates`
(`packages/pipeline/src/cli.ts`). With `PROMPTS_DIR` set to a different directory, a CLI run
passed the cwd roots to `runFullPipeline`. The new test failed for both an ordinary run and a
bounded (`--start-page 2 --end-page 2`) run: it expected `<deploy>/prompts` and `<deploy>/templates`
and received `<cwd>/prompts` and `<cwd>/templates`. The default case and M11 passed.

## Change

`cli.ts`, two lines in the existing initialization:

- `promptsDir = path.resolve(process.env.PROMPTS_DIR ?? path.join(process.cwd(), "prompts"))`
- `templatesDir = path.join(path.dirname(promptsDir), "templates")`

With `PROMPTS_DIR` unset, both paths are unchanged. `webAssetsDir` is unchanged. No new root, no
`PROMPT_OVERRIDES_DIR`, no default writable global root and no change to the resolver, the
captured-input producer, the DAG, the API or Studio.

## Tests

`packages/pipeline/src/__tests__/cli-sectioning-prompt-parity.test.ts` imports the actual `cli.ts`
in-process, with real arguments and a working directory pointing at a temporary workspace.
Real: CLI argument and root derivation, writer admission, the persisted page window, the DAG
prompt engine, the LLM client, cache and rendering, and the Sectioning executor. Isolated:
extraction admission (reported fresh), DAG scheduling (Sectioning stage only) and the provider
transport (an offline stub registry). Fixture: `default_model: openai:gpt-6.1-sol`, which has no
Sectioning variant; `page_sectioning.model: openai:gpt-6-luna`, which has one; and a legacy global
selected version of that variant containing a marker.

1. **M11, default root, bounded.** One provider call (page 2 only) with the task model, not the
   default, carrying the global edit. The captured-input producer from #1501, given the same
   roots and model, reports the same file, version and bytes. The CLI passes its default roots.
2. **M11 control.** Without the global selection, the same run sends the bundled variant.
3. **C4, `PROMPTS_DIR` absolute, ordinary run.** And 4. **C4, `PROMPTS_DIR` relative, bounded
   run.** The configured root holds the global edit. `<cwd>/prompts` holds a decoy selection.
   The CLI passes the configured root and its sibling `templates/`. Every provider call carries
   the configured edit and never the decoy. The producer agrees for the configured root.

## Results

| Check | Result |
|---|---|
| New test, before the change | 2 failed (both `PROMPTS_DIR` cases, at the root parameters), 2 passed |
| New test, after the change | 4 passed |
| Strict compile (`strict`, `noEmit`, explicit file list: the new test and `cli.ts`) | exit 0 |
| CLI and DAG regressions: `cli-args`, `cli-authorship`, `cli-invalid-pdf` (spawned built CLI), `pipeline-dag-sectioning-publication`, `pipeline-dag-page-range`, `pipeline-dag-rendered-prompts`, `pipeline-dag-translation`, plus the new test | 8 files, 83 tests passed |
| Fault: test-side wrapper forcing the DAG engine's `createPromptEngine` call to the bundled-only tree while the global edit stays present (not committed) | M11 and both `PROMPTS_DIR` cases fail at the provider marker assertion; the control passes; without the fault, 4 passed |

## Residuals

- In-process `cli.ts` with extraction, scheduling and provider isolated. Not a spawned
  end-to-end run, a real PDF, a real book or a paid provider.
- Sectioning only. The Storyboard CLI path already has its own global-version transport tests.
  Other CLI stages consume the same DAG engine but are not separately asserted here.
- Not covered: the API's own read route, setup chat and recommendation, AC-8 stranded-lock and
  corrupt-input runs, platform or Docker packaging, and the full suite.
- An empty `PROMPTS_DIR=""` resolves as the API's does (`??` keeps the empty string); no
  normalization is added.
- C4, C1–C6 and D remain open.
