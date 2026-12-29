# SPEC-0001 B2 / #1205 — glossary generate-one requested-scope route acceptance (2026-12-29)

Bounded acceptance evidence for **one route**, `POST /books/:label/glossary/generate-one`, under
[#1205](https://github.com/unicef/adt-studio/issues/1205) (successor to
[#735](https://github.com/unicef/adt-studio/issues/735)). It adds one API test file and this note and
changes no application code. It does **not** complete B2 and does not close #1205.

- **Base:** `develop` at `4718b2c4c`.
- **Added:** `apps/api/src/routes/glossary-target-scope.integration.test.ts` (1 case) and this note.

## Criterion and bounds

- SPEC-0001 supplied decision **B2** ([A1 decision table](../specs/SPEC-0001-per-section-staleness.md#a1-decision-source-review-and-delivery-order)): "Requested scope narrower than actual work requires truthful
  disclosure … broader capability/fallback work is later." The
  [A6 later-work ledger](../specs/SPEC-0001-per-section-staleness.md#a6-full-source-coverage-and-later-work-ledger)
  keeps broad all-stage adapters, selected-item scope and truthful fallback as later B2 work, and
  lists "Glossary/TOC aggregate scope" among the stage capabilities still to be covered.
- #1205 acceptance: selected work changes only the intended outputs, and unaffected content and
  versions stay unchanged.

This note covers only what this route does today. The route's actual scope matches the requested
scope (one term in, one draft out, nothing saved), so B2 requires no disclosure here. The note does
not define whole-stage Glossary scope or fallback, disclosure wording, B6 generator reuse, cache or
fresh-attempt behavior, or any UI.

## Route behavior (source)

`apps/api/src/routes/glossary.ts` validates `{ word, context?, candidateVariations? }` with Zod (400
on failure), then makes one `generateGlossaryItem` call (`packages/pipeline/src/glossary.ts`). That
function makes one `generateObject` call with prompt `glossary_one` and the requested term, context
and candidate variations. It has no loop or batching; retries (provider errors and schema validation) happen inside the LLM
client.
It keeps the first returned item and limits its variations to the requested candidates. The route
returns `{ definition, variations, emojis }`. The handler saves no glossary or other node data (no `putNodeData`). With a
real LLM client its only writes are the LLM call log (`onLog`) and the LLM response cache under the
book's `.cache` directory. In Studio, the Add Glossary dialog uses this response only to fill its
form, and saving is a separate `PUT /books/:label/glossary`. Before this note, no test exercised this
route.

## What the test exercises

The test sends a real HTTP request through the Hono glossary routes to real book storage (offline
SQLite) and runs the real `generateGlossaryItem`, which is wrapped with `vi.fn` only to record its
input. `createLLMModel` returns a stub whose `generateObject` returns a fixed answer. This is the same
model seam used by the other API route tests, so **no provider is called**. Fixture: book metadata;
one extracted page `pg001` with Sectioning and Captioning nodes and unrelated page text; a text
catalog; and two glossary versions holding a manual entry (`gl001`), an AI entry (`gl002`, changed
between v1 and v2) and an entry with no `source` (`gl003`, unknown provenance).

| Request | Asserted behavior |
|---|---|
| `word "Plant"`, `context "Plants need sunlight."`, `candidateVariations ["Plants"]` | HTTP 200. One `generateGlossaryItem` call carrying those requested values (subset match; config and the model handle are also passed). One model call, prompt `glossary_one`, whose context carries that word, context and `candidate_variations`. The serialized model request contains no existing glossary entry's word or definition and no unrelated page text. The response is exactly one draft, `{ definition, variations: ["Plants"], emojis }`: the stub also returned the unrequested variation `flora`, which is dropped. Every seeded neighbor has at least one persisted version before the request, and all version rows of `glossary/book`, `text-catalog/book`, `page-sectioning/pg001`, `image-captioning/pg001` and `metadata/book` are deep-equal before and after, and the latest glossary is still version 2 with its seeded content. |

"Deep-equal" means the version rows returned by storage compare equal in payload and version
number. It is not a file-byte comparison of the database. LLM call logging is intended behavior and
is not asserted either way, nor is the LLM response cache; the model stub bypasses both.

As a sensitivity check, a temporary copy of the test that saved the glossary after the request
failed on the version-row comparison (exit 1). The copy was deleted and is not part of this change.

## Commands and results

Node 22.23.2, pnpm 10.32.1, dependencies installed with `pnpm install --offline --frozen-lockfile`
(exit 0); workspace packages built with `tsc --build` (exit 0) at the base commit.

| Command | Result |
|---|---|
| `pnpm exec vitest run --project api apps/api/src/routes/glossary-target-scope.integration.test.ts` | exit 0, 1/1 passed |
| `pnpm exec vitest run --project api apps/api/src/routes/glossary.test.ts apps/api/src/routes/manual-edit-survival.test.ts` | exit 0, 2 files, 72/72 passed |
| `pnpm exec vitest run --project packages packages/pipeline/src/__tests__/glossary.test.ts packages/pipeline/src/__tests__/glossary-identity.integration.test.ts` | exit 0, 2 files, 33/33 passed |
| `tsc -p <temporary config extending the root tsconfig, including only the new test, strict, noEmit>` | exit 0, 0 errors (`apps/api` excludes `*.test.ts` from `tsc --build`) |

The two related-suite rows ran on the previous candidate. Since then only an assertion and comments
in the new test and wording in this note changed; the related suites do not import the new test. The
new test and the strict compile were re-run on the final candidate.

Not run: the full suite, real books, provider calls, a browser, cache or call-log verification.

## Limits

- The stub replaces the whole LLM client, so prompt rendering, client retries, the LLM response cache and
  call logging are not exercised. The one-call assertion covers `generateGlossaryItem`'s use of the
  model seam, not how many provider requests a real client makes.
- Only one valid request is covered. Invalid bodies, a missing book, a model answer with no item,
  and the whole-stage Glossary run are out of scope.
- Choosing the first item when a model returns several is current behavior that this test does not
  exercise; the stub returns one item.
