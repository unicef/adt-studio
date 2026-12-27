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

The hash is over exact bytes; the validator applies no line-ending
normalisation and would report a CRLF copy as a changed file. To keep the
catalogued source stable across Git configurations, the root `.gitattributes`
has one path-specific rule:

```
packages/llm/src/__tests__/image-fixtures.ts text eol=lf
```

It makes Git check that one file out with LF even when `core.autocrlf=true`
(common on Windows). It applies to no other path: other text files still follow
the checkout's own `core.autocrlf` setting. The file's committed bytes and its
recorded hash are unchanged by the rule. Pulling this rule does not necessarily
rewrite a CRLF file already present in an existing working tree. Preserve any
local edits and use a fresh checkout to obtain the LF bytes; do not discard
local changes just to satisfy an identity check.

The validator's test file covers this with disposable local Git repositories
seeded from this checkout's real catalog, validator, fixture source, assertion
test file and `.gitattributes`, using isolated Git configuration and no network.
It checks that a fresh default checkout and a `core.autocrlf=true` checkout both
reproduce the exact source bytes and give a valid CLI receipt; that the
`core.autocrlf=true` checkout fails with a hash mismatch when `.gitattributes`
is left out; that an unlisted text file still receives CRLF; and that changing
the checked-out source bytes still fails validation.

This is Git checkout compatibility exercised on the host where the tests run
(macOS when this was written). It is not Windows runtime qualification, and none
is claimed. A file that reaches the working tree with different bytes by some
other route (an editor, an archive extraction, a tool outside Git) still fails
validation by design.

## Changing a fixture

When adding another text source to the catalog, add its own narrow LF checkout
rule and extend the disposable Git seed and assertions to cover its source and
test paths. The current checkout regression deliberately covers this one set.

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
