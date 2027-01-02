import { createHash } from "node:crypto"
import { describe, expect, it } from "vitest"
import {
  BookPromptMaterializeMutation,
  BookPromptMutation,
  BookPromptMutationEnvelope,
  GlobalPromptMutationEnvelope,
  MaterializePromptInput,
  PromptInheritSelection,
  PromptLegacyEvidence,
  PromptNamespaceMarker,
  PromptNamespaceState,
  PromptShippedDefaultSelection,
  PromptVersionMetadata,
  PromptVersionSelection,
  type PromptLegacyEvidenceEntry,
  promptLegacyEvidenceCanonical,
} from "../prompt-storage.js"

const FAMILY = "page_sectioning"
const sha = (text: string) => createHash("sha256").update(text, "utf8").digest("hex")
const file = (name: string, text: string) => ({ name, sha256: sha(text), byteLength: Buffer.byteLength(text) })

// Ascending key order: flat:, flat:openai_gpt_5, model-folder:openai_gpt_5, versions:, versions:openai_gpt_5.
const ENTRIES: PromptLegacyEvidenceEntry[] = [
  { location: "flat", variant: null, sha256: sha("base"), byteLength: 4 },
  { location: "flat", variant: "openai_gpt_5", sha256: sha(""), byteLength: 0 },
  { location: "model-folder", folder: "openai_gpt_5", sha256: sha("folder"), byteLength: 6 },
  { location: "versions", variant: null, selection: { via: "listing", currentSha256: null, file: file("2026-01-01T00-00-00-000Z-001.liquid", "v1") } },
  { location: "versions", variant: "openai_gpt_5", selection: { via: "pointer", currentSha256: sha("b.liquid\n"), file: file("b.liquid", "sol") } },
]
const evidence = (entries: PromptLegacyEvidenceEntry[] = ENTRIES, family = FAMILY) => ({
  format: "legacy-evidence-v1" as const,
  family,
  entries,
  digest: sha(promptLegacyEvidenceCanonical(family, entries)),
})
const REVISION = `pr1-${"a".repeat(64)}`
// Every file the evidence records is retained, including the zero-byte flat variant, plus an
// unrecorded history file (`a.liquid`) of a `versions` directory.
const copies = [
  { source: { location: "versions" as const, variant: "openai_gpt_5", name: "a.liquid" }, content: "sol old", savedModel: "openai_gpt_5" },
  { source: { location: "versions" as const, variant: "openai_gpt_5", name: "b.liquid" }, content: "sol", savedModel: "openai_gpt_5" },
  { source: { location: "flat" as const, variant: null }, content: "base", savedModel: null },
  { source: { location: "flat" as const, variant: "openai_gpt_5" }, content: "", savedModel: "openai_gpt_5" },
  { source: { location: "model-folder" as const, folder: "openai_gpt_5" }, content: "folder", savedModel: "openai_gpt_5" },
  { source: { location: "versions" as const, variant: null, name: "2026-01-01T00-00-00-000Z-001.liquid" }, content: "v1", savedModel: null },
]
const materialize = (selection: unknown, overrides: Record<string, unknown> = {}) => ({
  expectedRevision: REVISION, boundInputsDigest: "b".repeat(64), legacyEvidence: evidence(), copies, selection, ...overrides,
})
const selectionBase = { format: 1, selectionId: crypto.randomUUID(), generation: 1, previousSelectionId: null, createdAt: "2027-01-01T00:00:00.000Z" }

describe("legacy evidence (R2)", () => {
  it("records each reachable location class in one canonical representation", () => {
    const parsed = PromptLegacyEvidence.parse(evidence())
    expect(parsed.entries).toHaveLength(5)
    // Deterministic text, so the adapter's SHA-256 of a fresh observation is comparable with the marker's.
    expect(promptLegacyEvidenceCanonical(FAMILY, ENTRIES)).toBe(promptLegacyEvidenceCanonical(FAMILY, structuredClone(ENTRIES)))
    // An old-build Save rewrites `.current`: the canonical text, hence the bound digest, changes.
    const saved = ENTRIES.map((entry) => entry.location === "versions" && entry.variant
      ? { ...entry, selection: { via: "pointer" as const, currentSha256: sha("c.liquid\n"), file: file("c.liquid", "sol new") } }
      : entry)
    expect(promptLegacyEvidenceCanonical(FAMILY, saved)).not.toBe(promptLegacyEvidenceCanonical(FAMILY, ENTRIES))
    // An old-build Use default removes locations: also a different text.
    expect(promptLegacyEvidenceCanonical(FAMILY, ENTRIES.slice(0, 3))).not.toBe(promptLegacyEvidenceCanonical(FAMILY, ENTRIES))
  })

  it("refuses unordered, duplicate, unreachable or unsafe locations and any unreadable status", () => {
    const refused = (entries: unknown[]) => PromptLegacyEvidence.safeParse({ ...evidence(), entries }).success
    expect(refused([ENTRIES[1], ENTRIES[0]])).toBe(false)
    expect(refused([ENTRIES[0], ENTRIES[0]])).toBe(false)
    for (const segment of ["Openai", "openai-gpt", "_x", "x_", "../x", ""]) {
      expect(refused([{ location: "model-folder", folder: segment, sha256: sha("x"), byteLength: 1 }])).toBe(false)
    }
    for (const name of ["a/b.liquid", "a\\b.liquid", "x..liquid", "a.txt", ".liquid", "a\0.liquid"]) {
      expect(refused([{ location: "versions", variant: null, selection: { via: "pointer", currentSha256: sha("p"), file: file(name, "x") } }])).toBe(false)
    }
    // Missing and unreadable are not interchangeable: there is no status to record an unreadable location.
    expect(refused([{ location: "flat", variant: null, status: "unreadable" }])).toBe(false)
    expect(refused([{ location: "versions", variant: null, selection: { via: "pointer", currentSha256: sha("p"), file: null } }])).toBe(false)
  })

  it("is carried by a book marker and state only, for its own family", () => {
    const target = { scope: "book", family: FAMILY }
    const base = { format: 1, target, createdAt: "2027-01-01T00:00:00.000Z" }
    expect(PromptNamespaceMarker.safeParse(base).success).toBe(true)
    expect(PromptNamespaceMarker.safeParse({ ...base, legacyEvidence: evidence() }).success).toBe(true)
    expect(PromptNamespaceMarker.safeParse({ ...base, legacyEvidence: evidence(ENTRIES, "page_sectioning_refinement") }).success).toBe(false)
    expect(PromptNamespaceMarker.safeParse({ ...base, target: { scope: "global", family: FAMILY, candidate: { kind: "generic" } }, legacyEvidence: evidence() }).success).toBe(false)
    const inherit = { ...selectionBase, kind: "inherit", cause: "migration" }
    const state = { state: "materialized", revision: REVISION, generation: 1, selection: inherit, selected: null }
    expect(PromptNamespaceState.safeParse(state).success).toBe(true)
    expect(PromptNamespaceState.safeParse({ ...state, legacyEvidence: evidence() }).success).toBe(true)
  })
})

describe("migration cause (R3)", () => {
  it("is distinct from every user cause, for a version and an inherit selection only", () => {
    const version = { ...selectionBase, kind: "version", versionId: crypto.randomUUID() }
    expect(PromptVersionSelection.parse({ ...version, cause: "migration" }).cause).toBe("migration")
    expect(PromptInheritSelection.parse({ ...selectionBase, kind: "inherit", cause: "migration" }).cause).toBe("migration")
    expect(PromptInheritSelection.parse({ ...selectionBase, kind: "inherit", cause: "reset" }).cause).toBe("reset")
    expect(PromptShippedDefaultSelection.safeParse({ ...selectionBase, kind: "shipped-default", cause: "migration" }).success).toBe(false)
  })
})

describe("zero-byte legacy copies (R-1)", () => {
  const metadata = (origin: string, byteLength: number, text: string) => ({
    format: 1, versionId: crypto.randomUUID(), contentSha256: sha(text), byteLength, createdAt: "2027-01-01T00:00:00.000Z",
    origin, savedModel: null, shippedBase: { status: "unknown" },
  })
  it("retains, reads back and selects an empty legacy-snapshot version, and no other empty version", () => {
    expect(PromptVersionMetadata.safeParse(metadata("legacy-snapshot", 0, "")).success).toBe(true)
    expect(PromptVersionMetadata.safeParse(metadata("save", 0, "")).success).toBe(false)
    expect(PromptVersionMetadata.safeParse(metadata("create-variant", 0, "")).success).toBe(false)
    const empty = metadata("legacy-snapshot", 0, "")
    const version = { ...selectionBase, kind: "version", cause: "migration", versionId: empty.versionId }
    const state = { state: "materialized", revision: REVISION, generation: 1, selection: version, selected: { metadata: empty, content: "" } }
    expect(PromptNamespaceState.safeParse(state).success).toBe(true)
    expect(PromptNamespaceState.safeParse({ ...state, selected: { metadata: metadata("save", 0, ""), content: "" } }).success).toBe(false)
    // Content length and recorded byte length agree: empty iff zero bytes.
    expect(PromptNamespaceState.safeParse({ ...state, selected: { metadata: empty, content: "x" } }).success).toBe(false)
    expect(PromptNamespaceState.safeParse({ ...state, selected: { metadata: metadata("legacy-snapshot", 3, "sol"), content: "" } }).success).toBe(false)
    const snapshot = {
      state: "unresolved", revision: REVISION, generation: 1,
      selection: { ...selectionBase, kind: "unresolved", cause: "migration-unresolved", snapshot: [{ candidate: { kind: "generic" }, versionId: empty.versionId }] },
      snapshot: [{ candidate: { kind: "generic" }, metadata: empty, content: "" }],
    }
    expect(PromptNamespaceState.safeParse(snapshot).success).toBe(true)
  })

  it("keeps every managed Save non-empty", () => {
    expect(MaterializePromptInput.safeParse(materialize({ kind: "save", content: "", savedModel: null, shippedBase: { status: "unknown" } })).success).toBe(false)
    expect(MaterializePromptInput.safeParse(materialize({ kind: "migration-version", copy: 3 })).success).toBe(true)
    expect(MaterializePromptInput.safeParse(materialize({ kind: "restore", copy: 3 })).success).toBe(true)
  })
})

describe("retained legacy source (R5 consent translation)", () => {
  it("is recorded on a legacy-snapshot version only", () => {
    const metadata = { format: 1, versionId: crypto.randomUUID(), contentSha256: sha("sol"), byteLength: 3, createdAt: "2027-01-01T00:00:00.000Z", savedModel: "openai_gpt_5", shippedBase: { status: "unknown" } }
    const legacySource = copies[1]!.source
    expect(PromptVersionMetadata.safeParse({ ...metadata, origin: "legacy-snapshot", legacySource }).success).toBe(true)
    expect(PromptVersionMetadata.safeParse({ ...metadata, origin: "legacy-snapshot" }).success).toBe(true)
    expect(PromptVersionMetadata.safeParse({ ...metadata, origin: "save", legacySource }).success).toBe(false)
  })
})

describe("materialize input (R4)", () => {
  it("accepts exactly one selection over the retained copies, migration or the first managed action", () => {
    const selections = [
      { kind: "migration-version", copy: 1 },
      { kind: "migration-inherit" },
      { kind: "migration-unresolved", snapshot: [{ candidate: { kind: "model", modelId: "openai:gpt-5" }, copy: 1 }, { candidate: { kind: "generic" }, copy: 2 }] },
      // A Save equal to the legacy winner's bytes is still its own managed selection, never a migration no-op.
      { kind: "save", content: "sol", savedModel: "openai:gpt-5", shippedBase: { status: "unknown" } },
      { kind: "restore", copy: 0 },
      { kind: "reset" },
    ]
    for (const selection of selections) expect(MaterializePromptInput.safeParse(materialize(selection)).success).toBe(true)
    // No legacy file at all: a first Use default retains nothing and still publishes.
    expect(MaterializePromptInput.safeParse(materialize({ kind: "reset" }, { copies: [], legacyEvidence: evidence([]) })).success).toBe(true)
  })

  it("refuses copies the evidence does not record, duplicates, dangling references and a missing revision", () => {
    const refused = (value: unknown) => MaterializePromptInput.safeParse(value).success
    expect(refused(materialize({ kind: "migration-version", copy: copies.length }))).toBe(false)
    expect(refused(materialize({ kind: "migration-inherit" }, { copies: [...copies, copies[0]] }))).toBe(false)
    expect(refused(materialize({ kind: "migration-inherit" }, { copies: [...copies, { ...copies[2], source: { location: "model-folder", folder: "anthropic_sonnet" } }] }))).toBe(false)
    expect(refused(materialize({ kind: "migration-unresolved", snapshot: [{ candidate: { kind: "generic" }, copy: 1 }, { candidate: { kind: "generic" }, copy: 2 }] }))).toBe(false)
    const { expectedRevision: _missing, ...withoutRevision } = materialize({ kind: "reset" })
    expect(refused(withoutRevision)).toBe(false)
  })

  it("requires a retained copy of every file the evidence records, including a zero-byte one (R-2)", () => {
    const refused = (value: unknown) => MaterializePromptInput.safeParse(value).success
    // Omitting any one recorded file is refused, whatever the selection.
    for (const omitted of [1, 2, 3, 4, 5]) {
      for (const selection of [{ kind: "reset" }, { kind: "migration-inherit" }]) {
        expect(refused(materialize(selection, { copies: copies.filter((_, index) => index !== omitted) }))).toBe(false)
      }
    }
    expect(refused(materialize({ kind: "reset" }, { copies: [] }))).toBe(false)
    // The unrecorded history file is the adapter's to list and retain; the schema cannot see it.
    expect(refused(materialize({ kind: "reset" }, { copies: copies.slice(1) }))).toBe(true)
    // A listing directory with no `.liquid` file records no file, so it needs no copy.
    const noFile: PromptLegacyEvidenceEntry[] = [{ location: "versions", variant: null, selection: { via: "listing", currentSha256: null, file: null } }]
    expect(refused(materialize({ kind: "migration-inherit" }, { legacyEvidence: evidence(noFile), copies: [] }))).toBe(true)
  })

  it("is a book mutation, admitted by the book envelope together with the writer's dispatch, never by the global one", () => {
    expect(BookPromptMaterializeMutation.safeParse({ kind: "materialize", input: materialize({ kind: "reset" }) }).success).toBe(true)
    expect(BookPromptMutation.safeParse({ kind: "materialize", input: materialize({ kind: "reset" }) }).success).toBe(true)
    expect(BookPromptMutationEnvelope.safeParse({ kind: "materialize", input: {} }).success).toBe(true)
    expect(GlobalPromptMutationEnvelope.safeParse({ kind: "materialize", input: {} }).success).toBe(false)
    expect(GlobalPromptMutationEnvelope.safeParse({ kind: "save", input: {} }).success).toBe(true)
  })
})
