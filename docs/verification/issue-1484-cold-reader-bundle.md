# Issue #1484: first package request in a cold source checkout

## Defect

In a source checkout without prebuilt reader runtime bundles
(`assets/adt/base.bundle.{min,local}.js`), `POST /books/:label/package-adt`
fingerprinted the web assets directory (admission version and `preHash`) and
only then let `packageAdtWeb` → `buildJsBundle` run
`apps/adt-runtime/build.config.mjs`. The generated bundles changed the asset
fingerprint, so the final publication check refused the build's own output with
`409 PACKAGE_INPUTS_CHANGED`.

## Change

- `packages/pipeline/src/packaging/web.ts`: missing-bundle generation is
  extracted into the exported `prepareRuntimeBundles(webAssetsDir)`. It is a no-op
  when both bundles exist or when no build script exists. Concurrent callers for
  one resolved assets root share a single in-flight build, so none hashes a
  partially emitted bundle set. `buildJsBundle` still calls it, so direct
  `packageAdtWeb` callers keep their on-demand fallback.
- `apps/api/src/routes/package.ts`: the package POST awaits
  `prepareRuntimeBundles` after the cheap refusals (404, imported features, no
  rendering) and before `getPackagingCacheState`, so before both the admission
  version and `runPackaging`'s `preHash`. If the build fails, the route returns
  `500 Packaging failed: reader runtime build failed: …` before it submits
  anything.
- Unchanged: the asset fingerprint in `computePackagingInputHash`, the
  `expectedVersion` check, the final `validatePublication` drift refusal, the
  status endpoint (no build), the prebuilt fast path, and the existing
  no-build-script contract.

## Verification

Commands ran from the repository root after
`pnpm install --offline --frozen-lockfile` (pnpm 10.32.1; the lockfile was
unchanged) and `tsc --build packages/pipeline`. Test runs used
`vitest run --project api --maxWorkers=1 apps/api/src/routes/package-cold-runtime.test.ts`
unless noted.

The new test file uses a synthetic book and an isolated temp tree: `assets/adt`
plus a synthetic `apps/adt-runtime/build.config.mjs` that logs each run outside
the assets directory. It covers:

- the first and second inline POST: same version and `.build-hash`, unchanged package bytes, one build;
- the version captured at submission to the real `createTaskService` matching the executed result, with no second build;
- two books posted concurrently mid-build: one build, both 200, and no fingerprint read of the assets root while the build is held;
- a failing build returning 500 with the cause and keeping the prior package bytes;
- asset or config drift injected after the hash still refusing with 409 and keeping the prior package;
- prebuilt bundles: no build and no asset writes;
- no build script: no build and the same `409 PACKAGE_FILES_INCOMPLETE` as base;
- a direct `packageAdtWeb` caller still building the missing bundles.

In the concurrency case, the synthetic build writes both base bundles, then
waits for an explicit release file before it writes the activities bundle. The
test does three things in order:

1. It starts the second request only after both base bundles exist.
2. It waits until that request has passed its synchronous admission checks and reached runtime preparation.
3. It checks that the build is still held and that nothing fingerprinted the partial assets root.

It releases the gate in a `finally` block, so a failed assertion cannot leave a request waiting.

### Test results

| Check | Test file version | Result |
|---|---|---|
| Base sources (red) | before the `positionedText` fixture type fix and the gated concurrency fixture | 5 failed / 4 passed. Inline, concurrent and both drift cases failed with a first-POST `409 PACKAGE_INPUTS_CHANGED`. The TaskService case failed earlier, on `buildRuns()` 0 instead of 1 right after submission, before the task finished |
| Mutation: route preparation call removed | same earlier version, with the timed concurrency fixture | 5 failed (the same cases) |
| Mutation: in-flight sharing disabled, first attempt | earlier concurrency fixture; exact earlier test bytes were not retained | **survived** (9 passed): the concurrency case was not sensitive |
| Same mutation, timed fixture (400 ms pause) | earlier version | killed: concurrent case 409 `PACKAGE_INPUTS_CHANGED` |
| Same mutation, release-gated fixture | final | killed: concurrent case recorded 12 fingerprint reads of the held, partial assets root (expected none) |
| Final focused run | final | 9 passed |
| New test file, strict compile | final | exit 0 (temporary `tsconfig` that extends `apps/api/tsconfig.json` and includes only this test) |
| Owning suite `apps/api/src/routes/package.test.ts` | runtime as reviewed | 94 passed |
| `vitest run --project packages --maxWorkers=2 packages/pipeline/src/__tests__/package-web.test.ts` | runtime as reviewed | 162 passed |
| `tsc --build` | runtime as reviewed | exit 0 |

The runtime files were byte-identical to the reviewed candidate for every run
except the deliberate mutations. Each mutation was restored and its hash
checked.

### Real runtime build

The real `build.config.mjs` and esbuild ran through the route in Node via
`tsx`, against a temporary mirror of `assets/adt` (bundles absent) and
`apps/adt-runtime` (with its `node_modules` linked). The harness prints a JSON
observation and always exits 0, so its exit code is not assertion evidence. The
recorded JSON showed:

- Base sources: the first POST returned `409 PACKAGE_INPUTS_CHANGED`.
- Fix, inline: two POSTs returned 200 with the same version, and bundle mtimes did not change after the second.
- Fix, TaskService: the submitted version equalled the task result and the cached second POST.
- The checkout's own `assets/adt` listing was unchanged in every harness run.

Separately, some existing `package.test.ts` cases package against the
checkout's real `assets/adt`. The owning-suite run therefore built the bundles
that were naturally absent in this isolated checkout. They are gitignored, and
`tailwind_css.css` was rewritten with identical content. Later runs in this
checkout were warm for those cases. No bundle files were deleted.

## Limits

- Coordination is in-process only. Two API processes sharing one assets root are
  not coordinated (unchanged from before). The preview asset route's separate
  on-request build is also not coordinated with this one.
- With a `TaskService`, a runtime build failure is now a synchronous 500 from
  the POST rather than a failed task.
- A build script that exits successfully but leaves bundles missing: `buildJsBundle`
  retries during packaging. The request is refused, but no specific refusal is
  promised. It may be the file-completeness check (`PACKAGE_FILES_INCOMPLETE`)
  or the final input check (`PACKAGE_INPUTS_CHANGED`).
- Within one test, Vitest's module runner does not re-evaluate an already
  imported build script even with a cache-busting query. The tests are shaped so
  each script path is imported at most once; plain Node re-evaluates it as in
  production.
- No full suite was run. Preview asset routes were not changed.
