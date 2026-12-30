# SPEC-0011 C4 — the CLI reads speech settings from the same folder as the API: evidence and residuals (2026-12-30)

Local evidence for one bounded C4 unit of [#1367](https://github.com/unicef/adt-studio/issues/1367),
on develop `640d5ea26`. It follows the config-file change
([evidence](spec-0011-c4-cli-config-path-2026-12-30.md)), whose residual about speech settings
named the wrong variable. That residual is corrected in this change.
No AC is closed. Legacy precedence only; D stays disabled.

## Defect reproduced before the change

The API reads speech settings (`core_tts_profiles.yaml`, `voices.yaml`, `speech_instructions.yaml`)
from the `config/` folder beside `CONFIG_PATH`, else `<cwd>/config` (`getConfigDir` in
`apps/api/src/routes/tts.ts`; the same expression is used in `outputs.ts`, `package.ts`,
`adt-preview.ts` and `speech-config.ts`). `CONFIG_FOLDER_PATH` is read by the API only for
reviewer validation (`apps/api/src/app.ts`), which has no CLI path.

The CLI passed `configPath` but no `configDir` to `runFullPipeline`, so every pipeline reader of
speech settings fell back to `<cwd>/config`. With `CONFIG_PATH` pointing elsewhere, a CLI run read
the configured config file but the working directory's speech settings.

In the test, `<ws>/deploy/config.yaml` is the configured file and
`<ws>/deploy/config/core_tts_profiles.yaml` holds the configured profile. `<cwd>/config/` holds a
decoy profile. Before the change, the `CONFIG_PATH` case failed: Speech Preparation completed with
one provider call, but the prompt carried the decoy profile rather than the configured one. The
default case passed.

## Change

`packages/pipeline/src/cli.ts`: when `CONFIG_PATH` is set, the CLI passes
`configDir: path.join(path.dirname(configPath), "config")` to `runFullPipeline`, using the
already-resolved `configPath`. When it is unset, no `configDir` is passed, so the pipeline default
`<cwd>/config` is unchanged. A caller that passes `configDir` to `runFullPipeline` directly is
unaffected: only the CLI entry derives it. There is no change to the speech readers, the DAG, the
API, Studio, or `CONFIG_FOLDER_PATH`. `docs/DEVELOPER-GUIDE.md` is unchanged: it does not describe
the speech settings folder.

## Tests

`packages/pipeline/src/__tests__/cli-speech-config-parity.test.ts` imports the actual `cli.ts`
in-process, with the same harness as the Sectioning parity test. Real: argument and root/config
derivation, writer admission, the Speech Preparation (`core-tts-catalog`) executor, profile
loading, and the LLM client, cache and prompt rendering. Isolated: extraction admission (reported
fresh), DAG scheduling (Speech Preparation only) and the provider transport (an offline stub).

- **Default.** With `CONFIG_PATH` unset, no `configDir` is passed and the working directory's
  profile reaches the provider.
- **`CONFIG_PATH`.** The profile from the `config/` folder beside the configured file reaches the
  provider, and the decoy does not.

The existing `pipeline-dag-meaningfulness` and `pipeline-dag-speech-cancellation` tests call
`runFullPipeline` with an explicit `configDir` and still pass.

## Results

| Check | Result |
|---|---|
| New test, before the change | 1 failed (prompt carried the decoy profile), 1 passed |
| New test, after the change | 2 passed |
| Strict compile (`strict`, `noEmit`, explicit file list: the test and `cli.ts`) | exit 0 |
| CLI, speech and config regressions: `core-tts`, `config`, `pipeline-dag-meaningfulness`, `pipeline-dag-speech-cancellation`, `cli-args`, `cli-authorship`, `cli-invalid-pdf` (spawned built CLI), `cli-sectioning-prompt-parity`, plus this test | 9 files, 64 tests passed |

## Residuals

- In-process `cli.ts` with extraction, scheduling and provider isolated. Not a spawned
  end-to-end run, a real PDF, a real book or a paid provider.
- Only the Speech Preparation profile is observed at the provider. Voices, speech instructions
  and speech generation read the same `configDir` but are not exercised here.
- The API reference is its source derivation, not a request to an API route.
- Not covered: setup chat and recommendation (API-only routes), reviewer validation, Docker or
  desktop packaging, and the full suite.
- C4, C1–C6 and D remain open.
