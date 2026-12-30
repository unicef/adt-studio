# SPEC-0011 C4 — the CLI reads the same global config file as the API: evidence and residuals (2026-12-30)

Local evidence for one bounded C4 unit of [#1367](https://github.com/unicef/adt-studio/issues/1367),
on develop `e3ae8b388`. It follows the prompt-root change
([evidence](spec-0011-c4-cli-prompt-root-2026-12-30.md)), whose review noted this remaining gap.
No AC is closed; the tests are AC-3/4/12 preparation. Legacy precedence only; D stays disabled.

## Defect reproduced before the change

The API reads its global config from `CONFIG_PATH`, falling back to the project's `config.yaml`
(`apps/api/src/app.ts`). The CLI passed no `configPath` to `runFullPipeline`, so the config
loader read `<cwd>/config.yaml`. The task models come from that file, including
`page_sectioning.model`, which picks the prompt variant. With `CONFIG_PATH` pointing elsewhere,
a CLI run therefore used a different Sectioning model and prompt from the API.

In the test, the configured file pins `page_sectioning.model: openai:gpt-6-luna`, and
`<cwd>/config.yaml` is a decoy without that pin (`default_model: openai:gpt-6.1-sol`). Before the
change, both rows (ordinary run with an absolute `CONFIG_PATH`; bounded `--start-page 2
--end-page 2` run with a relative one) failed: `runFullPipeline` received no `configPath`. With
that assertion removed in a throwaway copy, the provider received `openai:gpt-6.1-sol`, while the
API's model resolution (`resolveTaskModel`) on the configured file gives `openai:gpt-6-luna`. That
reference is the shared resolver and the #1501 captured-input producer, not a request to the
API's own route.

## Change

`packages/pipeline/src/cli.ts`: when `CONFIG_PATH` is set, the CLI passes
`configPath: path.resolve(CONFIG_PATH)` to `runFullPipeline`. When it is unset, no `configPath` is
passed, so the default stays `<cwd>/config.yaml`. The option stays undefined rather than an
explicit default path, because some readers treat an absent path differently from an explicit one.
A caller that passes `configPath` to `runFullPipeline` directly is unaffected: only the CLI entry
reads the variable. There is no change to the config loader, the DAG, the resolver, the producer,
the API or Studio, and no normalization of an empty value (`CONFIG_PATH=""` resolves to the working
directory, as in the API).

`docs/DEVELOPER-GUIDE.md` §2 now states that the CLI reads `PROMPTS_DIR` and `CONFIG_PATH`.

## Tests

`packages/pipeline/src/__tests__/cli-sectioning-prompt-parity.test.ts`, the file from the
prompt-root change, imports the actual `cli.ts` in-process. Real: argument and root/config
derivation, writer admission, the persisted page window, the DAG prompt engine, the LLM client,
cache and rendering, and the Sectioning executor. Isolated: extraction admission (reported fresh),
DAG scheduling (Sectioning stage only) and the provider transport (an offline stub registry).

- The four existing cases are kept. The default M11 case also asserts that no `configPath` is
  passed when `CONFIG_PATH` is unset.
- **`CONFIG_PATH` absolute, ordinary run** and **relative, bounded run**. The configured file
  reaches `runFullPipeline`, resolved to an absolute path. The prompt roots and the page window
  are unchanged. Every provider call uses the configured task model and carries the global prompt
  edit for that model's variant, and the producer reports the same selection.
- **Explicit option.** The real `runFullPipeline`, called with `configPath` set to the configured
  file while `CONFIG_PATH` points at the decoy, still runs the configured model. This guards
  against the variable being read below the CLI entry. It passed before the change too, so it is
  a guard, not a reproduction.

## Results

| Check | Result |
|---|---|
| New rows, before the change | 2 failed (no `configPath` passed), 4 passed |
| Provider probe, before the change (throwaway copy without the option assertion) | 2 failed: provider got `openai:gpt-6.1-sol`, expected `openai:gpt-6-luna` |
| Test file, after the change | 7 passed |
| Strict compile (`strict`, `noEmit`, explicit file list: the test and `cli.ts`) | exit 0 |
| Mutant: always pass `<cwd>/config.yaml` when unset | caught by the default case |
| Mutant: no `path.resolve` | caught by the relative bounded row |
| CLI, DAG and config regressions: `cli-args`, `cli-authorship`, `cli-invalid-pdf` (spawned built CLI), `pipeline-dag-sectioning-publication`, `pipeline-dag-page-range`, `pipeline-dag-rendered-prompts`, `pipeline-dag-translation`, `config`, plus this test | 9 files, 99 tests passed |

## Residuals

- In-process `cli.ts` with extraction, scheduling and provider isolated. Not a spawned
  end-to-end run, a real PDF, a real book or a paid provider. Sectioning only.
- The API reference is its resolver and producer, not a request to the API route.
- Speech settings were not addressed here. The API reads them from the `config/` folder
  beside `CONFIG_PATH`, but the CLI still used `<cwd>/config`. The API uses
  `CONFIG_FOLDER_PATH` only for reviewer validation, not for speech or voice settings.
  See [spec-0011-c4-cli-speech-config-2026-12-30.md](spec-0011-c4-cli-speech-config-2026-12-30.md).
- Defaults differ by design: the API falls back to `PROJECT_ROOT/config.yaml`, the CLI to
  `<cwd>/config.yaml`. Both are unchanged.
- Not covered: setup chat and recommendation, AC-8 stranded-lock and corrupt-input runs,
  Docker or desktop packaging, and the full suite.
- C4, C1–C6 and D remain open.
