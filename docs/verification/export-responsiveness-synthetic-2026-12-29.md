# Issue #1209: export responsiveness on a synthetic 120-page book (2026-12-29)

A baseline measurement of the current `prepare-export` mechanism through the public
HTTP API. It does **not** satisfy or close any #1209 acceptance criterion:

- **Synthetic fixture.** The 100+ page book with audio that #1209 asks for is **not**
  represented. Its 305-file, 15 MB bundle compares with 4,382 files and 459 MB in #1086.
  It has no real images, quizzes, glossary, captions, TOC or Easy Read, and its audio is
  0.5 s of digital silence.
- **Not packaged production.** The server ran from the unbundled `pnpm build` output.
  The esbuild server bundle, which Docker runs, does not start at this commit (see
  [Server entry](#server-entry-bundle-exit-13-and-the-tsc-fallback)). Nothing here
  applies to Docker, the desktop app or the esbuild bundle.
- **No conclusions beyond the mechanism.** Nothing here supports a choice between
  worker execution and cooperative yielding. These sub-second figures say nothing about
  a large book.

## Source and runtime

| Item | Value |
|---|---|
| Source | `develop` at `4718b2c4c520fbac38ffeffe4e5a4d0815dafd3a`, tracked tree clean before and after (`git status --porcelain` empty) |
| Lockfile | `pnpm-lock.yaml` sha256 `2327588943e737bc37105e91cd52816403f467c8ddd7edf51f54b1ebc2552df4` |
| Install / build | `pnpm install --offline --frozen-lockfile`; `pnpm build` (tsc, `@adt/runtime` production build, publish-service artifact); `pnpm --filter @adt/api build:server`. All exit 0. |
| Runtime | Node v24.13.0, pnpm 10.32.1 |
| OS / hardware | macOS 26.6.2 (25G83), Darwin 25.6.0 arm64, Apple M2 Pro, 12 CPUs, 32 GiB |

Production source files that were read (sha256 at the source commit):

| File | sha256 |
|---|---|
| `apps/api/src/routes/books.ts` | `accfca18fc45dce381f58d8a1810f5893cc3cddeae7f455e0b43a9c1366f58ff` |
| `apps/api/src/routes/package.ts` | `2d6ef4e91452db80ca3caff3ea602d2c558e2812bbde32be3030bf7a20d55892` |
| `apps/api/src/routes/tasks.ts` | `9ae5bdb45eb3ddabaa9613db960b8033867938d2eeb88abc446ea75dd54a27fd` |
| `apps/api/src/routes/stages.ts` | `b51b9766315fbf5c8f5f61c508897595bf179fa77eb3712f09c34dd8b4cbe9b2` |
| `apps/api/src/routes/tts.ts` | `7d79e8c0c47f510499cff6b207555ef8fedf05d96c91902d87c30df5bcbc9d4b` |
| `apps/api/src/services/export-service.ts` | `72a45d0d23d2cd85b5ccd3c28eb59c6ecb790e507705c5763dc057449f2a486b` |
| `apps/api/src/services/task-service.ts` | `2584464a952fddb5e95c534bc93574db4117e18aa2eec937e7951af683220143` |
| `apps/api/src/middleware/book-writer.ts` | `f32efe2bfd93b06476b72327dfb359b7d54563765929d70e2793cb09567a3def` |
| `apps/api/src/middleware/error-handler.ts` | `fad976f2f0f6944c656bc547c64e7775011ae4210231981ef054af8f601e09f4` |
| `apps/api/src/app.ts` | `38919c2b70de50b41d9309c5ecccdec65cc4211fe65217a8f00468313215c88e` |
| `apps/api/src/server.ts` | `8d1e3165be82210b95edcc31b1e1578622d8a5596b35d42abe6f9107868257c2` |
| `packages/pipeline/src/packaging/web.ts` | `0a1036c735370621707bd8f1e963d45b9603e034836b06e518b15a6e05b616cf` |
| `packages/pipeline/src/packaging/publication-directory.ts` | `4e26e89c5906a6f60561b924dc033d773fef2507b6415c7e3852159fcb7a61ff` |
| `packages/storage/src/book-writer.ts` | `998d1aee34d0b5886df7f29549a435ae30579808555422b48c92b6c40f883a6a` |
| `packages/pipeline/src/pdf-extraction.ts` | `8ea6b18d55f34ad5097334d62c02fa845e2e5fd51ef4b6fe8d3bc9871f9acd45` |
| `packages/pipeline/src/source-assessment.ts` | `e9aa13ddd9b28e8781c4bfe5379be1799342e5f39f6500d8c000a3421a583646` |
| `packages/pipeline/src/image-meaningfulness.ts` | `1b47ca2336acb19c016465fb7a939e0961ccdf5a3c10f66c526a33a331bde528` |

Built artifacts. Each tree digest is the sha256 of the sorted list of
`sha256  path` lines for every file.

| Artifact | sha256 / tree digest |
|---|---|
| `assets/adt/base.bundle.min.js` (production reader runtime) | `e1d59f4088c10ca4f052bae4dd55e58786daf8ea196bbd5bf3dd4b364623d1d6` |
| `assets/adt/base.bundle.local.js` | `40ddaaabb8bd2fbe41eda85989dc8fb9b81f7f3102797134fce81da4fbb0fbc1` |
| `assets/adt/activities.bundle.local.js` | `fcdd1ffd43350f69a11b3f6b30abd8fa067b58bde096cdf4593acfa69d11191e` |
| `assets/adt/` tree (112 files) | `bda0a82b96bf79511e191fe78022dc8aa5a23afc8ee578357e62bbe3aba1d1fa` |
| `apps/api/dist/api-server.mjs` (esbuild bundle) | `027158fad8d36f88211f904f283546b98eeb7785bf707565e597e9acd00e1b72` |
| `apps/api/dist/index.js` (tsc entry, used) | `e0498e500e4f02c8f8009faa38883d74cb4377d6d71603cc8de97406913e3a4a` |
| `apps/api/dist` tree (572 files) | `766d5ad6834185b2c784b2b5adb8cbb79e1bd7b3757dd7f5ac3d714400e4421f` |
| `packages/types/dist` (372) | `a3670e1ad2e2871d639ee72eabc0ecd552acfa01771e0fdbe810bcd4d8202169` |
| `packages/storage/dist` (108) | `8da89490da22ba25c5c46a7fb84371e3a6d5dcb8bc8f2dddb7e7ef3bdb5548ef` |
| `packages/pipeline/dist` (688) | `c00233f81342a51c77ff03601c5bad2a9e2b29b3e6ba574d657b98af33153f1c` |
| `packages/llm/dist` (328) | `aecbde11c51c1f0d02aba98f59e96d1152ab7a4d8c745449b1778e1201365c6c` |
| `packages/pdf/dist` (64) | `c7f7fdd98d211ab4efe84f0919e6a18bdc2dac6028a10816d9f0221028d0aa05` |
| `packages/agents/dist` (52) | `183b66302f0fb7e1ac15f6cc574752d3619c2bf76a07b53bfb5477ba9ceba606` |

## Server entry: bundle exit 13 and the tsc fallback

`node apps/api/dist/api-server.mjs` exits with code **13** at startup on Node v22.23.2
and v24.13.0, printing `Warning: Detected unsettled top-level await … await init_dist12();`.

- **Cause.** An instrumented copy of the bundle, which logged every unsettled async
  module initialiser, showed an import cycle that deadlocks esbuild's async
  initialisation. The cycle is `pipeline/dist/pdf-extraction.js` →
  `source-assessment.js` → `image-meaningfulness.js` → `pdf-extraction.js`. These
  modules are async because `@adt/pdf` uses top-level await.
- **Source edges:**
  - `pdf-extraction.ts:23` imports `./source-assessment.js`;
  - `source-assessment.ts:23` imports `./image-meaningfulness.js`;
  - `image-meaningfulness.ts:15` imports `./pdf-extraction.js`.
- **Origin.** The `pdf-extraction → source-assessment` edge first appears in
  `7c178b025` (#1343). Its parent has no such import. The bundle was not rebuilt at
  the parent to confirm that it starts there.
- **Not verified:** whether the Docker image or the Electron build is affected.

**Fallback.** The measurement ran `apps/api/dist/index.js`: the same `tsc` output,
unbundled under native Node ESM, which settles this cycle. Workspace packages and
external runtime packages resolve through the installed pnpm workspace links. Docker
instead uses npm-installed copies next to the bundle. The reader runtime assets are the
production build. **The fallback is not packaged-production equivalence.**

## Fixture provenance

- **Label:** `synthetic-1209-export-120p`.
- **Title:** "SYNTHETIC #1209 export responsiveness fixture (not a real book)".
- **Pages:** 120, plus 120 text-catalog entries with one sentence each. Each page has a
  1×1 transparent PNG page image and one `content` section
  (`<section><h2>…</h2><p data-id=…>…</p></section>`).
- **Seeding:** only the production `@adt/storage` writers (`createBookStorage`,
  `putExtractedPage`, `putNodeData`) under `withBookWriter`. No raw SQL, LLM or network
  was involved.
- **Persistent book UUID present**, so the SPEC-0003 D2 identity guard passes.
- **Audio:** 120 manual recordings of nonmusical digital silence: PCM16, mono, 8 kHz,
  0.5 s, all-zero samples, 8,044 bytes each, sha256 `cc6b659211639f2ebad187bddf44141407b490f75ada78998e4af7a5336980c6`.
  - Uploaded only through the public `GET /api/books/:label/outputs` baseline and
    `POST /api/books/:label/tts/upload-one`: 120 of 120 returned 201.
  - No speech provider was called.
  - The built bundle contains `audios.json` with 120 entries and 120 audio files.
- **Measurement snapshot**, frozen after the first passing functional smoke:
  - contents: the fixture, the audio and one previous `adt/` output;
  - book tree: 549 files, 22,000,543 bytes, digest
    `3a8f09338959e99d3dfc2df6409c95840f1c607e5bfa9d58ee5289f1a43233f3`;
  - previous `adt/`: 305 files, 15,312,557 bytes, digest
    `49452b9e5605e33e98d78f1bb4c7d71c6daa47e9e37b02312abe0f42f49585fc`.

  Seeding assigns a random book UUID, so a reproduction gives different digests.

## Public API steps

All requests go to the API under `/api`. No storage or publication guard is bypassed.

1. **Readiness:** `GET /health` and `GET /books` (the fixture is listed).
2. **Audio setup, per text entry:**
   - `GET /books/:label/outputs` returns the audio output identity, `signature` and
     `contentHash`;
   - `POST /books/:label/tts/upload-one` (multipart: `textId`, `language`, `voiceSlot`,
     `audio`, `baseline`) returns 201.
3. **Subscribe:** `GET /books/:label/stages/status` with `Accept: text/event-stream`,
   then record every `task` frame.
4. **Submit:** `POST /books/:label/prepare-export?format=adt` (empty body), which
   returns 200 `{status:"submitted", taskId}`.
5. **Probe while it runs:** every 250 ms, without waiting for earlier probes to answer
   (at most 64 outstanding), send `GET /health`, `GET /books` or
   `GET /books/:label/tasks` in rotation. Every 8th probe is a `GET /books/:label/export-adt`
   busy probe. Each request uses a fresh TCP connection.
6. **Terminal state:** poll `GET /books/:label/tasks` every 500 ms until the task leaves
   `running`.
7. **Download:** `GET /books/:label/export-adt`.
8. **Prior output:** take digests of the book's `adt/` before step 4 and after step 6.
9. **Memory:** sample the server's RSS with `ps` every 250 ms, and record
   `/usr/bin/time -l` maximum resident set size for the whole process.

## Measurement: three iterations, one run

- **Command:** `ADT_1209_SERVER_ENTRY=tsc node scripts/verification/export-responsiveness-1209/run.mjs measure <out-dir> --isolated-window-confirmed --iterations 3`.
  This is the relocated path. The measured run used the identical harness logic from a
  local working directory; see [Reproduction](#reproduction).
- **Result:** exit 0, from 2026-12-29T10:06:58.660Z to 10:07:12.352Z.
- **Per iteration:**
  - a fresh copy of the snapshot;
  - a fresh API process with `NODE_ENV=production`, a disposable `HOME` and copied
    config;
  - 4 warm-up GETs;
  - one export.
- **Machine:** an ordinary desktop session with other interactive applications open,
  each under 6 % CPU. Load averages (1/5/15 min) were 1.49/1.61/2.39 before the run and
  1.50/1.60/2.38 after it. The raw load and process logs are kept locally and not
  published.

| Measure | iter 1 | iter 2 | iter 3 |
|---|---|---|---|
| Submission: `POST prepare-export` to response headers | 933.1 ms (200 `submitted`) | 937.7 ms | 947.7 ms |
| SSE `task-start` received (client ms after submit) | 937.0 | 940.8 | 950.9 |
| Terminal state (`GET /tasks`) | `completed`, 0 warnings, no error | same | same |
| SSE `task-complete` received (client ms) | 2,026.1 | 1,955.3 | 1,970.2 |
| `task-progress` frames | 0 | 0 | 0 |
| Server task duration (`completedAt − startedAt`) | 1,988 ms | 1,917 ms | 1,933 ms |
| Client-observed terminal state | 2,026.8 ms | 1,955.9 ms | 1,970.8 ms |
| Reads sent before completion: n, p50, max, ≥ 1 s | 7, 443.3, 763.1 ms, 0 | 7, 442.5, 700.7 ms, 0 | 7, 456.3, 709.3 ms, 0 |
| Probe errors / skipped | 0 / 0 | 0 / 0 | 0 / 0 |
| Busy probes answered while the export held admission | 0 | 0 (none sent) | 0 (none sent) |
| Idle RSS after start (`ps`, KiB) | 314,352 (307.0 MiB) | 314,400 (307.0 MiB) | 317,088 (309.7 MiB) |
| Peak sampled RSS during export (`ps`, KiB) | 481,504 (470.2 MiB) | 460,928 (450.1 MiB) | 467,456 (456.5 MiB) |
| `/usr/bin/time -l` max RSS, whole process (bytes) | 645,627,904 (615.7 MiB) | 570,114,048 (543.7 MiB) | 588,939,264 (561.7 MiB) |
| `adt/` digest before | `49452b9e…85fc` | same | same |
| `adt/` digest after (305 files, 15,312,557 bytes each) | `c270792b…f5764` | `6f1a89be…150cd` | `6b86a587…5b1df` |
| Download after | 200, 9,634,608 B | 200, 9,634,610 B | 200, 9,634,599 B |

### Observations

1. **Submission waits for the export's synchronous work.** The response took
   933–948 ms, and `task-start` arrived within 3–4 ms of it. The response was written
   only when the event loop first became free. This matches #1086's analysis:
   `submitTask` starts the executor in a microtask under `withBookWriter`, before the
   route's response is written.
2. **Concurrent reads queue behind the export.** Reads sent during the export were
   answered in two clusters:
   - about 950–966 ms, together with the submission response;
   - about 1,956–2,073 ms, together with `task-complete`.

   A `/health` probe sent at about 759 ms waited 192–207 ms. A `/tasks` probe sent at
   about 1,263 ms waited 694–763 ms. Every wait was under 1 s on this fixture. The
   clustering is consistent with event-loop blocking; it does not establish latency for
   larger books.
3. **No measured `409 BOOK_BUSY`.** The busy probe fired about every 2 s, and the
   exports lasted about 2 s.
   - Iteration 1's only busy probe was sent 6 ms before `task-complete` and was answered
     200 after completion.
   - A request sent before completion can be dequeued after it, so that 200 is **not**
     evidence that a download was served while the export held admission.
   - Iterations 2 and 3 sent no busy probe.
4. **No progress events.** Every iteration produced only `task-start` and
   `task-complete`. The `prepare-export` executor ignores its progress emitter, and
   `packageAdtWeb` falls back to `nullProgress`.
5. **Prior output.** Each export started from the snapshot's previous output and, on
   success, replaced it with a complete output. The after-digests differ between
   iterations; the bytes were not compared. **No failure or cancel case was exercised,**
   so this record says nothing about retaining the previous output on failure or
   cancel. `prepare-export` has no cancel API.
6. **Memory.** The sampled peaks are coarse (7–9 samples per export). The whole-process
   maximum includes startup, the export and the download.
7. **Client timing jitter.** The harness samples RSS with a synchronous `ps` call in its
   own process, which can add tens of milliseconds of scheduling jitter to
   client-observed timings.
8. **Preview `package-adt`** follows the same submit/microtask pattern by source reading.
   It was not measured.

### Functional smoke results (not performance evidence)

Three functional smokes ran before the measurement. The first, against the esbuild
bundle, failed with exit 13. The next two, on the tsc entry, passed. Each passing
smoke covered admission, 120 uploads, two exports, two downloads and status. In the
passing smokes:

- **Busy refusal exists.** Download probes dequeued while an export held admission got
  `409 BOOK_BUSY`.
- **A download also holds admission.** Probes sent during an export but dequeued after
  completion got 200. Later probes that overlapped that streaming download got 409
  because a download holds writer admission while it streams.
- **Attribution matters.** Of one smoke's ten 409 responses, four were download-versus-
  download refusals, not export refusals.
- **Output retention between exports:** each export started from the previous export's
  output, then replaced it.

## Reproduction

The harness is in `scripts/verification/export-responsiveness-1209/` (`lib.mjs`,
`seed-fixture.mjs`, `server.mjs`, `run.mjs`).

**It is a relocated artifact and was not re-executed after relocation.** Its measured
logic is unchanged. Only repository-path resolution and comments/metadata changed:

- **Paths:** both resolve to the same directories as in the measured layout. Disposable
  books and results go to the git-ignored `.local-docs/1209-export-evidence/`.
- **Text changes:** the refusal message and the fixture's metadata `reasoning` string
  were reworded.

**Platform:** macOS. The server is wrapped in BSD `/usr/bin/time -l`, and its PID is
found with `/usr/bin/pgrep -P`.

```sh
pnpm install --offline --frozen-lockfile && pnpm build
# Optional: observe the bundle startup failure (exits 13 immediately at 4718b2c4c).
# A disposable books directory and a free port keep it away from real data if it starts.
pnpm --filter @adt/api build:server && BOOKS_DIR="$(mktemp -d)" PORT=0 node apps/api/dist/api-server.mjs
# Seed into the default work directory, then run one functional smoke.
# The smoke uploads the silent audio, runs two exports and freezes the snapshot.
node scripts/verification/export-responsiveness-1209/seed-fixture.mjs .local-docs/1209-export-evidence/run/fixture-books
ADT_1209_SERVER_ENTRY=tsc node scripts/verification/export-responsiveness-1209/run.mjs smoke .local-docs/1209-export-evidence/run/smoke-1
# Only in a window cleared of other load:
ADT_1209_SERVER_ENTRY=tsc node scripts/verification/export-responsiveness-1209/run.mjs measure .local-docs/1209-export-evidence/run/measure-1 --isolated-window-confirmed --iterations 3
```

Behaviour to expect:

- `measure` refuses with exit 4 without `--isolated-window-confirmed`.
- Every output directory must not exist yet.
- Each server is stopped by SIGTERM to its own node PID.
- The spawned server gets a minimal environment, with only these variables:
  - `PATH` (the Node binary's directory plus `/usr/bin:/bin`);
  - `HOME`, set to a disposable directory under the run;
  - `TMPDIR`;
  - `NODE_ENV=production`;
  - `PROJECT_ROOT`, `BOOKS_DIR`, `PROMPTS_DIR`, `CONFIG_PATH`, `CONFIG_FOLDER_PATH`,
    `WEB_ASSETS_DIR` and `PORT`.

  No credentials are passed. The invoking shell's environment is not modified.
- `ADT_1209_SERVER_ENTRY=bundle` selects the esbuild bundle once the startup cycle is
  fixed. Run a new smoke with that entry before measuring with it.

## Not established

- The representative 100+ page book with audio (#1209 criterion 4).
- `POST prepare-export` < 1 s regardless of book size, and other requests < 1 s during
  a large export (criteria 1 and 2).
- Meaningful progress, or failure/cancel output retention (criterion 3).
- Any measured `409 BOOK_BUSY` latency.
- Preview `package-adt` responsiveness (criterion 5; source assessment only).
- Equivalence with Docker, the desktop app or the esbuild bundle.
- Closure of #1209 or any of its criteria.
