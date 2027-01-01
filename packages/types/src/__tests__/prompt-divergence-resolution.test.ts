import { createHash } from "node:crypto"
import { describe, expect, it } from "vitest"
import {
  BookPromptMutation,
  GlobalPromptMutation,
  PromptLegacyResolution,
  PromptNamespaceState,
  PromptSelectionRecord,
  ResetPromptInput,
  RestorePromptInput,
  SavePromptInput,
  promptLegacyEvidenceCanonical,
  type PromptLegacyEvidenceEntry,
} from "../prompt-storage.js"

const FAMILY = "page_sectioning"
const sha = (text: string) => createHash("sha256").update(text, "utf8").digest("hex")
const id = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`
const AT = "2027-01-01T00:00:00.000Z"
const REVISION = `pr1-${"a".repeat(64)}`

// An old-build Save moved `.current` to `c.liquid` after the first publication.
const ENTRIES: PromptLegacyEvidenceEntry[] = [
  { location: "versions", variant: "openai_gpt_5", selection: { via: "pointer", currentSha256: sha("c.liquid\n"), file: { name: "c.liquid", sha256: sha("old build"), byteLength: 9 } } },
]
const evidence = (entries: PromptLegacyEvidenceEntry[] = ENTRIES) => ({
  format: "legacy-evidence-v1" as const, family: FAMILY, entries, digest: sha(promptLegacyEvidenceCanonical(FAMILY, entries)),
})
const EVIDENCE = evidence()
const copies = [
  { source: { location: "versions" as const, variant: "openai_gpt_5", name: "b.liquid" }, content: "sol", savedModel: "openai_gpt_5" },
  { source: { location: "versions" as const, variant: "openai_gpt_5", name: "c.liquid" }, content: "old build", savedModel: "openai_gpt_5" },
]
const resolution = { legacyEvidence: EVIDENCE, copies }

const record = (generation: number, fields: Record<string, unknown>) => ({
  format: 1, selectionId: id(900 + generation), generation, previousSelectionId: generation === 1 ? null : id(899 + generation), createdAt: AT, ...fields,
})
const issues = (value: unknown) => {
  const parsed = PromptSelectionRecord.safeParse(value)
  return parsed.success ? [] : parsed.error.issues.map((issue) => issue.message)
}
const resolving = (fields: Record<string, unknown>) => record(2, { legacyEvidence: EVIDENCE, retainedVersionIds: [id(1), id(2)], ...fields })
const REF = { selectionId: id(902), digest: EVIDENCE.digest }

describe("resolution records", () => {
  it("accept fresh evidence and its retained copies with an explicit Save, Restore or Use default", () => {
    expect(issues(resolving({ kind: "version", cause: "save", versionId: id(3) }))).toEqual([])
    expect(issues(resolving({ kind: "version", cause: "restore", versionId: id(2) }))).toEqual([])
    // Restore of an earlier committed version: membership in older records is the store's to check.
    expect(issues(resolving({ kind: "version", cause: "restore", versionId: id(7) }))).toEqual([])
    expect(issues(resolving({ kind: "inherit", cause: "reset", retainedVersionIds: [] }))).toEqual([])
  })

  it("are refused on a first publication, without membership, for any other cause, or with a reference", () => {
    expect(issues(record(1, { kind: "inherit", cause: "migration", legacyEvidence: EVIDENCE, retainedVersionIds: [] }))).toContain(
      "only a later explicit publication resolves legacy evidence",
    )
    expect(issues(resolving({ kind: "inherit", cause: "reset", retainedVersionIds: undefined }))).toContain("a resolution records the versions it retained")
    for (const fields of [
      { kind: "version", cause: "migration", versionId: id(1) },
      { kind: "inherit", cause: "migration" },
      { kind: "version", cause: "create-variant", versionId: id(3) },
      { kind: "shipped-default", cause: "reset" },
    ]) expect(issues(resolving(fields))).toContain("a resolution is an explicit Save, Restore or Use default")
    expect(issues(resolving({ kind: "version", cause: "save", versionId: id(1) }))).toContain("a saved version is not a retained copy")
    expect(issues(resolving({ kind: "inherit", cause: "reset", legacyEvidenceRef: REF }))).toContain("a resolution carries its own evidence, not a reference")
    expect(issues(resolving({ kind: "inherit", cause: "reset", retainedVersionIds: [id(1), id(1)] }))).toContain("retained versions must be distinct")
  })
})

describe("records after a resolution", () => {
  it("reference the carrier by selection id and evidence digest", () => {
    expect(issues(record(3, { kind: "version", cause: "save", versionId: id(4), legacyEvidenceRef: REF }))).toEqual([])
    expect(issues(record(4, { kind: "inherit", cause: "reset", legacyEvidenceRef: REF }))).toEqual([])
  })

  it("cannot reference too early, themselves, as a global record, or retain or carry evidence", () => {
    expect(issues(record(2, { kind: "inherit", cause: "reset", legacyEvidenceRef: REF }))).toContain("only a record after a resolution references its evidence")
    expect(issues(record(1, { kind: "inherit", cause: "migration", legacyEvidenceRef: REF }))).toContain("only a record after a resolution references its evidence")
    expect(issues(record(3, { kind: "inherit", cause: "reset", legacyEvidenceRef: { ...REF, selectionId: id(903) } }))).toContain("a record cannot reference itself")
    expect(issues(record(3, { kind: "shipped-default", cause: "reset", legacyEvidenceRef: REF }))).toContain("only a book family references legacy evidence")
    expect(issues(record(3, { kind: "inherit", cause: "reset", legacyEvidenceRef: REF, retainedVersionIds: [] }))).toContain("a referencing record retains no versions")
    expect(issues(record(3, { kind: "inherit", cause: "reset", legacyEvidenceRef: { selectionId: REF.selectionId, digest: "x" } })).length).toBeGreaterThan(0)
  })

  it("never retain versions without a resolution, and the first publication is unchanged", () => {
    expect(issues(record(3, { kind: "inherit", cause: "reset", retainedVersionIds: [] }))).toContain("only a first publication or a resolution retains versions")
    expect(issues(record(1, { kind: "version", cause: "migration", versionId: id(1), retainedVersionIds: [id(1)] }))).toEqual([])
    expect(issues(record(1, { kind: "version", cause: "restore", versionId: id(9), retainedVersionIds: [id(1)] }))).toContain("the selected version must be a retained copy")
    expect(issues(record(5, { kind: "version", cause: "save", versionId: id(4) }))).toEqual([])
  })
})

describe("effective evidence in the namespace state", () => {
  const state = (selection: Record<string, unknown>, extra: Record<string, unknown>) => ({
    state: "materialized", revision: REVISION, generation: selection.generation, selection, selected: null, ...extra,
  })
  const MARKER = evidence([])
  const paths = (value: unknown) => {
    const parsed = PromptNamespaceState.safeParse(value)
    return parsed.success ? [] : parsed.error.issues.map((issue) => issue.path.join("."))
  }

  it("is the resolution's own evidence, named by its record", () => {
    const own = resolving({ kind: "inherit", cause: "reset" })
    expect(paths(state(own, { legacyEvidence: EVIDENCE, legacyEvidenceSelectionId: own.selectionId }))).toEqual([])
    expect(paths(state(own, { legacyEvidence: MARKER, legacyEvidenceSelectionId: own.selectionId }))).toContain("legacyEvidence")
    expect(paths(state(own, { legacyEvidence: EVIDENCE }))).toContain("legacyEvidenceSelectionId")
  })

  it("is the referenced carrier's evidence after a resolution", () => {
    const later = record(3, { kind: "inherit", cause: "reset", legacyEvidenceRef: REF })
    expect(paths(state(later, { legacyEvidence: EVIDENCE, legacyEvidenceSelectionId: REF.selectionId }))).toEqual([])
    expect(paths(state(later, { legacyEvidence: MARKER, legacyEvidenceSelectionId: REF.selectionId }))).toContain("legacyEvidence")
    expect(paths(state(later, { legacyEvidence: EVIDENCE, legacyEvidenceSelectionId: id(777) }))).toContain("legacyEvidenceSelectionId")
    expect(paths(state(later, {}))).toContain("legacyEvidence")
  })

  it("is the marker's, naming no record, on every namespace that never resolved", () => {
    const plain = record(2, { kind: "inherit", cause: "reset" })
    expect(paths(state(plain, { legacyEvidence: MARKER }))).toEqual([])
    expect(paths(state(plain, {}))).toEqual([])
    expect(paths(state(plain, { legacyEvidence: MARKER, legacyEvidenceSelectionId: id(902) }))).toContain("legacyEvidenceSelectionId")
  })
})

describe("managed inputs carrying a resolution", () => {
  const revision = { expectedRevision: REVISION, boundInputsDigest: "b".repeat(64) }
  const save = (extra: Record<string, unknown>) => ({
    ...revision, content: "new", intent: "save", savedModel: null, shippedBase: { status: "unknown" }, currentEffectiveContentSha256: null, ...extra,
  })
  const ok = (schema: { safeParse: (value: unknown) => { success: boolean } }, value: unknown) => schema.safeParse(value).success

  it("validate the resolution's copies against its evidence, with no other policy", () => {
    expect(ok(PromptLegacyResolution, resolution)).toBe(true)
    expect(ok(PromptLegacyResolution, { legacyEvidence: EVIDENCE, copies: [] })).toBe(true)
    expect(ok(PromptLegacyResolution, { legacyEvidence: EVIDENCE, copies: [copies[0], copies[0]] })).toBe(false)
    expect(ok(PromptLegacyResolution, { legacyEvidence: EVIDENCE, copies: [{ source: { location: "flat", variant: null }, content: "x", savedModel: null }] })).toBe(false)
    expect(ok(PromptLegacyResolution, { ...resolution, digest: "x" })).toBe(false)
  })

  it("admit Save and Use default with an optional resolution; create-variant never resolves", () => {
    expect(ok(SavePromptInput, save({}))).toBe(true)
    expect(ok(SavePromptInput, save({ legacyResolution: resolution }))).toBe(true)
    expect(ok(SavePromptInput, save({ intent: "create-variant", legacyResolution: resolution }))).toBe(false)
    expect(ok(ResetPromptInput, revision)).toBe(true)
    expect(ok(ResetPromptInput, { ...revision, legacyResolution: resolution })).toBe(true)
  })

  it("restore exactly one committed version or one copy of the same resolution", () => {
    expect(ok(RestorePromptInput, { ...revision, versionId: id(1) })).toBe(true)
    expect(ok(RestorePromptInput, { ...revision, versionId: id(1), legacyResolution: resolution })).toBe(true)
    expect(ok(RestorePromptInput, { ...revision, copy: 1, legacyResolution: resolution })).toBe(true)
    expect(ok(RestorePromptInput, { ...revision })).toBe(false)
    expect(ok(RestorePromptInput, { ...revision, versionId: id(1), copy: 0, legacyResolution: resolution })).toBe(false)
    expect(ok(RestorePromptInput, { ...revision, copy: 0 })).toBe(false)
    expect(ok(RestorePromptInput, { ...revision, copy: 2, legacyResolution: resolution })).toBe(false)
    expect(ok(RestorePromptInput, { ...revision, copy: -1, legacyResolution: resolution })).toBe(false)
  })

  it("are book-only: a global mutation refuses any resolution", () => {
    const restore = { ...revision, copy: 0, legacyResolution: resolution }
    expect(ok(BookPromptMutation, { kind: "restore", input: restore })).toBe(true)
    expect(ok(GlobalPromptMutation, { kind: "restore", input: restore })).toBe(false)
    expect(ok(GlobalPromptMutation, { kind: "save", input: save({ legacyResolution: resolution }) })).toBe(false)
    expect(ok(GlobalPromptMutation, { kind: "reset", input: { ...revision, legacyResolution: resolution } })).toBe(false)
    expect(ok(GlobalPromptMutation, { kind: "save", input: save({}) })).toBe(true)
    expect(ok(GlobalPromptMutation, { kind: "restore", input: { ...revision, versionId: id(1) } })).toBe(true)
  })
})
