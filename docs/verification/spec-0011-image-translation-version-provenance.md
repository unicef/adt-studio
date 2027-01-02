# Static image-translation provenance on generated versions

Related to #1367 and SPEC-0011 AC-12. This covers the static image-translation
consumer only; it does not close AC-12 or the other image consumers.

## Behavior

Translate derives one `CapturedPromptInput` from the same request-only static
capture used to render the image prompt. It records the effective image model,
its configured source, the selected source and its exact byte digest. Derivation
does not reread prompt files. The captured closure digest is evidence, not a
content-only freshness key or a renderability guarantee.

After the existing output-publication guard succeeds, `putTranslatedImage`
stores the optional server-owned `promptInput` on the generated version's
`TranslatedImageAsset`, only alongside output input evidence. Existing signatures,
manual protection, exclusion and selection do not use this field.

The existing debug versions endpoint with `includeData=true` exposes the record.
Restoring a version preserves its exact record or absence without rewriting
history. Review clones unchanged content and its record; a client-supplied record
in a review request is rejected. Retirement leaves a null current version and
retains history.

Legacy image snapshots receive no invented record. Dynamic admissions use their
existing live path and have no record. A missing literal include still fails at
render before an image provider call or publication.

## Focused acceptance

The offline fixture uses synthetic temporary books and stubbed image transport.
The stage-runner tests use the actual capture and derivation APIs; the storage
fixture uses explicitly structural records to exercise persistence boundaries.

- Actual Translate publication through the existing history reader exposes the
  admitted record, including the default image model and the image step's own
  `image_model` pin.
- Editing the prompt after admission leaves the first version's record unchanged;
  the next operation records the edited source, and an unchanged rerun is a no-op.
- Concurrent manual output and exclusion guards remain effective.
- Restore, review, retirement and the real legacy-image snapshot branch retain
  historical bytes and the appropriate record or absence.
- Changing only the record does not change output status or freshness.
- Missing/unreadable inputs and absent literal includes publish no record.

The storage baseline failed three record-retention assertions before the consumer
was added. Removing the stage's record pass-through also failed three actual
caller assertions; restoring the reviewed source restored the passing candidate.

## Commands and evidence limits

The final PR reports exact-head results for:

```sh
pnpm tsc --build packages/types packages/llm packages/storage packages/pipeline packages/pdf packages/agents
pnpm vitest run --project api apps/api/src/services/image-translation-prompt-admission.test.ts apps/api/src/routes/image-translation-provenance.integration.test.ts
pnpm tsc -p apps/api/tsconfig.json --noEmit
```

Additional focused checks cover image history, book storage, the prompt-input
producer and existing API translation cases. Both changed test files also pass a
strict TypeScript check.

No full suite, real provider, private book, Studio, Electron or Docker validation
is claimed. Dynamic provenance and dynamic-target freshness remain unresolved.
Restore of a retired null version was not rerun by the consumer fixture. The
legacy snapshot proof is a storage/reader integration test, not a full Translate
run over a legacy image row. Generation and edit provenance are separate work.
