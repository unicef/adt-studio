# SPEC-0001 B7 — an explicit Speech run never implicitly starts Translate (2026-12-28)

Requirement: [SPEC-0001](../specs/SPEC-0001-per-section-staleness.md) #1205 A1 decision
**B7**, "Speech never implicitly starts Translate", and the A6 #131 row ("Save never
generates and Speech never starts Translate"). This note records acceptance evidence for
existing behavior. It changes no production code and adds no rule, rejection,
prerequisite, notice or UI.

Base: `develop` at `4718b2c4c`. Added test:
`apps/api/src/routes/b7-speech-admission.acceptance.test.ts`.

## Case

A synthetic book in a temp directory: English editing language, output languages
`en, fr, es`, Core TTS language normalization enabled with no published preparation,
the OpenAI speech provider per entry, no word highlighting.

- The French translation was generated with generator evidence for the current source,
  with a completed `catalog-translation` attempt. The English source of one entry then
  changes, so that French translation is usable but stale (`updateNeeded: true`); the other
  is current.
- Spanish has never been translated (`missing: true`).

The test sends an explicit `POST /books/:label/stages/run` with
`{ fromStage: "speech", toStage: "speech" }`. This is an admitted run, not a refusal: it
goes through the real route (body parse, model-credential preflight scoped to the
requested stages, book writer, Sectioning admission, pre-run clearing), the real stage
service queue and the real stage runner, which runs the Speech worker.

## Mock boundaries

- `translateCatalog` and `translatePageTree` (the Translate generators) and
  `prepareCoreTtsCatalog` (the Speech Preparation generator) are wrappers that count calls
  and throw.
- `createLLMModel` counts calls and throws, so no LLM client can be created. The real
  speech synthesizer adapters are kept.
- Global `fetch` answers only the speech endpoint (`/audio/speech`) with synthetic bytes
  and throws for any other URL. `OPENAI_API_KEY` is unset, and the request sends a fake key
  header. Nothing reaches the network.

If Speech ran any part of Translate, one of these spies would fail the run.

## Observed results

- The run ends with `stage-run-complete` and an empty queue. The only `stage-complete`
  event is `speech`, `tts` started and ended `done`, and no step from the Translate stage
  (`catalog-translation`, `core-tts-catalog`, `image-translation`) emitted `step-start`.
- Translate generators, Preparation generator and LLM client factory were each called 0
  times. Every provider request went to `/audio/speech`.
- The existing displayed-text contract held. English audio was made from the current source
  (`Hello again`, `World`), and French audio from the French text currently displayed,
  stale entry included (`Bonjour`, `Monde`). Spanish produced no audio entries, and no
  other language was substituted.
- The existing preparation fallback held. The French preparation rows are deterministic
  fallbacks (`speechText` equals the displayed text, `fallbackReason: "missing"`), and there
  is no Spanish preparation entry.
- Translate's state did not change. The raw `text-catalog-translation` version history for
  `fr` (1 version) and `es` (none) is identical before and after the run. The read-model
  translation status (`usable`, `current`, `missing`, `updateNeeded`, `contentHash`) is
  identical. The Translate-stage step-run rows are identical, including the seeded
  `catalog-translation` attempt.

## Commands (Node 24.13.0, pnpm 10.32.1)

```bash
pnpm install --offline --frozen-lockfile --ignore-scripts   # exit 0
pnpm tsc --build                                            # exit 0
node_modules/.bin/vitest run --project api apps/api/src/services/scoped-speech.integration.test.ts       # 2 passed
node_modules/.bin/vitest run --project api apps/api/src/routes/b7-speech-admission.acceptance.test.ts    # 1 passed
node_modules/.bin/tsc -p <temporary strict tsconfig including only the new test>                       # exit 0
```

The standard build excludes `*.test.ts`. The test was therefore type-checked separately
with strict settings, through a temporary tsconfig that extends the root one (the new
test, `routes/stages.ts` and `services/stage-runner.ts` were in its file list).

Mutation check: in a throwaway worktree, `runSpeechStep` was changed to `await
runTranslateStep(...)` before resolving Speech inputs. The test failed on the same bytes
(`stage-run-error` instead of `stage-run-complete`; the run stopped at the LLM client spy
inside Translate). With the source restored, it passed. The worktree was removed.

## Limits

- One synthetic book and one provider path (OpenAI, per entry). Page-batched Gemini,
  Azure, ElevenLabs, word timestamps, secondary voices and scoped `outputScope` requests
  were not exercised here.
- Fallback was shown for missing preparation only, not for an outdated or failed one.
- Only the API was tested: no Studio Speech view and no browser. No real book and no paid
  provider was used.
- The full test suite was not run.
- Broader B7 downstream integration remains later work under #1205.
