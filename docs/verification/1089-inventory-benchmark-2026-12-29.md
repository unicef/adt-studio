# Issue #1089: matched packaging benchmark of the inventory-reuse fix (2026-12-29)

This records a matched before/after measurement of commit `15fc0bd4` ("reuse image inventory within each build") and the harness that produced it. It is evidence only: no production or test code changes.

**Status of #1089 acceptance**
- **Bounded inventory calls:** already covered by the merged 24-page regression. This document adds a 120-page count.
- **Unchanged output for shared images:** shown on a synthetic reflowable fixture only.
- **About 2 minutes faster on a 100+ page book:** **not met on this fixture, and not closed.** The measured gain was about 37 s per build.

A representative real book and the fixed layout were not measured, so the issue stays open. Nothing here bears on #1208 or #1209.

## Sources and environment

| Item | Value |
|---|---|
| Pre | `d8013193a73f83c2b5572009ed8c80c2c244b568` (parent of the fix), `packages/pipeline/src/packaging/web.ts` blob `8e2d0aaa2142bb674b2161c2c7cc9c6124a04e35` |
| Post | `15fc0bd4b61064ff119a08d99646969dc07c4e40`, `web.ts` blob `776138c0a581a09231f0864e52882a209a9314b1` |
| Isolation | `git diff --stat pre post` touches 3 files; `web.ts` is the only production file. The other two are tests. |
| OS / hardware | macOS 26.6.2 (25G83), arm64, Apple M2 Pro, 12 cores, 32 GiB, AC power, no thermal or performance warning |
| Runtime | Node v22.23.2 (enforced by the timing script), pnpm 10.32.1 |
| Lockfile | `pnpm-lock.yaml` sha256 `5bfb9e57a630d6dc44654d660854066aa40ceb08fa07847039669d265d000b59`, identical in both checkouts |
| Dependencies (both sides) | node-sqlite3-wasm 0.8.53, playwright 1.58.2 (Chromium 145.0.7632.6), jsdom 27.4.0, axe-core 4.11.1, tailwindcss 4.1.18, @tailwindcss/postcss 4.2.4, postcss 8.5.6, esbuild 0.25.12, htmlparser2 10.1.0, hono 4.12.25, typescript 5.9.3 |
| Reader assets | Built in each checkout from its own source with `pnpm build`. `assets/adt` has 112 files on each side, and the sorted per-file sha256 lists are byte-identical (list sha256 `a28c7b9b8d15dc877c0b8e643eb59c07870d61f0a588071de646da72ffb04df0`). |

## Fixture: synthetic, not representative

`make-fixture.mjs` writes the fixture through the real `@adt/storage` API of the pre checkout; the storage package is identical in pre and post. It is modelled on the 24-page shared-owner regression in `package-web.test.ts`.

- **Size:** 120 pages with 2 sections each (240 sections), reflowable (default `two_column`).
- **Images per page:** a page image plus 2 own images, each a 160x120 PNG with deterministic noise. That gives 364 images in total.
- **Shared images:**
  - `pg001_im_logo`, informative, appears on every page.
  - `pg001_im_ornament`, decorative, appears on every page.
  - `pg002_im_icon`, appears on every third page.
  - `pg001_im_fallback`, has no owner caption and only a local caption on page 120.
  - Every fifth page also has a stale local logo caption that must lose to the owner's caption.
- **Oracle:** `syn1089.expected.json` gives the expected alt or decorative state of every `<img>`.

The measured fixture had these hashes:

| File | sha256 |
|---|---|
| per-file list (365 files) | `681b6bfd6cd99c203190c71cc38ef847c6b54863aeb880c565023893a8c43df7` |
| image-only subset of that list (364 lines) | `75fa799999c3ae0459d2b4d737032da6e5c06042bd240d31e25b7bd3e0bcc784` |
| `syn1089.db` | `af3d5cd9ec77dc4ffa19e34da4c8b3097a2bed3553e4a3be6061500e2578c0fd` |
| `syn1089.expected.json` | `112af00fc66fcfaeaf999549e754677074086c25a98fee731d5fb09460b1d165` |
| `syn1089.manifest.json` | `45e17a86d5d0f2372ba0af93a40e7db511178222638eb384de6f5a59491d476d` |

**Reproducibility limits:**
- A regenerated `syn1089.db` is not expected to match byte for byte. SQLite page layout and stored row metadata are not promised to be stable, and the book's generated identifiers differ per run.
- `syn1089.manifest.json` embeds the generator checkout's absolute path, so its hash is machine-specific.
- The image subset and the oracle are deterministic in principle. Regenerating them has not been verified.

The measured fixture was never opened in place. Every run used a fresh copy, and its per-file hashes were identical before and after the campaign.

## Harness: measured and published

The harness lives in `scripts/benchmarks/1089-inventory/`. It imports only the built `dist` of the checkout given with `--wt`, and runs with that checkout as cwd, so `config.yaml`, `prompts/` and `config/` come from the same source.

| File | Measured sha256 | Published |
|---|---|---|
| `common.mjs` | `b7b17aeac66d7170623ffb5555d5ef316d42a5d40dfd79f1e19de845421c0f94` | byte-identical |
| `make-fixture.mjs` | `8726d2978445d7afc0851fe4cb4f3c342ed3e3f6badd7fec62122545e37fc7a5` | byte-identical |
| `run-build.mjs` | `0b020a3ee856d8be0b0555b20d58bd38f0ec18978ff4085e97e40d8b90c06535` | byte-identical |
| `compare-outputs.mjs` | `536120d66763c236f821d00d23132d97a65a4a19a36de5b5f25db222c55eaef8` | byte-identical |
| `summarize.mjs` | `07de30dac6e0e59956a83f96bc7001ebead1a99aa666a9ff1ff854eb7b556bc0` | byte-identical |
| `run-matched.sh` | `c538f22c0347ef6cae3bf431b2bc7383aa17345ead6a2027c874c3a7bbd4856a` | `11f153f3b1d9da260635558dd42d7b7e82821edc5d127359817e9d9552c2e93e`: **portability edit; this variant has not been executed** |

**`run-matched.sh` portability delta.** The measured script hard-coded the two checkout paths. The published one reads them from the `PRE` and `POST` environment variables and fails if either is unset. Two header comments changed with it:
- The header comment that began "only inside an allocated isolated timing window" now says "Run only on an otherwise idle machine".
- The `Env:` comment now documents `PRE` and `POST`.

Everything else is unchanged:
- the exact-HEAD and clean-tree guards;
- the `node -v == v22.23.2` guard;
- the refusal to reuse `OUT`;
- the fixture hash before and after;
- the environment capture with `uname -srm`;
- the ABBA order, the warm runs, the summary and the comparisons.

Modes and measurement:
- `direct` calls `packageAdtWeb()` with the options `runPackaging()` passes. It omits the accessibility audit and `prepareSectioningRun`.
- `route` sends `POST /books/:label/package-adt` to `createPackageRoutes()` with no task service, so the request runs synchronously. It covers the cache check, the build, the accessibility audit and publication.
- `wallMs` is `performance.now()` around the build call (direct) or the request (route). Both exclude node startup, module import, fixture copy and cleanup.
- CPU and peak RSS are those of the node process only.
- `--count` wraps storage in a Proxy and attributes storage calls to `buildImageInventory` by stack inspection. It runs only in separate untimed runs; timed runs never pass it.

## Results

### Operation counts (separate, untimed `--count` runs, direct mode, 120-page fixture)

| | Pre | Post |
|---|---|---|
| `buildImageInventory` executions | 364 (= 4 + 120 pages + 240 sections) | 4 |
| `getLatestNodeData` inside the inventory | 218,163 | 1,803 |
| `getImageMeta` inside the inventory | 88,572 | 732 |
| total `web-rendering` / `page-sectioning` / `fixed-layout-sectioning` reads | 44,761 / 89,640 / 89,280 | 1,561 / 3,240 / 2,880 |

Of the 4 remaining executions, 1 is the harness's own pre-hash, which mirrors `runPackaging`.

### Timing campaign

The campaign used `ROUNDS=5` with interleaved ABBA order. It made 44 node runs: per mode, 5 rounds × 4 cold runs plus 2 warm processes. All 44 exited 0, and every run recorded Node v22.23.2. Cold cells have n=10. Warm cells have n=3, all from one process per cell (`--repeat 4`, with the first iteration dropped).

| Mode, kind | Pre median (min–max), ms | Post median (min–max), ms | Median difference |
|---|---|---|---|
| direct, cold | 39,223 (39,000–39,966) | 2,474.5 (2,381–2,516) | −36.7 s |
| direct, warm | 39,550 (39,071–39,584) | 2,242 (2,206–2,274) | −37.3 s |
| route, cold | 107,850 (107,402–109,494) | 70,881.5 (70,465–71,124) | −37.0 s (−34 %) |
| route, warm | 107,109 (106,243–107,239) | 69,979 (69,706–70,569) | −37.1 s |

Node-process CPU and peak RSS (medians, pre → post):

| Cell | CPU user (ms) | Peak RSS (MiB) |
|---|---|---|
| cold direct | 13,828 → 2,140.5 | 432 → 352 |
| cold route | 26,440 → 14,836.5 | 1,140 → 1,049 |
| warm direct | 13,224 → 1,291 | 535 → 438 |
| warm route | 24,892 → 12,688 | 1,489 → 1,913 |

The warm RSS values are process-lifetime peaks across 4 in-process iterations, so I make no memory claim from them.

External `/usr/bin/time -l` results for cold runs (medians, pre → post):

| Mode | Real | User CPU | Sys CPU |
|---|---|---|---|
| direct | 39.68 → 2.92 s | 14.28 → 2.58 s | 27.33 → 1.59 s |
| route | 108.34 → 71.34 s | 95.72 → 84.30 s | 40.64 → 15.08 s |

External real and CPU times include startup and reaped child processes. External max RSS equals the node-internal peak, so it is the node process only. The system CPU figures are recorded as numbers only; they were not profiled and are not a diagnosis.

### Output equivalence (round 1 of each mode)

| Mode | Files per side | Raw byte-equal | Equal only after normalization | Other differences |
|---|---|---|---|---|
| direct | 546 | 542 | 4: `.build-owners`, `AGENTS.md`, `assets/config.json`, `assets/offline-preloader.js` | 0 |
| route | 549 | 543 | 6: the same 4 plus `.build-hash` and `.build-version` | 0 |

Section and image checks, in both modes:
- 240/240 sections pass the oracle.
- No `<img>` has a different (alt, role, aria-hidden) triple between pre and post.
- No stale caption text appears.

The oracle checks `alt` and `aria-hidden` only, not `role`. A negative control, with one mutated alt, fails as expected. The fixture per-file hashes were unchanged after the campaign.

Normalization rules (`compare-outputs.mjs`):
- **N1:** the raw bytes of every file are compared first. A file whose sha256 matches needs no normalization, whatever its type.
- **N2–N5** are applied only to files whose raw bytes differ. N2 and N3 apply globally to every such file, of any type (HTML, CSS, JS, JSON or other). A file counts as equal only if its normalized bytes match, and every such file is listed by name.
- **N2:** absolute book and books directory paths become placeholders.
- **N3:** each side's own 16-hex `bundleVersion` becomes a placeholder. It differs because the package input hash fingerprints web-asset mtimes, which differ between checkouts whose asset bytes are identical.
- **N4:** `.build-owners` `preloader` must equal that side's `offline-preloader.js` sha256. This is checked, then replaced.
- **N5:** `.build-hash` must be 64 hex characters prefixed by that side's `bundleVersion`. This is checked, then replaced.

## Limits and confounds

- **Background load: qualified desktop load, not an isolated machine.**
  - The 1-minute load at the start of each run was min 1.44, median 4.19, max 7.23 on 12 cores, partly from the campaign's own preceding run.
  - Ordinary desktop and editor activity was present throughout.
  - A process sample at about 09:13Z, under load 5.30 / 4.26 / 2.90, showed `fseventsd` at about 173 % CPU and Spotlight (`mds_stores` about 23 %, `mds` about 20 %), plus Finder. That is filesystem-event and indexing work, possibly caused by the campaign's own fixture copies and output writes.
  - Run-to-run spread was nevertheless small; see the min–max ranges above.
- **OS page cache was warm in every run.** Each build ran on a copy made just before it, and caches were not purged. "Cold" means a fresh node process only.
- **Warm cells are small** (n=3, one process each).
- **The browser audit is unproven.** Chromium was launchable, and route runs show substantial child-process CPU. However, the stored `accessibility-assessment` carries no marker that distinguishes a merged Chromium pass from the route's silent JSDOM-only fallback. Route timings are therefore not claimed to include the Chromium audit.
- **Coverage gaps.** Synthetic reflowable fixture only; no fixed layout and no representative book. The fixture has small HTML and 3–5 images per page. The issue's ≈130 s estimate came from a real 102-page book, so the real-book magnitude remains unmeasured.

## Reproduction protocol

These steps were not re-executed for this document. Use new, empty directories throughout; the scripts refuse to reuse `OUT` and work directories.

The protocol is **macOS and zsh specific, as measured**. `run-matched.sh` is a zsh script and calls `sw_vers`, `pmset`, `sysctl` and BSD `/usr/bin/time -l`. Other platforms need equivalent commands, which have not been tested.

First set `BENCH` to a new, empty, absolute directory outside any checkout, for example:
```sh
BENCH="$(mktemp -d "${TMPDIR:-/tmp}/adt-1089-bench.XXXXXX")"
```

1. **Isolated historical checkouts** (detached, never switch an existing checkout):
   ```sh
   git worktree add --detach "$BENCH/pre"  d8013193a73f83c2b5572009ed8c80c2c244b568
   git worktree add --detach "$BENCH/post" 15fc0bd4b61064ff119a08d99646969dc07c4e40
   ```
2. **Build each checkout from its own source** with Node v22.23.2 and pnpm 10.32.1:
   ```sh
   (cd "$BENCH/pre"  && pnpm install --frozen-lockfile && pnpm build)
   (cd "$BENCH/post" && pnpm install --frozen-lockfile && pnpm build)
   ```
3. **Verify the reader assets are byte-equivalent.** Never copy assets between checkouts.
   ```sh
   for s in pre post; do (cd "$BENCH/$s" && find assets/adt -type f | sort | xargs shasum -a 256) > "$BENCH/assets-$s.sha256"; done
   cmp "$BENCH/assets-pre.sha256" "$BENCH/assets-post.sha256"
   ```
4. **Set `B`** to the absolute path of `scripts/benchmarks/1089-inventory` in a current checkout. The historical checkouts do not contain it.
5. **Generate the fixture** (synthetic only; no provider calls and no real books):
   ```sh
   (cd "$BENCH/pre" && node "$B/make-fixture.mjs" --wt . --out "$BENCH/fixture-120" --pages 120)
   ```
6. **Count run, separate from timing:**
   ```sh
   for s in pre post; do (cd "$BENCH/$s" && node "$B/run-build.mjs" --wt . --template "$BENCH/fixture-120" --work "$BENCH/count-$s" --count > "$BENCH/count-$s.json"); done
   node "$B/compare-outputs.mjs" --a "$BENCH/count-pre/iter-01/syn1089/adt" --b "$BENCH/count-post/iter-01/syn1089/adt" --expected "$BENCH/fixture-120/syn1089.expected.json"
   ```
7. **Timing**, on an otherwise idle machine:
   ```sh
   PRE="$BENCH/pre" POST="$BENCH/post" FIXTURE="$BENCH/fixture-120" OUT="$BENCH/timing-$(date -u +%Y%m%dT%H%M%SZ)" ROUNDS=5 zsh "$B/run-matched.sh"
   ```
   Expect 44 node runs, which took about 52 min on the machine above. The script also writes `OUT/summary.json`.

   **`run-matched.sh` does not stop on failure, and its final exit status alone proves nothing.** It records each run's exit code and continues. A run is valid only if all of the following hold:
   - `OUT/exits.txt` holds 44 `exit=0` lines, one per planned run, plus `FIXTURE_UNCHANGED`, `compare-direct exit=0` and `compare-route exit=0`;
   - every `results[].status.ok` in every `OUT/*.json` run file is `true`;
   - `summarize.mjs` also throws if a run is not ok.

   Do not report a result unless all of these hold.

Generated outputs embed local absolute paths and process IDs:
- the `worktree` and `pid` fields in each `OUT/*.json`;
- the `a`/`b` paths in `compare-*.json`;
- the `ps` listing in `env.txt`;
- the `.err` files;
- `generatorWorktree` in `syn1089.manifest.json`.

Keep them local and sanitize them before sharing; they are never committed.

Output and work directories can exceed 2 GB. Remove only the specific directories you created.
