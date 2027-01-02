# Issue #1208 (PF-1, archived #1162): first-open, Library and status baseline on synthetic fixtures

This is one descriptive baseline. It ran on a single macOS host, used two **synthetic** books, and
exercised the **source-built tsc server**. It is not packaged-production, representative-book,
cross-platform or before/after evidence.

- **#1208's representative-book acceptance is UNFULFILLED.**
- No performance budget is proposed or met.
- No optimization was made, and production source is unchanged.
- This evidence does not close #1208 or any of its workstreams.

## What was measured

All requests went over public HTTP, using the harness in
[`scripts/probes/pf1-first-open/`](../../scripts/probes/pf1-first-open/README.md).
Each API process was started with a harness-only preload; production code was not instrumented.
Two source facts shape the scenarios:

- **One-time legacy history capture.** `initHistoryEvidence` → `captureLegacyHistory`
  (`packages/storage/src/history-schema.ts`, `history-evidence.ts`) runs in the first `openBookDb` of a
  book that predates history tracking. It persists `history_legacy_capture=1` in the book database.
- **Per-process Storyboard read model.** The memo lives in `apps/api/src/services/storyboard-read-model.ts`.
  After each process start the Library only peeks at it, so the card reports Not yet verified
  (`storyboardVerificationPending`) until a full read such as `GET /books/:label` builds it.

Scenarios. Each one used a fresh duplicate of the same fixture, digest-checked on every copy.

| Scenario | What it does |
|---|---|
| `lifecycle` | **First-ever process:** process start → ready, cold `GET /api/books`, first `GET /api/books/pf1`, first `step-status`, then 10 × (warm Library, warm `step-status`, warm detail). The book directory is kept, then a **restart process** runs the same sequence. The capture is counted from the database between processes, never while an API process holds the book. |
| `attribution` | Database marker and history-witness counts after: start-only, then a cold Library only, then the next process's first detail. |
| `semantics` | The six asserted checks listed under [Results](#results). |

## Provenance

| Item | Value |
|---|---|
| Source | `4718b2c4c520fbac38ffeffe4e5a4d0815dafd3a` (no tracked changes; harness untracked at measurement time) |
| Build | `pnpm install --offline --frozen-lockfile`, then `pnpm tsc --build`. Server entry: `apps/api/dist/index.js`, **tsc output, not the packaged esbuild/Electron bundle**. |
| Server entry SHA-256 (two-line import shim; the dist-tree digest below anchors the implementation) | `e0498e500e4f02c8f8009faa38883d74cb4377d6d71603cc8de97406913e3a4a` |
| `apps/api/dist` tree | `c21a75820c56d74fd46d19625142ffc9f93dece2744a6d4cbd86e1a9b05bf4ef` |
| `packages/types/dist` tree | `bf5d7ba9d799f7e5eea700482b451453a8e1ac1255dbdbfd87cdab7bbc3e7b3d` |
| `packages/storage/dist` tree | `882080b3b6737cc5a29c6634ac20e3ca383c2decfc45779df06d471ecd355630` |
| `packages/pipeline/dist` tree | `7ca58343c5dd3604abcfc5ded598907ff020525c8ecef4af5724c0e512306da5` |
| `packages/llm/dist` tree | `c476545b10d2cf4bc3c3e39a3cdf2bd8c96c43af6f5070b090b69ba482d2ecc0` |
| `packages/pdf/dist` tree | `5af6a130243357182354e1731c74849784f2e304768103a8c9415199178d7898` |
| `packages/agents/dist` tree | `6ffae89d2ff53c5b8249dfdbdcb0440e809461b8c7cba084ad5e230c2631fdc9` |
| WASM in `apps/api/dist` | `node-sqlite3-wasm.wasm` `d2cf6a00b8b0a8ca044d428f1b51193f283bf8af2c34fe4c0f59c174f1e85889`; `mupdf-wasm.wasm` `931bc5fd7bda904582289e4f1428d0c89d95a90d2bba0be99a773cdbb446e027`; `index_bg.wasm` `22bf6e9f9a100d972da0411a69c5ba504367fc1fa87b3b64e3f35e53926d2d70` |
| `config.yaml` | `0f6ef9beca6289364b7ef7785c61e0c9610699e111cfcf6477115f570c1955df` (identical to the source revision) |
| Reader assets | Not involved: the fixture has no packaged ADT, so `previewStatus` stays `incomplete` and package-ownership proof is not exercised. |
| Runtime | Node v22.23.2, pnpm 10.32.1, V8 12.4.254.21-node.56, node-sqlite3-wasm 0.8.53 |
| Host | macOS 26.6.2 (25G83), darwin 25.6.0 arm64, Apple M2 Pro, 12 logical CPUs, 32 GiB, AC power |
| Harness SHA-256 | `run.mjs` `bf626556d9111a8fe4b243c08d131b665a527bfa12aaab9d08ce7133da252e19`; `fixture.mjs` `63a9b1c1766543686678975a3ca723e8ce9c6c6fd2ad9cf640759280dfe0b1e6`; `probe-preload.mjs` `d78d3c53cd10d8e6e3ef95cea4e41904e2bcb432aaf0a9a82bc6ea2ba8a8262f`; `helpers.mjs` `8f22ad6ed6e52568586f1b29a4e20feccf4102ff53e259640208a09e7271de67` (the files in this change are byte-identical) |
| Raw run records (kept privately, not published) | small `report.json` `79fbfaedb5946063f2bbaf8eecefbefaab5bd9338352361387f2549e7aca7d4e`; large `report.json` `b93afe7fa43e17d38c0dfae77afc9c37d26b2cbb653718f6971d3efaafc2730b`; measured fixture archive `c95e4fa017038a95ff3a3f35831d5f81a0a9ce9e46bb07205753f45871e549eb` |

Both fixtures are **synthetic** legacy schema-14 books with no history objects. `fixture.mjs` built
them immediately before the run:

| Fixture | Pages × sections | Superseded versions per page | `node_data` rows | DB size | Fixture tree SHA-256 |
|---|---|---|---|---|---|
| small | 12 × 3 | 1 | 61 | 196,608 B | `ff639dd0e94353a5edb0ccd4f2ea7a5a8edf69d690f67d20dcfa5c8b7ee882c5` |
| large | 120 × 4 | 3 | 1,081 | 2,002,944 B | `e9e6f66b6f5dae27ad1a601131edcb6c3ff5df42558546651525a8e6342e5d20` |

Regenerating the fixtures with the same parameters yields **different bytes** (generated IDs and
timestamps), so the digests above identify the measured fixtures only. Every pipeline step is marked
complete without quiz, glossary or speech content, and page images are 18–20 byte placeholders.

### Runs

- The measured runs used the commands in the [README](../../scripts/probes/pf1-first-open/README.md#reproduce):
  `--mode measure --window-granted true --samples 10 --repeats 5`, with `--template` set to each fixture.
- On 2026-12-29 the small run ran 09:00:37–09:01:02Z and the large run 09:01:07–09:01:43Z. Both
  exited 0 with `PASS (functional)`.
- Earlier functional smoke runs on 12- and 4-page fixtures also exited 0. Those used earlier revisions
  of `run.mjs` and `fixture.mjs`; their timings are not part of this baseline.
- **Nothing was re-run for this documentation change.**

### Host load (qualification)

- A 5-second sampler recorded a 1-minute load average of **1.54–2.17** throughout the run. That is
  above the 1.5 the run had targeted.
- fseventsd reached about one core, and Spotlight indexing processes reached 11–18%. Before the run
  the sampler also recorded other desktop processes at 17–42% of one core.
- File churn from the harness itself is a plausible contributor, not an isolated cause. The
  short-lived node processes were not attributed individually before they exited.
- Five-second sampling misses short spikes, and stable medians do not establish that there was no
  interference.
- **Treat these figures as qualified, descriptive observations on a shared desktop host, not as
  isolated-hardware timings.**

## Results

Values are derived from the raw `report.json` summaries and rounded to 0.1 ms; "client" is wall time
measured by the harness.

- **Order statistics, no interpolation.** Cold rows have **n = 5** (one per fresh-duplicate repeat),
  so their p95 is the maximum. Warm rows have **n = 50** (5 × 10), and their median is the 26th value.
- **Server time** comes from Node's http diagnostics channels (request start to response finish). It
  includes routing and serialization, and is not isolated handler time. Per-group median client-minus-server gaps were 1.5–1.7 ms; two first-ever cold Library requests had gaps of 15–16 ms.

Client time, median (p95), in ms:

| Measurement | small first-ever | small restart | large first-ever | large restart |
|---|---|---|---|---|
| process start → ready | 634.0 (738.0) | 635.1 (638.4) | 633.2 (642.9) | 627.0 (635.6) |
| cold Library `GET /api/books` | **160.2 (171.8)**, first-ever includes capture | 52.8 (58.3) | **329.0 (346.7)**, first-ever includes capture | **53.5 (54.9)** |
| first detail `GET /api/books/pf1` | 69.4 (73.9) | 73.8 (75.6) | 275.5 (275.8) | **284.7 (289.1)** |
| first `step-status` | 49.2 (50.5) | 50.3 (53.9) | 131.0 (134.3) | 131.4 (132.7) |
| warm Library | 34.9 (37.3) | 34.9 (37.0) | 32.4 (35.3) | 31.4 (34.5) |
| warm `step-status` | 47.9 (50.4) | 47.5 (49.8) | 123.6 (129.4) | 122.3 (127.2) |
| warm detail | 33.5 (35.9) | 33.7 (37.4) | 29.4 (33.7) | **29.7 (32.0)** |

- **Response bytes:** Library 584–599, detail 758–759, `step-status` about 4.8 KB (small) and about 30.3 KB (large).
- **CPU:** user + system for the **whole process** over each request window, including helper threads.
  It is not per-request handler CPU and can exceed wall time. Medians:
  - cold Library with capture: 334.6 ms (small) and 640.2 ms (large);
  - cold Library after restart: 129.1 ms and 129.9 ms;
  - first detail after restart: 185.2 ms and 639.0 ms.
- **Event-loop delay:** 1 ms resolution, sampled by the preload. Sampled maxima often approach request
  duration, which is consistent with substantial synchronous work but is not a handler-time
  measurement. Some rows have **no** event-loop sample (count 0) and report a maximum of 0:
  - 7 of 330 rows in the small run and 5 of 330 in the large run;
  - one of these was a 276 ms large first-detail request;
  - a zero there means "not sampled", not "no blocking"; it contaminates minima, while medians and p95 are unaffected.
- **Memory:**
  - Process-lifetime maxRSS was about 302 MB (small) and 369 MB (large). These are decimal MB and maxima, not medians.
  - Heap retained after a forced GC at the end of each process was about 73 MB in both fixtures and both
    phases. That figure is **V8 `heapUsed` only**: it excludes external memory (43–53 MiB, approximately 45–55 decimal MB, in those
    rows) and other native or WASM allocations, so it does not isolate the memory held by the model.
- **Logical history capture:**
  - Every repeat captured exactly once: **48** witnesses (small) and **960** (large, 120 pages × (4
    sectioning + 4 rendering) versions).
  - Restarts added **0** in all 10 runs.
  - Attribution: start-only added 0, the first cold Library persisted the full capture, and the next
    process's first detail added nothing.
- **Semantics:** all six asserted checks passed on both fixtures. The outcomes below describe the recorded responses; the busy-route assertion requires at least one of detail or `step-status` to return busy, and the busy-card assertion checks that it no longer reports verified. The recorded responses satisfy the stronger outcomes listed here:
  1. A cold Library reports verification pending and no Storyboard stage.
  2. The first detail open returns 200 with Storyboard established.
  3. A warm Library reuses the verified model of the unchanged book.
  4. An external same-version rewrite (made by a separate process under the writer lease) sends the
     card back to verification pending.
  5. While another process holds the writer lease, the Library keeps the book listed as
     `readUnavailable: book-busy` without inventing verified state.
  6. While the lease is held, detail and `step-status` return 409 `BOOK_BUSY`.

  Two further outcomes are recorded and not asserted: the detail after the external rewrite (200;
  Storyboard remained in `completedStages`), and the detail after the lease is released (200).

## Reading

These observations are descriptive and apply only to this host and these synthetic books.

1. **Where the capture lands.** In these fixtures the one-time history capture happens on the
   **first cold Library**, not at startup and not on the first detail open. The large fixture's cold
   Library took 329.0 ms in the first-ever process and 53.5 ms after a restart (160.2 and 52.8 ms
   small). That difference is **not an isolated capture cost**: the first open also establishes
   project identity, adjusts the schema, creates history tables and triggers, and commits writes, with
   possible cold JIT and GC effects. The capture did not repeat after any measured restart.
2. **First detail after restart.** It took **284.7 ms** in the large fixture against **29.7 ms**
   warm (73.8 against 33.7 ms small). That figure combines the read-model/proof work with other
   per-process cold effects, and these records do not separate them, so the value **does not isolate
   the proof cost**. The restart Library stayed near 53 ms because it reports Not yet verified
   rather than doing that work.
3. **`step-status`.** Warm stayed close to first in the large fixture (122.3 against 131.4 ms).
   The timings alone do not establish which work was memoized.
4. **Warm detail.** The warm detail medians were 29–34 ms in both fixtures. That does not establish
   a universal floor or independence from book size, and the cause was not investigated.
5. **No comparisons.** Nothing here is compared with an earlier develop build or with the
   historical reviewer figures in #1162 and #1208. Those come from different builds, hosts and real
   books, so no ratios are claimed.

## Not measured / limits

- Not covered: representative or real books; a packaged production bundle; the Electron utility
  process; Docker; Windows, Linux or WSL; a real reboot; a multi-book Library; a browser journey.
- **Packaged server:** the esbuild server bundle `apps/api/dist/api-server.mjs` was not exercised. Run
  offline without the Dockerfile's online npm install of its externals, it exited with code 13 (an
  unsettled top-level await in pipeline initialization). The cause was not investigated, and no
  conclusion about the Docker image is drawn.
- **Unavailable without production instrumentation:** logical SQL or row reads, and Storyboard
  model-build counts. Block-I/O counters were 0; they do not measure logical reads, do not establish
  that no I/O occurred, and need not count page-cache hits.
- **Instrumentation:** the preload adds unquantified overhead.
- **Request counts:** these are the harness's scripted calls only.
- No budget is set, and no before/after or candidate comparison exists. A later optimization needs
  its own matched runs on the same fixture bytes and build provenance, plus the representative books
  that #1208 requires.
