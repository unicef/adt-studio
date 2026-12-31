# SPEC-0011 C: the bounded Sectioning CLI uses committed prompts despite a stranded global prompt lock (2026-12-31)

This note records local evidence for one acceptance criterion of [#1367](https://github.com/unicef/adt-studio/issues/1367):
the "Caller parity / M11" row. That row says that, with a stranded global or book prompt lock, regular and bounded CLI
runs use valid committed inputs without migration or gate waits. The base is develop `7b0d65ffc`; the test was first written and run on `70845410b`. Only a test was added;
no production code changed.

## Which lock

- **Global root.** The global prompt gate (`withGlobalPromptWriter`) partitions its lock by physical directory. Its lock
  file is `<root>/.global-prompt-writer.json`, holding a strict `GlobalPromptWriterOwner` record.
  - The gate replaces a recorded owner only when it is this process's own unwound token, or when the shared
    process-ownership check proves the owner dead.
  - A foreign-host owner is never proven dead, so the gate refuses with `GLOBAL_PROMPTS_BUSY` and leaves the lock in place.
    That makes it a stranded lock that needs no live process.
  - The committed global selections the CLI reads live in its prompts directory, so the test puts the lock there.
- **Book root.** The book's prompt gate is the existing book-writer admission. The CLI holds that admission itself for the
  whole run. A stranded book lock is therefore governed by that admission, which the specification keeps: an unprovable
  owner refuses the run, and a provably dead owner is recovered by the existing rule. It cannot show whether prompt reads
  bypass a gate, so it is not tested here.

## Evidence

`packages/pipeline/src/__tests__/cli-stranded-prompt-lock.test.ts` drives the actual CLI entry point the same way as the
existing CLI prompt parity test. Only extraction admission, the DAG's stage set (Sectioning only) and the provider
transport are isolated. No paid provider is called and no real book is used.

The fixture:

- a committed global selection for the effective task model's variant, saved as a version plus `.current`;
- a legacy book edit of the template's literal include;
- a strict foreign-host owner record at the gate's lock path for that prompts directory.

What the test checks:

- **The lock is real.** Before and after the run, the gate itself refuses a mutation of that directory, never runs the
  operation, and leaves every file in the directory unchanged.
- **The run uses committed bytes.** The bounded run (page 2 of 2–7) completes, and its single provider call carries the
  task model, the committed global selection and the book edit.
- **Nothing changes.** Both prompt roots are byte-for-byte unchanged after the run, including the lock, the versions and
  `.current`. There is no admission residue and no prompt store or migration output.

Results:

- The new test passes 1/1 within its 30-second limit, on both bases. The limit is a hang guard, not a timing claim. On
  `7b0d65ffc` the run goes through that base's changed Sectioning signature and publication modules; this shows only that
  the test still passes there, not that those changes were exercised in any particular way.
- **Discrimination check** (on `70845410b`): a temporary change that makes the pipeline entry take the global prompt gate on its prompts
  directory fails the test with `GLOBAL_PROMPTS_BUSY`. The change was reverted.
- A strict typecheck of the test file passes, and so does `tsc --build packages/pipeline`, on both bases.

## Limits

- **Pre-D legacy only.** The current read path never reads a D prompt store. There is no initialized namespace, migration,
  recovery or root provisioning, and D has not yet chosen where the global root lives.
- **Not covered here.** The broader case of required inputs that are unavailable before any provider call is covered
  separately. Missing or corrupt variants and other callers are not part of this test.

## Not verified

- The full test suite.
- Any provider call.
- Shared-root or network filesystems.
