# PF-1 first-open / Library / status probe (#1208, archived #1162)

A harness that times the API's Library listing, first book detail open and
`step-status` over public HTTP. It runs against a **synthetic** book and separates
three things:

- the one-time legacy history capture,
- the cost repeated after every process restart,
- warm requests.

It also asserts that the not-yet-verified and busy states stay truthful.
Results and provenance: [`docs/verification/issue-1208-first-open-baseline.md`](../../../docs/verification/issue-1208-first-open-baseline.md).

The four `.mjs` files are kept byte-identical to the revision used for that
baseline. Their SHA-256 values are listed in the verification document.

| File | Role |
|---|---|
| `fixture.mjs` | Builds one synthetic book through the built `@adt/storage` API. With `--legacy true` (the default) it then removes every history-evidence object, so the DB matches a schema-14 book that predates tracking, using the same recipe as `packages/storage/src/__tests__/history-legacy-open.test.ts`. The CLI also writes `<out>.manifest.json` with a tree digest. |
| `run.mjs` | Orchestrator. It starts one API process per phase and records the results in `report.json`. Scenarios: `lifecycle` (first-ever process, then restart), `attribution` (which request persists the capture), and `semantics` (asserted checks). |
| `probe-preload.mjs` | Harness-only `node --import` preload in the spawned API process. Over IPC it reports server request time, event-loop delay, process CPU, memory and block-I/O counters. Production source is not instrumented. |
| `helpers.mjs` | Separate processes for the semantics checks: one holds the cross-process writer lease, one makes an external same-version rewrite. |

## Stale header note

The header comment at the top of `run.mjs` still says it runs the bundled server
`apps/api/dist/api-server.mjs`. That is out of date: the actual default
(`--server apps/api/dist/index.js`, explained in a comment lower in the file) is
the **tsc build output**, and every recorded receipt names that entry.
When the esbuild bundle was started offline without the Dockerfile's online npm
install of its external packages, it exited with code 13 (an unsettled top-level
await during pipeline initialization). The cause was not investigated. The file
is left unedited so its measured hash still applies.

Two other terms in the headers and messages are left as written. "C12A" is a
work-tracking label for this #1208 evidence slice. "Granted by the coordinator"
means only that whoever runs `--mode measure` has reserved the host for the run
and confirms it with `--window-granted true`.

## Prerequisites (source build)

You need Node 22.19+ (the baseline used 22.23.2) and pnpm (10.32.1). No API keys,
provider, network service or real book is used. Build from the repository root:

```bash
pnpm install --frozen-lockfile
pnpm tsc --build          # produces packages/*/dist and apps/api/dist
```

The probe reads the repository's `config.yaml` (copying it into the output
directory), and its `prompts/` and `config/` directories (read only). All book
data, logs and reports go under the output directory you pass in.

## Reproduce

Use fresh, empty, disposable directories, for example under the system temp
directory. Both scripts refuse a non-empty output directory.

```bash
T=$(mktemp -d)

# Functional check (small default fixture, one warm sample; timings are not a benchmark):
node scripts/probes/pf1-first-open/run.mjs --out "$T/smoke"

# Baseline shape: build the fixtures once, then measure each one.
node scripts/probes/pf1-first-open/fixture.mjs --out "$T/w-small" --pages 12 --sections 3 --history 1
node scripts/probes/pf1-first-open/fixture.mjs --out "$T/w-large" --pages 120 --sections 4 --history 3
node scripts/probes/pf1-first-open/run.mjs --mode measure --window-granted true \
  --template "$T/w-small" --samples 10 --repeats 5 --out "$T/m-small"
node scripts/probes/pf1-first-open/run.mjs --mode measure --window-granted true \
  --template "$T/w-large" --samples 10 --repeats 5 --out "$T/m-large"
```

### Options

`run.mjs`:

| Option | Default | Meaning |
|---|---|---|
| `--out` | (required) | Empty or new output directory. |
| `--mode` | `smoke` | `smoke` or `measure`. |
| `--window-granted` | `false` | Must be `true` for `measure`. It records that the host was reserved for the run. |
| `--template` | none | Reuse a pre-built fixture directory. Its digest is checked against `<dir>.manifest.json`. |
| `--pages`, `--sections`, `--history` | `12`, `3`, `1` | Only used when `--template` is not given. |
| `--samples` | `1` | Warm samples per process. |
| `--repeats` | `1` | Fresh-duplicate lifecycle repeats. |
| `--server` | `apps/api/dist/index.js` | Server entry, relative to the repository. |

`fixture.mjs`: `--out` (required, empty), `--label` (`pf1`), `--pages`, `--sections`, `--history`, and `--legacy` (`true`).

Notes:

- Every option takes a value; booleans are given as `true` or `false`.
- `run.mjs` always uses the book label `pf1`, so build fixtures with the default label.
- The exit code is 0 when every asserted semantics check passes, and 1 otherwise.
- A regenerated fixture is **not** byte-identical to the measured one: IDs and timestamps differ. Use `--template` to compare runs on the same bytes.

## Limits

- The book is synthetic: no PDF, images, media, package or translations. Every pipeline step is marked complete.
- Only one book is listed in the Library.
- Requests are scripted calls, not a browser journey.
- SQL and row read counts are not available.
- Server time includes routing and serialization.
- The full list is written into each `report.json`.
