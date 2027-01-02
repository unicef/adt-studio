import { describe, expect, it } from "vitest"
import {
  PromptFamilyFailedOutcome,
  PromptFamilyMutationOutcome,
  PromptFamilyOperationContext,
  PromptFamilyPublicationReceipt,
  PromptFamilyReadMetadata,
  PromptFamilyReadState,
  PromptFamilyRequestContext,
  PromptFamilyResetRequest,
  PromptFamilyRestoreInventory,
  PromptFamilyRestorePreview,
  PromptFamilyRestoreRequest,
  PromptFamilyRestoreTarget,
  PromptFamilySaveRequest,
  PromptFamilySelectionSummary,
  PromptFamilySettledOutcome,
  PromptFamilyWriteErrorBody,
  PromptFamilyWriteSuccessMetadata,
} from "../index.js"

const id = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`
const rev = (c: string) => `pr1-${c.repeat(64)}`
const R0 = rev("a")
const R1 = rev("b")

const context = { book: "book-1", family: "page_sectioning", requestedModelId: null, effectiveModelId: "openai:gpt-5" }
const op = (operation: "save" | "reset" | "restore", expectedRevision = R0) => ({ ...context, operation, expectedRevision })

const versionSel = (cause: string, generation = 1) => ({ kind: "version", selectionId: id(1), generation, cause, versionId: id(2) })
const inheritSel = (cause: string, generation = 1) => ({ kind: "inherit", selectionId: id(3), generation, cause })
const unresolvedSel = (generation = 1) => ({ kind: "unresolved", selectionId: id(4), generation, cause: "migration-unresolved" })

const legacyRead = { context, revision: R0, state: "legacy", generation: 0, selection: null, diverged: false, differingKeys: [], outsideChanges: [] }
const materializedRead = (revision = R1, selection: object = versionSel("save")) => ({
  context, revision, state: "materialized", generation: 1, selection, diverged: false, differingKeys: [], outsideChanges: [],
})
const candidates = [
  { candidate: { kind: "generic" }, versionId: id(6) },
  { candidate: { kind: "model", modelId: "openai:gpt-5" }, versionId: id(7) },
]
const unresolvedRead = { ...materializedRead(R1, unresolvedSel()), state: "unresolved", candidates }
const flatChange = { source: { location: "flat", variant: null }, sha256: "c".repeat(64), byteLength: 12 }
const receipt = (operation: "save" | "reset" | "restore" = "save", selection: object = versionSel("save")) => ({
  request: op(operation), committedRevision: R1, selection,
})
const ok = (schema: { safeParse: (v: unknown) => { success: boolean } }, value: unknown) => expect(schema.safeParse(value).success).toBe(true)
const bad = (schema: { safeParse: (v: unknown) => { success: boolean } }, value: unknown) => expect(schema.safeParse(value).success).toBe(false)

describe("family request context", () => {
  it("is strict and binds the effective model", () => {
    ok(PromptFamilyRequestContext, context)
    ok(PromptFamilyRequestContext, { ...context, requestedModelId: "openai:gpt-5" })
    bad(PromptFamilyRequestContext, { ...context, path: "/books/book-1" })
    bad(PromptFamilyRequestContext, { ...context, effectiveModelId: undefined })
    bad(PromptFamilyRequestContext, { ...context, book: "../etc" })
  })
  it("an operation context requires a revision token", () => {
    ok(PromptFamilyOperationContext, op("save"))
    bad(PromptFamilyOperationContext, { ...context, operation: "save" })
    bad(PromptFamilyOperationContext, op("save", "stale"))
    bad(PromptFamilyOperationContext, { ...op("save"), operation: "create-variant" })
  })
})

describe("selection summary", () => {
  it("accepts only book-family kinds and causes", () => {
    for (const cause of ["save", "restore", "migration"]) ok(PromptFamilySelectionSummary, versionSel(cause))
    for (const cause of ["reset", "migration"]) ok(PromptFamilySelectionSummary, inheritSel(cause))
    ok(PromptFamilySelectionSummary, unresolvedSel())
    bad(PromptFamilySelectionSummary, versionSel("create-variant"))
    bad(PromptFamilySelectionSummary, { kind: "shipped-default", selectionId: id(5), generation: 1, cause: "reset" })
    bad(PromptFamilySelectionSummary, { ...inheritSel("reset"), versionId: id(2) })
    bad(PromptFamilySelectionSummary, { ...unresolvedSel(), versionId: id(2) })
    bad(PromptFamilySelectionSummary, versionSel("save", 0))
  })
})

describe("read state", () => {
  it("legacy is generation 0, no selection, never diverged", () => {
    ok(PromptFamilyReadState, legacyRead)
    bad(PromptFamilyReadState, { ...legacyRead, generation: 1 })
    bad(PromptFamilyReadState, { ...legacyRead, selection: versionSel("save") })
    bad(PromptFamilyReadState, { ...legacyRead, diverged: true, differingKeys: ["versions:a.liquid"] })
  })
  it("a committed state carries the selection of its generation and fitting kind", () => {
    ok(PromptFamilyReadState, materializedRead())
    ok(PromptFamilyReadState, materializedRead(R1, inheritSel("reset")))
    ok(PromptFamilyReadState, unresolvedRead)
    bad(PromptFamilyReadState, materializedRead(R1, unresolvedSel()))
    bad(PromptFamilyReadState, { ...materializedRead(), state: "unresolved" })
    bad(PromptFamilyReadState, { ...materializedRead(), selection: null })
    bad(PromptFamilyReadState, { ...materializedRead(), generation: 2 })
    bad(PromptFamilyReadState, { ...materializedRead(), generation: 0 })
  })
  it("differing keys only while diverged, distinct", () => {
    ok(PromptFamilyReadState, { ...materializedRead(), diverged: true, differingKeys: ["flat:"] })
    ok(PromptFamilyReadState, { ...materializedRead(), diverged: true, differingKeys: [] })
    bad(PromptFamilyReadState, { ...materializedRead(), differingKeys: ["flat:"] })
    bad(PromptFamilyReadState, { ...materializedRead(), diverged: true, differingKeys: ["k", "k"] })
  })
})

describe("publication receipt", () => {
  it("matches the operation's selection and changes the revision", () => {
    ok(PromptFamilyPublicationReceipt, receipt("save"))
    ok(PromptFamilyPublicationReceipt, receipt("restore", versionSel("restore")))
    ok(PromptFamilyPublicationReceipt, receipt("reset", inheritSel("reset")))
    bad(PromptFamilyPublicationReceipt, receipt("save", versionSel("restore")))
    bad(PromptFamilyPublicationReceipt, receipt("save", versionSel("migration")))
    bad(PromptFamilyPublicationReceipt, receipt("reset", inheritSel("migration")))
    bad(PromptFamilyPublicationReceipt, receipt("reset", versionSel("save")))
    bad(PromptFamilyPublicationReceipt, { ...receipt("save"), committedRevision: R0 })
  })
})

describe("mutation outcome", () => {
  it("published carries a receipt and post-commit; a later read is never inside it", () => {
    for (const postCommit of ["matched", "diverged", "failed"]) ok(PromptFamilyMutationOutcome, { outcome: "published", receipt: receipt(), postCommit })
    bad(PromptFamilyMutationOutcome, { outcome: "published", receipt: receipt() })
    bad(PromptFamilyMutationOutcome, { outcome: "published", receipt: receipt(), postCommit: "not-published" })
    bad(PromptFamilyMutationOutcome, { outcome: "published", receipt: receipt(), postCommit: "matched", latestRead: materializedRead(rev("c")) })
    bad(PromptFamilyMutationOutcome, { outcome: "published", receipt: receipt(), postCommit: "matched", committed: true })
  })
  it("noop keeps the presented revision of a committed family and reports post-commit", () => {
    const noop = { outcome: "noop", request: op("save", R1), state: materializedRead(R1), postCommit: "matched" }
    ok(PromptFamilyMutationOutcome, noop)
    ok(PromptFamilyMutationOutcome, { ...noop, postCommit: "diverged" })
    bad(PromptFamilyMutationOutcome, { ...noop, postCommit: undefined })
    bad(PromptFamilyMutationOutcome, { ...noop, request: op("save", R0) })
    bad(PromptFamilyMutationOutcome, { ...noop, request: op("save", R0), state: legacyRead })
    bad(PromptFamilyMutationOutcome, { ...noop, state: { ...materializedRead(R1), context: { ...context, book: "book-2" } } })
    bad(PromptFamilyMutationOutcome, { ...noop, receipt: receipt() })
  })
  it("refused does not fabricate a revision; unknown has no receipt", () => {
    const refused = { outcome: "refused", request: context, operation: "save", code: "PROMPT_REVISION_REQUIRED", error: "expectedRevision is required" }
    ok(PromptFamilyMutationOutcome, refused)
    ok(PromptFamilyMutationOutcome, { ...refused, expectedRevision: R0, code: "PROMPT_LEGACY_DIVERGED", differingKeys: ["flat:"] })
    bad(PromptFamilyMutationOutcome, { ...refused, expectedRevision: "" })
    const unknown = { outcome: "unknown", request: context, operation: "restore", expectedRevision: R0, code: "PROMPT_OUTCOME_UNKNOWN", error: "x" }
    ok(PromptFamilyMutationOutcome, unknown)
    bad(PromptFamilyMutationOutcome, { ...unknown, receipt: receipt() })
    bad(PromptFamilyMutationOutcome, { ...unknown, committed: true })
    bad(PromptFamilyMutationOutcome, { outcome: "committed", receipt: receipt(), postCommit: "matched" })
  })
})

describe("write requests", () => {
  const legacyTargets = [
    { location: "versions", variant: null, name: "v1.liquid" },
    { location: "versions", variant: "gpt_5", name: "v2.liquid" },
    { location: "flat", variant: null },
    { location: "model-folder", folder: "gpt_5" },
  ]
  it("require the presented revision; acceptance is literal true only", () => {
    ok(PromptFamilySaveRequest, { expectedRevision: R0, content: "x" })
    ok(PromptFamilySaveRequest, { expectedRevision: R0, content: "x", acceptLegacyChanges: true })
    bad(PromptFamilySaveRequest, { content: "x" })
    bad(PromptFamilySaveRequest, { expectedRevision: R0, content: "" })
    bad(PromptFamilySaveRequest, { expectedRevision: R0, content: "x", acceptLegacyChanges: false })
    bad(PromptFamilySaveRequest, { expectedRevision: R0, content: "x", savedModel: "m" })
    ok(PromptFamilyResetRequest, { expectedRevision: R0 })
    ok(PromptFamilyResetRequest, { expectedRevision: R0, acceptLegacyChanges: true })
    bad(PromptFamilyResetRequest, {})
    bad(PromptFamilyResetRequest, { expectedRevision: R0, acceptLegacyChanges: "yes" })
  })
  it("restore names a version or a legacy source at every location, never bytes, index or digest", () => {
    ok(PromptFamilyRestoreRequest, { expectedRevision: R0, target: { kind: "version", versionId: id(2) } })
    for (const source of legacyTargets) ok(PromptFamilyRestoreRequest, { expectedRevision: R0, target: { kind: "legacy", source }, acceptLegacyChanges: true })
    for (const source of legacyTargets) bad(PromptFamilyRestoreRequest, { expectedRevision: R0, target: { kind: "legacy", source } })
    bad(PromptFamilyRestoreRequest, { target: { kind: "version", versionId: id(2) } })
    bad(PromptFamilyRestoreTarget, { kind: "version", versionId: id(2), content: "x" })
    bad(PromptFamilyRestoreTarget, { kind: "legacy", source: legacyTargets[2], content: "x" })
    bad(PromptFamilyRestoreTarget, { kind: "legacy", source: legacyTargets[2], copy: 0 })
    bad(PromptFamilyRestoreTarget, { kind: "legacy", source: legacyTargets[2], sha256: "a".repeat(64) })
    bad(PromptFamilyRestoreTarget, { kind: "legacy", source: { location: "flat", variant: null, path: "/x" } })
    bad(PromptFamilyRestoreTarget, { kind: "copy", copy: 0 })
    bad(PromptFamilyRestoreRequest, { expectedRevision: R0, versionId: id(2) })
  })
})

describe("restore preview", () => {
  const target = { kind: "legacy", source: { location: "flat", variant: null } }
  it("readable binds context, read revision and target; empty content allowed", () => {
    ok(PromptFamilyRestorePreview, { context, revision: R0, target, availability: "readable", content: "" })
    bad(PromptFamilyRestorePreview, { context, target, availability: "readable", content: "x" })
    bad(PromptFamilyRestorePreview, { context, revision: R0, availability: "readable", content: "x" })
  })
  it("unavailable carries no revision", () => {
    ok(PromptFamilyRestorePreview, { context, target, availability: "unavailable", code: "PROMPT_READ_FAILED", error: "x" })
    bad(PromptFamilyRestorePreview, { context, revision: R0, target, availability: "unavailable", code: "PROMPT_READ_FAILED", error: "x" })
    bad(PromptFamilyRestorePreview, { context, target, availability: "unavailable", code: "PROMPT_READ_FAILED", error: "x", content: "" })
  })
})

describe("outside changes and unresolved candidates", () => {
  const diverged = { ...materializedRead(), diverged: true, differingKeys: ["flat:", "model-folder:gpt_5"], outsideChanges: [flatChange] }
  it("outside changes are restorable fresh files at differing locations, only while diverged", () => {
    ok(PromptFamilyReadState, diverged)
    ok(PromptFamilyReadState, { ...diverged, outsideChanges: [flatChange, { source: { location: "model-folder", folder: "gpt_5" }, sha256: "d".repeat(64), byteLength: 0 }] })
    ok(PromptFamilyReadState, { ...diverged, differingKeys: ["versions:gpt_5"], outsideChanges: [{ source: { location: "versions", variant: "gpt_5", name: "v3.liquid" }, sha256: "e".repeat(64), byteLength: 3 }] })
    bad(PromptFamilyReadState, { ...diverged, differingKeys: ["model-folder:gpt_5"] })
    bad(PromptFamilyReadState, { ...materializedRead(), outsideChanges: [flatChange] })
    bad(PromptFamilyReadState, { ...diverged, outsideChanges: [flatChange, { ...flatChange, sha256: "f".repeat(64) }] })
    bad(PromptFamilyReadState, { ...diverged, outsideChanges: [{ ...flatChange, byteLength: -1 }] })
    bad(PromptFamilyReadState, { ...diverged, outsideChanges: [{ ...flatChange, content: "x" }] })
    bad(PromptFamilyReadState, { ...materializedRead(), outsideChanges: undefined })
  })
  it("candidates exactly for unresolved, distinct, none chosen", () => {
    bad(PromptFamilyReadState, { ...unresolvedRead, candidates: undefined })
    bad(PromptFamilyReadState, { ...unresolvedRead, candidates: [] })
    bad(PromptFamilyReadState, { ...materializedRead(), candidates })
    bad(PromptFamilyReadState, { ...unresolvedRead, candidates: [candidates[0], { ...candidates[0], versionId: id(8) }] })
    bad(PromptFamilyReadState, { ...unresolvedRead, candidates: [candidates[0], { ...candidates[1], versionId: id(6) }] })
    bad(PromptFamilyReadState, { ...unresolvedRead, candidates: [{ ...candidates[0], selected: true }] })
  })
})

describe("response envelopes", () => {
  const published = { outcome: "published", receipt: receipt(), postCommit: "diverged" }
  it("a read body carries revision and family of the same read beside its content", () => {
    const body = { name: "page_sectioning", content: "x", revision: R1, family: materializedRead(R1) }
    const parsed = PromptFamilyReadMetadata.parse(body)
    expect(parsed).toEqual({ revision: R1, family: materializedRead(R1) })
    bad(PromptFamilyReadMetadata, { ...body, revision: R0 })
    bad(PromptFamilyReadMetadata, { content: "x", revision: R1 })
  })
  it("success carries publication (published or noop) and an optional later read, never merged", () => {
    ok(PromptFamilyWriteSuccessMetadata, { content: "x", publication: published, revision: rev("c"), family: materializedRead(rev("c")) })
    ok(PromptFamilyWriteSuccessMetadata, { publication: published })
    ok(PromptFamilyWriteSuccessMetadata, { publication: { outcome: "noop", request: op("save", R1), state: materializedRead(R1), postCommit: "failed" } })
    bad(PromptFamilyWriteSuccessMetadata, { publication: published, revision: rev("c") })
    bad(PromptFamilyWriteSuccessMetadata, { publication: published, revision: rev("c"), family: materializedRead(rev("d")) })
    bad(PromptFamilyWriteSuccessMetadata, { publication: published, revision: R1, family: { ...materializedRead(R1), context: { ...context, book: "book-2" } } })
    bad(PromptFamilyWriteSuccessMetadata, { publication: { outcome: "refused", request: context, operation: "save", code: "c", error: "e" } })
    bad(PromptFamilyWriteSuccessMetadata, { committed: true, outcome: "published" })
    bad(PromptFamilySettledOutcome, { outcome: "unknown", request: context, operation: "save", code: "c", error: "e" })
  })
  it("errors nest the outcome and the current read under details", () => {
    const refused = { outcome: "refused", request: context, operation: "save", expectedRevision: R0, code: "PROMPT_LEGACY_DIVERGED", error: "changed outside" }
    const current = { name: "page_sectioning", content: "y", revision: R0, family: { ...legacyRead } }
    const body = { error: "changed outside", code: "PROMPT_LEGACY_DIVERGED", details: { publication: refused, current } }
    const parsed = PromptFamilyWriteErrorBody.parse(body)
    expect(parsed.details.current).toEqual({ revision: R0, family: legacyRead })
    ok(PromptFamilyWriteErrorBody, { ...body, details: { publication: refused } })
    ok(PromptFamilyWriteErrorBody, { error: "e", code: "PROMPT_OUTCOME_UNKNOWN", details: { publication: { outcome: "unknown", request: context, operation: "reset", code: "PROMPT_OUTCOME_UNKNOWN", error: "e" } } })
    bad(PromptFamilyWriteErrorBody, { ...body, code: "PROMPT_CONFLICT" })
    bad(PromptFamilyWriteErrorBody, { ...body, details: { publication: refused, current: { ...current, family: { ...legacyRead, context: { ...context, family: "other" } } } } })
    bad(PromptFamilyWriteErrorBody, { ...body, details: { publication: published } })
    bad(PromptFamilyWriteErrorBody, { ...body, details: { publication: refused, committed: true } })
    bad(PromptFamilyWriteErrorBody, { error: "e", code: "c", publication: refused })
    bad(PromptFamilyFailedOutcome, published)
  })
})

describe("restore inventory", () => {
  const version = { kind: "version", target: { kind: "version", versionId: id(2) }, origin: "legacy-snapshot", savedModel: null, createdAt: "2027-01-01T00:00:00.000Z", legacySource: { location: "flat", variant: null } }
  const legacy = (source: object) => ({ kind: "legacy", target: { kind: "legacy", source }, sha256: "c".repeat(64), byteLength: 0 })
  it("lists server-issued targets bound to one revision; equal names in different locations stay distinct", () => {
    ok(PromptFamilyRestoreInventory, {
      context, revision: R1,
      entries: [version, legacy({ location: "versions", variant: null, name: "v1.liquid" }), legacy({ location: "versions", variant: "gpt_5", name: "v1.liquid" })],
    })
    ok(PromptFamilyRestoreInventory, { context, revision: R1, entries: [] })
    bad(PromptFamilyRestoreInventory, { context, entries: [version] })
    bad(PromptFamilyRestoreInventory, { context, revision: R1, entries: [version, version] })
    bad(PromptFamilyRestoreInventory, { context, revision: R1, entries: [legacy({ location: "flat", variant: null }), legacy({ location: "flat", variant: null })] })
    bad(PromptFamilyRestoreInventory, { context, revision: R1, entries: [{ ...version, origin: "save" }] })
    bad(PromptFamilyRestoreInventory, { context, revision: R1, entries: [{ ...version, target: { kind: "legacy", source: { location: "flat", variant: null } } }] })
    bad(PromptFamilyRestoreInventory, { context, revision: R1, entries: [{ ...legacy({ location: "flat", variant: null }), path: "/x" }] })
  })
})
