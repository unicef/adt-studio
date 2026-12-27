# Qualification fixture catalog

`fixtures.json` is a versioned identity catalog for test fixtures already
tracked in this repository. Each entry records **what a fixture is and where it
came from** so that a change to it is noticed and reviewed. It is not a test
runner, a corpus, or a product quality gate.

```bash
# from the repository root
node scripts/validate-qualification-fixtures.mjs

# from any other directory: give the script's full path
node /path/to/checkout/scripts/validate-qualification-fixtures.mjs
```

The repository root is derived from the script's own location, so the working
directory does not affect which catalog is checked; only the script path must
point into the checkout.

On success the validator prints a JSON receipt to stdout and exits 0. On a
problem it lists the errors found on stderr and exits 1 (2 for unexpected
arguments). It never rewrites the catalog.

The validator's test file, `scripts/validate-qualification-fixtures.test.mjs`,
falls under the existing `main-scripts` Vitest project (`scripts/**/*.test.mjs`)
and includes a check of the committed catalog. `pnpm test` therefore fails when
a catalogued source file is missing or its bytes differ from the recorded hash.
That is an identity regression check only; it is not product qualification.

## What an entry records

| Field | Meaning |
|-------|---------|
| `id` | Stable identifier (`lowercase.dotted-or-hyphenated`). Never reuse or rename. |
| `kind` | `fixture-source`: the entry identifies a source file that defines fixtures. |
| `source.path` | Repository-relative, forward-slash path to the source file. |
| `source.sha256` | SHA-256 of that file's exact bytes as checked out. This is what tracks content. |
| `provenance` | `origin` (currently only `synthetic`), a factual `description`, and `introducedInCommit`: the full SHA of the merged `develop` commit that first added the source file. It stays fixed when the file is revised later. |
| `rights` | What is actually known about the right to use it. No assurance beyond that. |
| `scenario` | The behaviour the fixture exercises. |
| `assertions.testPath` | Existing test file that uses the fixture. |
| `assertions.expected` | What that test asserts, described from its code. |
| `limits` | What this entry does **not** establish. Required and non-empty. |

## What the validator checks

- The catalog is JSON with `format: "adt-qualification-fixture-catalog"`, a
  supported `formatVersion` (currently `1`), and a non-empty `fixtures` array.
- Every entry has exactly the fields above, non-empty, with well-formed IDs,
  hashes and commit SHAs. Unknown fields are rejected so typos do not pass.
- No two entries share an `id` or a `source.path`. The path comparison is
  lexical (on the normalised path string); it does not detect two different
  paths that reach the same file, for example through a symlink.
- `source.path` and `assertions.testPath` are relative, contain no `.`/`..`
  segments, and resolve to regular files inside the repository root even after
  following symlinks.
- The source file's SHA-256 equals `source.sha256`.

It does **not** verify that the files are tracked by git, that
`introducedInCommit` exists in git history or first added the file, does not
hash the assertion test file, does not import or execute fixture source, and
does not run tests or build the application.

## Source identity vs. run receipt

The receipt separates two things on purpose:

- `fixtures[]` — **source identity**: each `id` with its `sourcePath` and the
  `sourceSha256` just computed from the working-tree file. It is the same
  wherever the same bytes are checked out.
- `run` — **context of this check**: `gitHead`, `platform`, `arch` and `node`.
  It describes where the check ran, not what the fixture is.

`gitHead` is only the commit currently checked out as `HEAD` (or `null` when git
is unavailable or the root is not a git work tree). The hashed files are read
from the working tree, which may differ from that commit, so `gitHead` is not
proof that the hashed files are committed or unmodified.

No application build is performed and none is implied. A receipt says only that
the catalogued source bytes matched; it says nothing about whether the
associated test passes. In particular, the `llm.generated-image.tiny-png-jpeg`
entry hashes the TypeScript module that *defines* its images. Its JPEG bytes are
generated at import time by jpeg-js (version set by the lockfile) during a test
run and are not covered by the hash.

### Line endings

The hash is over exact bytes, so it needs a checkout that preserves the
repository's LF line endings. With `core.autocrlf=true` (common on Windows) the
source file is checked out with CRLF, its hash differs, and validation fails on
purpose. No line-ending normalisation is applied, and no Windows qualification
is claimed.

## Changing a fixture

A hash mismatch is a deliberate stop. Review the diff of the fixture source,
then update `source.sha256` (plus `provenance.description`,
`assertions.expected` and `limits` if they no longer hold) by hand in the same
PR. Do **not** change `provenance.introducedInCommit`: it names the commit that
first added the file and stays the same across later revisions; the hash is
what tracks content. There is no automatic hash update.

## Relation to other lists

`scripts/curated-a11y-books.txt` is an operational list of local book labels
for the accessibility regression scripts. It is not an identity catalog and is
not read or validated here.
