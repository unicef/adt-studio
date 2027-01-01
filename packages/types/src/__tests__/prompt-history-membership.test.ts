import { describe, expect, it } from "vitest"
import {
  PROMPT_MATERIALIZE_MAX_COPIES,
  PromptNamespaceState,
  PromptSelectionRecord,
} from "../prompt-storage.js"

const id = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`
const SHA = "a".repeat(64)
const REVISION = `pr1-${"b".repeat(64)}`
const AT = "2027-01-01T00:00:00.000Z"

const first = (fields: Record<string, unknown>) => ({
  format: 1,
  selectionId: id(900),
  generation: 1,
  previousSelectionId: null,
  createdAt: AT,
  ...fields,
})

const issues = (value: unknown) => {
  const parsed = PromptSelectionRecord.safeParse(value)
  return parsed.success ? [] : parsed.error.issues.map((issue) => issue.message)
}

describe("retained history membership of a first publication", () => {
  it("records every retained copy, in copy order, on the generation-1 record", () => {
    const record = first({ kind: "version", cause: "migration", versionId: id(2), retainedVersionIds: [id(3), id(2), id(1)] })
    expect(PromptSelectionRecord.parse(record)).toEqual(record)
  })

  it("keeps records without membership unchanged (global, B1-published and later records)", () => {
    const old = [
      first({ kind: "version", cause: "save", versionId: id(1) }),
      first({ kind: "shipped-default", cause: "reset" }),
      first({ kind: "unresolved", cause: "migration-unresolved", snapshot: [{ candidate: { kind: "generic" }, versionId: id(1) }] }),
      { ...first({ kind: "inherit", cause: "reset" }), selectionId: id(901), generation: 2, previousSelectionId: id(900) },
    ]
    for (const record of old) expect(PromptSelectionRecord.parse(record)).toEqual(record)
  })

  it("accepts an empty import and empty legacy copies need no new policy", () => {
    expect(issues(first({ kind: "inherit", cause: "migration", retainedVersionIds: [] }))).toEqual([])
    expect(issues(first({ kind: "inherit", cause: "reset", retainedVersionIds: [id(1)] }))).toEqual([])
  })

  it("rejects duplicate, malformed and unbounded membership", () => {
    expect(issues(first({ kind: "inherit", cause: "migration", retainedVersionIds: [id(1), id(1)] }))).toContain("retained versions must be distinct")
    expect(issues(first({ kind: "inherit", cause: "migration", retainedVersionIds: ["not-a-uuid"] })).length).toBeGreaterThan(0)
    const many = Array.from({ length: PROMPT_MATERIALIZE_MAX_COPIES + 1 }, (_, n) => id(n + 1))
    expect(issues(first({ kind: "inherit", cause: "migration", retainedVersionIds: many })).length).toBeGreaterThan(0)
    expect(issues(first({ kind: "inherit", cause: "migration", retainedVersionIds: many.slice(0, PROMPT_MATERIALIZE_MAX_COPIES) }))).toEqual([])
  })

  it("lets no later selection carry, replace or erase membership", () => {
    const later = { kind: "version", cause: "save", versionId: id(7), selectionId: id(901), generation: 2, previousSelectionId: id(900), retainedVersionIds: [] }
    expect(issues(first(later))).toContain("only a first publication or a resolution retains versions")
    expect(issues(first({ kind: "inherit", cause: "migration", previousSelectionId: id(899), retainedVersionIds: [id(1)] }))).toContain(
      "only a first publication or a resolution retains versions",
    )
  })

  it("is for a book family only", () => {
    expect(issues(first({ kind: "shipped-default", cause: "reset", retainedVersionIds: [] }))).toContain("only a book family retains versions")
    expect(issues(first({ kind: "version", cause: "create-variant", versionId: id(1), retainedVersionIds: [] }))).toContain(
      "only a book family retains versions",
    )
  })

  it("agrees with what the first publication selected", () => {
    expect(issues(first({ kind: "version", cause: "migration", versionId: id(9), retainedVersionIds: [id(1)] }))).toContain(
      "the selected version must be a retained copy",
    )
    expect(issues(first({ kind: "version", cause: "restore", versionId: id(9), retainedVersionIds: [id(1)] }))).toContain(
      "the selected version must be a retained copy",
    )
    expect(issues(first({ kind: "version", cause: "restore", versionId: id(1), retainedVersionIds: [id(1), id(2)] }))).toEqual([])
    expect(issues(first({ kind: "version", cause: "save", versionId: id(1), retainedVersionIds: [id(1)] }))).toContain(
      "a saved version is not a retained copy",
    )
    expect(issues(first({ kind: "version", cause: "save", versionId: id(5), retainedVersionIds: [id(1)] }))).toEqual([])
    const snapshot = [{ candidate: { kind: "generic" }, versionId: id(1) }, { candidate: { kind: "model", modelId: "openai:gpt-5" }, versionId: id(2) }]
    expect(issues(first({ kind: "unresolved", cause: "migration-unresolved", snapshot, retainedVersionIds: [id(2), id(1)] }))).toEqual([])
    expect(issues(first({ kind: "unresolved", cause: "migration-unresolved", snapshot, retainedVersionIds: [id(1)] }))).toContain(
      "every snapshot version must be a retained copy",
    )
  })

  it("applies the same rules to the namespace state a reader hands out", () => {
    const state = (selection: Record<string, unknown>) => ({ state: "materialized", revision: REVISION, generation: 1, selection, selected: null })
    expect(PromptNamespaceState.safeParse(state(first({ kind: "inherit", cause: "migration", retainedVersionIds: [id(1), id(2)] }))).success).toBe(true)
    const duplicated = PromptNamespaceState.safeParse(state(first({ kind: "inherit", cause: "migration", retainedVersionIds: [id(1), id(1)] })))
    expect(duplicated.success).toBe(false)
    expect(duplicated.error?.issues.map((issue) => issue.path.join("."))).toContain("selection.retainedVersionIds")
    const selected = {
      metadata: { format: 1, versionId: id(1), contentSha256: SHA, byteLength: 0, createdAt: AT, origin: "legacy-snapshot", savedModel: null, shippedBase: { status: "unknown" } },
      content: "",
    }
    const version = { ...state(first({ kind: "version", cause: "migration", versionId: id(1), retainedVersionIds: [id(1)] })), selected }
    expect(PromptNamespaceState.safeParse(version).success).toBe(true)
  })
})
