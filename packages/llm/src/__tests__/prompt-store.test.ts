import { afterEach, describe, expect, it, vi } from "vitest"
import crypto from "node:crypto"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import {
  PROMPT_SNAPSHOT_MAX_ENTRIES,
  PromptFamilyName,
  PromptNamespaceState,
  type PromptNamespaceTarget,
  type PromptStoreWriteContext,
  type ResetPromptInput,
  type RestorePromptInput,
  type SavePromptInput,
  type UnresolvedSnapshotInput,
} from "@adt/types"
import {
  PROMPT_STORE_DIR,
  PromptStoreError,
  listPromptVersions,
  mutateMaterializedBookFamily,
  promptNamespaceKey,
  publishUnresolvedSnapshot,
  readPromptNamespace,
  resetPromptSelection,
  restorePromptVersion,
  savePromptVersion,
} from "../prompt-store.js"

// SPEC-0011 slice B1 (#1366). Real directories. Faults are injected by spying on
// `node:fs`, not through a hook in the store. Every mutation here runs from one
// synchronous caller: these tests make no cross-process or concurrency claim.

const sha = (text: string) => crypto.createHash("sha256").update(text).digest("hex")
const BOUND = sha("legacy inputs")
const BOOK: PromptNamespaceTarget = { scope: "book", family: "page_sectioning" }
const SOL = { kind: "model", modelId: "openai:gpt-6.1-sol" } as const
const GLOBAL_SOL: PromptNamespaceTarget = { scope: "global", family: "page_sectioning", candidate: SOL }
const GLOBAL_GENERIC: PromptNamespaceTarget = { scope: "global", family: "page_sectioning", candidate: { kind: "generic" } }
const UNKNOWN = { status: "unknown" } as const

const dirs: string[] = []
function tmp(name: string): string {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), `prompt-store-${name}-`)))
  dirs.push(dir)
  return dir
}
afterEach(() => {
  vi.restoreAllMocks()
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

function ctx(rootDir = tmp("root"), rootId = "book-1"): PromptStoreWriteContext {
  return { rootDir, rootId, externallySerialized: true, legacyRetentionVerified: true }
}
const rootOf = (c: PromptStoreWriteContext) => ({ rootDir: c.rootDir, rootId: c.rootId })
const read = (c: PromptStoreWriteContext, target: PromptNamespaceTarget = BOOK, bound = BOUND) => readPromptNamespace(rootOf(c), target, bound)
const list = (c: PromptStoreWriteContext, target: PromptNamespaceTarget = BOOK) => listPromptVersions(rootOf(c), target)
/** Deliberately malformed calls go through these casts; well-formed ones are type-checked by vitest only. */
const asSave = (value: unknown) => value as SavePromptInput
const asReset = (value: unknown) => value as ResetPromptInput
const asRestore = (value: unknown) => value as RestorePromptInput
const asSnapshot = (value: unknown) => value as UnresolvedSnapshotInput

function save(c: PromptStoreWriteContext, content: string, extra: Record<string, unknown> = {}, target: PromptNamespaceTarget = BOOK) {
  return savePromptVersion(
    c,
    target,
    asSave({
      expectedRevision: read(c, target).revision,
      boundInputsDigest: BOUND,
      content,
      intent: "save",
      savedModel: "openai:gpt-6.1-sol",
      shippedBase: UNKNOWN,
      currentEffectiveContentSha256: null,
      ...extra,
    }),
  )
}
const loaded = (c: PromptStoreWriteContext, target: PromptNamespaceTarget = BOOK) => ({ expectedRevision: read(c, target).revision, boundInputsDigest: BOUND })
function caught(action: () => unknown): PromptStoreError | undefined {
  try {
    action()
  } catch (error) {
    if (error instanceof PromptStoreError) return error
    throw error
  }
  return undefined
}
const code = (action: () => unknown): string => caught(action)?.code ?? "no error"
/** Every file below a directory, so "nothing changed" is checked against real bytes. */
function tree(dir: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const entry of fs.readdirSync(dir, { recursive: true, withFileTypes: true })) {
    const full = path.join(entry.parentPath, entry.name)
    if (entry.isFile()) out[path.relative(dir, full)] = sha(fs.readFileSync(full, "utf8"))
  }
  return out
}
const nsDir = (c: PromptStoreWriteContext, target: PromptNamespaceTarget = BOOK) => path.join(c.rootDir, PROMPT_STORE_DIR, promptNamespaceKey(target))
const selectedContent = (state: PromptNamespaceState) => (state.state === "materialized" ? state.selected?.content : undefined)
const selectedId = (state: PromptNamespaceState) => (state.state === "materialized" ? (state.selected?.metadata.versionId ?? "") : "")
/** Makes the next `fs.renameSync` (the commit step of a publication) fail, before or after it takes effect. */
function failNextRename(message: string, afterRename = false): void {
  const real = fs.renameSync.bind(fs)
  vi.spyOn(fs, "renameSync").mockImplementationOnce((from, to) => {
    if (afterRename) real(from, to)
    throw new Error(message)
  })
}

describe("prompt store: publication and reads", () => {
  it("AC-2: the first Save commits marker and selection together, survives a fresh read and marks no other family", () => {
    const c = ctx()
    expect(read(c).state).toBe("legacy")

    const result = save(c, "edited ✓ text")
    expect(result.outcome).toBe("published")
    expect(fs.readdirSync(nsDir(c)).sort()).toEqual(["current.json", "namespace.json", "selections", "versions"])
    // One family committed: no unrelated family is marked initialized, no staging residue.
    expect(fs.readdirSync(path.join(c.rootDir, PROMPT_STORE_DIR))).toEqual(["page_sectioning"])

    const reread = read(ctx(c.rootDir))
    expect(PromptNamespaceState.parse(reread)).toEqual(result.state)
    expect(selectedContent(reread)).toBe("edited ✓ text")
    expect(read(c, { scope: "book", family: "visual_review" }).state).toBe("legacy")
  })

  it("AC-8: a failed first publication leaves no committed namespace and the legacy revision stays valid", () => {
    const c = ctx()
    const legacy = read(c)
    failNextRename("disk full")
    expect(() => save(c, "never committed")).toThrow("disk full")

    // The staging directory is residue, not a namespace: reads still report legacy.
    expect(fs.readdirSync(path.join(c.rootDir, PROMPT_STORE_DIR)).every((name) => name.startsWith(".staging-"))).toBe(true)
    expect(read(c)).toEqual(legacy)
    expect(save(c, "committed").outcome).toBe("published")
    expect(selectedContent(read(c))).toBe("committed")
  })

  it("AC-8: a failed pointer publication keeps the old selection; its orphan version is never current, listed or restorable", () => {
    const c = ctx()
    const first = save(c, "version A").state
    failNextRename("pointer failed")
    expect(() => save(c, "version B")).toThrow("pointer failed")

    // B's immutable bytes and metadata exist on disk and are newer, yet they are not history.
    const versionFiles = fs.readdirSync(path.join(nsDir(c), "versions")).filter((name) => name.endsWith(".json"))
    expect(versionFiles).toHaveLength(2)
    const orphanId = versionFiles.map((name) => name.slice(0, -".json".length)).find((id) => id !== selectedId(first))!
    expect(read(c)).toEqual(first)
    expect(list(c).map((v) => v.versionId)).toEqual([selectedId(first)])
    expect(code(() => restorePromptVersion(c, BOOK, { ...loaded(c), versionId: orphanId }))).toBe("PROMPT_VERSION_NOT_FOUND")
  })

  it("AC-8: interrupted or stray files in versions/ and selections/ cannot poison reads, listing or later publications", () => {
    const c = ctx()
    const first = save(c, "version A").state
    // A crash mid-write leaves truncated metadata; a stray file is not even an id.
    for (const dir of ["versions", "selections"]) {
      fs.writeFileSync(path.join(nsDir(c), dir, `${crypto.randomUUID()}.json`), '{"format": 1, "versi')
      fs.writeFileSync(path.join(nsDir(c), dir, "notes.json"), "not a record")
    }
    fs.writeFileSync(path.join(nsDir(c), "versions", `${crypto.randomUUID()}.liquid`), "bytes without metadata")

    expect(read(c)).toEqual(first)
    expect(list(c).map((v) => v.versionId)).toEqual([selectedId(first)])
    const second = save(c, "version B").state
    expect(list(c).map((v) => v.versionId)).toEqual([selectedId(first), selectedId(second)])
    expect(restorePromptVersion(c, BOOK, { ...loaded(c), versionId: selectedId(first) }).outcome).toBe("published")
  })

  it("AC-8: an error after the commit has an unknown outcome; a re-read shows the commit and the retry is a no-op", () => {
    const c = ctx()
    // First namespace: the directory rename took effect, then the call failed.
    failNextRename("EIO after rename", true)
    expect(() => save(c, "version A")).toThrow("EIO after rename")
    expect(selectedContent(read(c))).toBe("version A")
    // Pointer replacement: same, on an existing namespace.
    failNextRename("EIO after rename", true)
    expect(() => save(c, "version B")).toThrow("EIO after rename")
    const committed = read(c)
    expect(selectedContent(committed)).toBe("version B")

    const before = tree(c.rootDir)
    expect(save(c, "version B")).toEqual({ outcome: "noop", state: committed })
    expect(tree(c.rootDir)).toEqual(before)
    expect(list(c)).toHaveLength(2)
  })

  it("AC-8: cyclic committed history is corrupt and traversal stays bounded", () => {
    const c = ctx()
    const first = save(c, "version A").state
    const second = save(c, "version B").state
    if (first.state !== "materialized" || second.state !== "materialized") throw new Error("expected materialized states")
    const selections = path.join(nsDir(c), "selections")
    fs.writeFileSync(path.join(selections, `${first.selection.selectionId}.json`), JSON.stringify({
      ...first.selection,
      previousSelectionId: second.selection.selectionId,
    }))

    // A removed generation guard must fail this test promptly, never hang the runner.
    const readFile = fs.readFileSync
    let selectionReads = 0
    vi.spyOn(fs, "readFileSync").mockImplementation((file, options) => {
      if (typeof file === "string" && file.startsWith(`${selections}${path.sep}`) && ++selectionReads > 6) {
        throw new Error("cyclic history exceeded the test read bound")
      }
      return readFile(file, options)
    })
    const error = caught(() => list(c))
    expect(error?.code).toBe("PROMPT_STORE_CORRUPT")
    expect(error?.message).toContain("Prompt selection history is broken")
    expect(selectionReads).toBeLessThanOrEqual(3)
  })

  it("AC-8: same-length corruption of selected content is refused by its recorded digest", () => {
    const c = ctx()
    const selected = save(c, "version A").state
    const file = path.join(nsDir(c), "versions", `${selectedId(selected)}.liquid`)
    const before = fs.readFileSync(file)
    const damaged = Buffer.from(before)
    damaged[0] = damaged[0]! ^ 1
    fs.writeFileSync(file, damaged)
    expect(fs.statSync(file).size).toBe(before.length)
    expect(code(() => read(c))).toBe("PROMPT_STORE_CORRUPT")
  })

  it("AC-9: an exclusive version-id collision fails without overwriting retained bytes", () => {
    const c = ctx()
    const selected = save(c, "version A").state
    const before = tree(c.rootDir)
    vi.spyOn(crypto, "randomUUID").mockReturnValue(selectedId(selected) as ReturnType<typeof crypto.randomUUID>)
    expect(() => save(c, "version B")).toThrow(/EEXIST/)
    expect(tree(c.rootDir)).toEqual(before)
    expect(read(c)).toEqual(selected)
    expect(list(c)).toHaveLength(1)
  })

  it("AC-8: a missing or corrupt pointer, record or version is an error, never legacy or another version", () => {
    const c = ctx()
    const state = save(c, "version A").state
    const versionId = selectedId(state)
    const pointer = path.join(nsDir(c), "current.json")
    const pointerBytes = fs.readFileSync(pointer)

    fs.writeFileSync(path.join(nsDir(c), "versions", `${versionId}.liquid`), "tampered")
    expect(code(() => read(c))).toBe("PROMPT_STORE_CORRUPT")
    fs.writeFileSync(path.join(nsDir(c), "versions", `${versionId}.liquid`), "version A")

    fs.writeFileSync(pointer, "{not json")
    expect(code(() => read(c))).toBe("PROMPT_STORE_CORRUPT")
    fs.rmSync(pointer)
    expect(code(() => read(c))).toBe("PROMPT_STORE_CORRUPT")
    expect(code(() => resetPromptSelection(c, BOOK, { expectedRevision: state.revision, boundInputsDigest: BOUND }))).toBe(
      "PROMPT_STORE_CORRUPT",
    )
    // A pointer whose generation is not its record's.
    const parsedPointer = JSON.parse(pointerBytes.toString("utf8")) as { generation: number }
    fs.writeFileSync(pointer, JSON.stringify({ ...parsedPointer, generation: parsedPointer.generation + 1 }))
    expect(code(() => read(c))).toBe("PROMPT_STORE_CORRUPT")
    fs.writeFileSync(pointer, pointerBytes)
    expect(read(c)).toEqual(state)

    // A record of the wrong kind for its scope: a book namespace cannot be "shipped-default".
    if (state.state !== "materialized") throw new Error("expected a materialized state")
    const recordFile = path.join(nsDir(c), "selections", `${state.selection.selectionId}.json`)
    const recordBytes = fs.readFileSync(recordFile)
    const { format, selectionId, generation, previousSelectionId, createdAt } = state.selection
    const foreign = { format, selectionId, generation, previousSelectionId, createdAt, kind: "shipped-default", cause: "reset" }
    fs.writeFileSync(recordFile, JSON.stringify(foreign))
    expect(code(() => read(c))).toBe("PROMPT_STORE_CORRUPT")
    fs.writeFileSync(recordFile, recordBytes)

    fs.rmSync(path.join(nsDir(c), "namespace.json"))
    expect(code(() => read(c))).toBe("PROMPT_STORE_CORRUPT")
  })
})

describe("prompt store: revisions", () => {
  it("AC-5: a missing revision is refused and a stale one conflicts, with no change to the store", () => {
    const c = ctx()
    const stale = save(c, "version A").state
    const current = save(c, "version B").state
    const before = tree(c.rootDir)
    const input = {
      boundInputsDigest: BOUND,
      content: "version C",
      intent: "save",
      savedModel: null,
      shippedBase: UNKNOWN,
      currentEffectiveContentSha256: null,
    } as const

    for (const expectedRevision of [undefined, null, ""]) {
      expect(code(() => savePromptVersion(c, BOOK, asSave({ ...input, expectedRevision })))).toBe("PROMPT_REVISION_REQUIRED")
      expect(code(() => resetPromptSelection(c, BOOK, asReset({ expectedRevision, boundInputsDigest: BOUND })))).toBe("PROMPT_REVISION_REQUIRED")
      expect(
        code(() => restorePromptVersion(c, BOOK, asRestore({ expectedRevision, boundInputsDigest: BOUND, versionId: crypto.randomUUID() }))),
      ).toBe("PROMPT_REVISION_REQUIRED")
    }
    const conflict = caught(() => savePromptVersion(c, BOOK, { ...input, expectedRevision: stale.revision }))
    expect(conflict?.code).toBe("PROMPT_CONFLICT")
    expect(conflict?.current).toEqual(current)
    expect(code(() => resetPromptSelection(c, BOOK, { expectedRevision: stale.revision, boundInputsDigest: BOUND }))).toBe("PROMPT_CONFLICT")
    expect(tree(c.rootDir)).toEqual(before)
  })

  it("AC-5: a legacy revision binds the captured legacy inputs and dies with the first managed publication", () => {
    const c = ctx()
    const legacy = read(c)
    expect(read(c, BOOK, sha("legacy inputs changed")).revision).not.toBe(legacy.revision)
    const input = { content: "edit", intent: "save", savedModel: null, shippedBase: UNKNOWN, currentEffectiveContentSha256: null } as const
    expect(
      code(() => savePromptVersion(c, BOOK, { ...input, expectedRevision: legacy.revision, boundInputsDigest: sha("legacy inputs changed") })),
    ).toBe("PROMPT_CONFLICT")
    expect(fs.existsSync(path.join(c.rootDir, PROMPT_STORE_DIR))).toBe(false)

    resetPromptSelection(c, BOOK, { expectedRevision: legacy.revision, boundInputsDigest: BOUND })
    expect(code(() => savePromptVersion(c, BOOK, { ...input, expectedRevision: legacy.revision, boundInputsDigest: BOUND }))).toBe(
      "PROMPT_CONFLICT",
    )
  })

  it("AC-6: a managed A→B→A sequence is a new generation and revision (generation only; no concurrency claim)", () => {
    const c = ctx()
    const a1 = save(c, "version A").state
    const versionA = a1.state === "materialized" ? a1.selected!.metadata : undefined
    save(c, "version B")
    const a2 = restorePromptVersion(c, BOOK, { ...loaded(c), versionId: versionA!.versionId }).state

    expect(selectedContent(a2)).toBe("version A")
    expect([a1, a2].map((s) => (s.state === "materialized" ? s.generation : 0))).toEqual([1, 3])
    expect(a2.revision).not.toBe(a1.revision)
    expect(code(() => resetPromptSelection(c, BOOK, { expectedRevision: a1.revision, boundInputsDigest: BOUND }))).toBe("PROMPT_CONFLICT")
    // Restore selected the retained version; it did not rewrite or duplicate it.
    expect(a2.state === "materialized" && a2.selected?.metadata).toEqual(versionA)
    expect(list(c)).toHaveLength(2)

    // Restoring the version that is already selected is still a new generation and revision.
    const a3 = restorePromptVersion(c, BOOK, { ...loaded(c), versionId: versionA!.versionId })
    expect(a3).toMatchObject({ outcome: "published", state: { generation: 4 } })
    expect(a3.state.revision).not.toBe(a2.revision)
    expect(code(() => resetPromptSelection(c, BOOK, { expectedRevision: a2.revision, boundInputsDigest: BOUND }))).toBe("PROMPT_CONFLICT")
  })

  it("AC-5: revisions bind the adapter-supplied root identity; a copied root with the same identity is indistinguishable", () => {
    const c = ctx()
    const state = save(c, "version A").state
    expect(read({ ...c, rootId: "book-2" }).revision).not.toBe(state.revision)
    expect(code(() => resetPromptSelection({ ...c, rootId: "book-2" }, BOOK, { expectedRevision: state.revision, boundInputsDigest: BOUND }))).toBe(
      "PROMPT_CONFLICT",
    )

    // Documented B1 limitation: nothing in the files identifies the root, so a
    // byte copy presented under the same identity accepts the source's revision.
    const copy = ctx(tmp("copy"))
    fs.cpSync(c.rootDir, copy.rootDir, { recursive: true })
    expect(read(copy).revision).toBe(state.revision)
    // Unsupported identities are refused rather than normalized.
    expect(code(() => read({ ...c, rootId: "/abs/path" }))).toBe("PROMPT_INVALID_INPUT")
  })
})

describe("prompt store: no-op, create, reset and restore", () => {
  it("AC-7: a Save is a no-op only against the current effective content, which the caller must supply", () => {
    const c = ctx()
    // Legacy book with its own override X in effect. Saving the inherited global text Y
    // is a real change: it must publish, not be reported as a no-op against Y.
    const published = save(c, "inherited global Y", { currentEffectiveContentSha256: sha("book override X") })
    expect(published.outcome).toBe("published")
    expect(selectedContent(read(c))).toBe("inherited global Y")

    // Legacy, the effective content really is the saved text: nothing is created.
    const other = ctx()
    expect(save(other, "generic text", { currentEffectiveContentSha256: sha("generic text") }).outcome).toBe("noop")
    expect(fs.existsSync(path.join(other.rootDir, PROMPT_STORE_DIR))).toBe(false)

    // The digest is required: leaving it out is refused instead of silently versioning.
    expect(code(() => save(other, "generic text", { currentEffectiveContentSha256: undefined }))).toBe("PROMPT_INVALID_INPUT")
    expect(code(() => save(other, "generic text", { currentEffectiveContentSha256: "not a digest" }))).toBe("PROMPT_INVALID_INPUT")
    expect(fs.existsSync(path.join(other.rootDir, PROMPT_STORE_DIR))).toBe(false)

    // A selected version is authoritative: an identical Save is a no-op whatever digest is supplied.
    const before = tree(c.rootDir)
    const again = save(c, "inherited global Y", { currentEffectiveContentSha256: sha("something else") })
    expect(again).toEqual({ outcome: "noop", state: published.state })
    expect(tree(c.rootDir)).toEqual(before)
  })

  it("AC-7: after Use default, saving the inherited bytes is a no-op and saving anything else publishes", () => {
    const c = ctx()
    save(c, "book edit")
    const reset = resetPromptSelection(c, BOOK, loaded(c))
    const before = tree(c.rootDir)
    const inherited = { currentEffectiveContentSha256: sha("inherited text") }
    expect(save(c, "inherited text", inherited)).toEqual({ outcome: "noop", state: reset.state })
    expect(tree(c.rootDir)).toEqual(before)
    expect(save(c, "book edit", inherited)).toMatchObject({ outcome: "published", state: { generation: 3 } })
  })

  it("AC-7: create-variant materializes only a missing global model target and never overwrites a selection", () => {
    const c = ctx()
    const inherited = { currentEffectiveContentSha256: sha("generic text") }
    // An ordinary Save of the inherited text creates nothing; the explicit action materializes it.
    expect(save(c, "generic text", inherited, GLOBAL_SOL).outcome).toBe("noop")
    const created = save(c, "generic text", { ...inherited, intent: "create-variant" }, GLOBAL_SOL)
    expect(created.outcome).toBe("published")
    expect(selectedContent(read(c, GLOBAL_SOL))).toBe("generic text")
    expect(list(c, GLOBAL_SOL).map((v) => v.origin)).toEqual(["create-variant"])

    // A retry after an ambiguous outcome re-reads and creates no duplicate version.
    const before = tree(c.rootDir)
    for (const intent of ["save", "create-variant"]) {
      expect(save(c, "generic text", { intent }, GLOBAL_SOL)).toEqual({ outcome: "noop", state: created.state })
    }
    expect(tree(c.rootDir)).toEqual(before)

    // The user edits the variant. A late Create retry that re-reads the revision must not replace the edit.
    const edited = save(c, "user edit", {}, GLOBAL_SOL).state
    const afterEdit = tree(c.rootDir)
    const refused = caught(() => save(c, "generic text", { ...inherited, intent: "create-variant" }, GLOBAL_SOL))
    expect(refused?.code).toBe("PROMPT_VARIANT_EXISTS")
    expect(refused?.current).toEqual(edited)
    // Also refused once the namespace exists with nothing selected (after Use default).
    resetPromptSelection(c, GLOBAL_SOL, loaded(c, GLOBAL_SOL))
    const afterReset = tree(c.rootDir)
    expect(code(() => save(c, "generic text", { ...inherited, intent: "create-variant" }, GLOBAL_SOL))).toBe("PROMPT_VARIANT_EXISTS")
    expect(tree(c.rootDir)).toEqual(afterReset)
    expect(Object.keys(afterReset).length).toBe(Object.keys(afterEdit).length + 1)

    // There is no variant to create for a book family or the global generic candidate.
    for (const target of [BOOK, GLOBAL_GENERIC]) {
      const fresh = ctx()
      expect(code(() => save(fresh, "generic text", { intent: "create-variant" }, target))).toBe("PROMPT_INVALID_INPUT")
      expect(fs.readdirSync(fresh.rootDir)).toEqual([])
    }
  })

  it("AC-9: reset and restore retain every version with its saved-model label and known/unknown provenance", () => {
    const c = ctx()
    save(c, "sol edit", { shippedBase: { status: "known", identity: "release-1.4.0" } })
    save(c, "luna edit", { savedModel: "openai:gpt-6-luna" })
    const reset = resetPromptSelection(c, BOOK, loaded(c))
    expect(reset.state).toMatchObject({ state: "materialized", generation: 3, selected: null, selection: { kind: "inherit" } })
    expect(resetPromptSelection(c, BOOK, loaded(c))).toEqual({ outcome: "noop", state: reset.state })

    const versions = list(c)
    expect(versions.map((v) => [v.savedModel, v.shippedBase.status])).toEqual([
      ["openai:gpt-6.1-sol", "known"],
      ["openai:gpt-6-luna", "unknown"],
    ])
    const sol = versions[0]!
    const restored = restorePromptVersion(c, BOOK, { ...loaded(c), versionId: sol.versionId })
    expect(restored.state).toMatchObject({ generation: 4, selected: { content: "sol edit", metadata: sol }, selection: { cause: "restore" } })
    expect(list(c)).toEqual(versions)

    expect(code(() => restorePromptVersion(c, BOOK, { ...loaded(c), versionId: crypto.randomUUID() }))).toBe("PROMPT_VERSION_NOT_FOUND")
    // Global Use default is a shipped-default selection, distinct from book inherit.
    save(c, "global sol edit", {}, GLOBAL_SOL)
    const globalReset = resetPromptSelection(c, GLOBAL_SOL, loaded(c, GLOBAL_SOL))
    expect(globalReset.state).toMatchObject({ selected: null, selection: { kind: "shipped-default" } })
    expect(list(c, GLOBAL_SOL)).toHaveLength(1)
  })

  it("AC-14: an unresolved family reads its immutable snapshot with unknown provenance until explicitly resolved", () => {
    const c = ctx()
    const entries = [
      { candidate: { kind: "generic" } as const, content: "base copy", savedModel: null },
      { candidate: SOL, content: "sol copy", savedModel: SOL.modelId },
    ]
    const input = { ...loaded(c), entries }
    expect(code(() => publishUnresolvedSnapshot(c, BOOK, { ...input, entries: [entries[0]!, entries[0]!] }))).toBe("PROMPT_INVALID_INPUT")
    const unresolved = publishUnresolvedSnapshot(c, BOOK, input).state
    if (unresolved.state !== "unresolved") throw new Error("expected an unresolved state")
    expect(unresolved.snapshot.map((e) => [e.candidate.kind, e.content, e.metadata.origin, e.metadata.shippedBase.status])).toEqual([
      ["generic", "base copy", "legacy-snapshot", "unknown"],
      ["model", "sol copy", "legacy-snapshot", "unknown"],
    ])
    expect(read(c)).toEqual(unresolved)
    expect(code(() => publishUnresolvedSnapshot(c, BOOK, { ...input, expectedRevision: unresolved.revision }))).toBe("PROMPT_INVALID_INPUT")

    // Resolving with the same bytes still publishes: unresolved is not an active edit.
    const resolved = save(c, "base copy", { currentEffectiveContentSha256: sha("base copy") })
    expect(resolved).toMatchObject({ outcome: "published", state: { state: "materialized", generation: 2 } })
    expect(list(c)).toHaveLength(3)

    // Restore also resolves, by selecting a snapshot version of the committed history.
    const other = ctx()
    const pending = publishUnresolvedSnapshot(other, BOOK, { ...loaded(other), entries }).state
    if (pending.state !== "unresolved") throw new Error("expected an unresolved state")
    const solCopy = pending.snapshot[1]!.metadata
    const restored = restorePromptVersion(other, BOOK, { ...loaded(other), versionId: solCopy.versionId })
    expect(restored.state).toMatchObject({ state: "materialized", generation: 2, selected: { content: "sol copy", metadata: solCopy } })
    expect(list(other)).toHaveLength(2)
  })

  it("AC-14: a global namespace holds one candidate, so its snapshot must be exactly that candidate", () => {
    const c = ctx()
    const generic = { candidate: { kind: "generic" } as const, content: "base copy", savedModel: null }
    const sol = { candidate: SOL, content: "sol copy", savedModel: SOL.modelId }
    const luna = { candidate: { kind: "model", modelId: "openai:gpt-6-luna" } as const, content: "luna copy", savedModel: null }
    const publishTo = (target: PromptNamespaceTarget, entries: UnresolvedSnapshotInput["entries"]) =>
      publishUnresolvedSnapshot(c, target, { ...loaded(c, target), entries })

    // Several candidates, another model, or the generic candidate are not this namespace's candidate.
    for (const entries of [[generic, sol], [luna], [generic]]) expect(code(() => publishTo(GLOBAL_SOL, entries))).toBe("PROMPT_INVALID_INPUT")
    expect(code(() => publishTo(GLOBAL_GENERIC, [sol]))).toBe("PROMPT_INVALID_INPUT")
    expect(fs.readdirSync(c.rootDir)).toEqual([])

    const published = publishTo(GLOBAL_SOL, [sol]).state
    expect(published).toMatchObject({ state: "unresolved", snapshot: [{ candidate: SOL, content: "sol copy" }] })

    // A stored global record naming another candidate is corrupt, not served.
    if (published.state !== "unresolved") throw new Error("expected an unresolved state")
    const recordFile = path.join(nsDir(c, GLOBAL_SOL), "selections", `${published.selection.selectionId}.json`)
    const record = { ...published.selection, snapshot: [{ ...published.selection.snapshot[0]!, candidate: luna.candidate }] }
    fs.writeFileSync(recordFile, JSON.stringify(record))
    expect(code(() => read(c, GLOBAL_SOL))).toBe("PROMPT_STORE_CORRUPT")
  })
})

describe("prompt store: schema contract", () => {
  it("whole mutation inputs are validated: unknown keys, wrong shapes and oversized snapshots are PROMPT_INVALID_INPUT", () => {
    const c = ctx()
    const revision = loaded(c)
    const entry = { candidate: { kind: "generic" }, content: "base copy", savedModel: null }
    const manyEntries = Array.from({ length: PROMPT_SNAPSHOT_MAX_ENTRIES + 1 }, (_, index) => ({
      candidate: { kind: "model", modelId: `openai:model-${index}` },
      content: "copy",
      savedModel: null,
    }))

    expect(code(() => save(c, "x", { surprise: true }))).toBe("PROMPT_INVALID_INPUT")
    expect(code(() => save(c, "x", { intent: "overwrite" }))).toBe("PROMPT_INVALID_INPUT")
    expect(code(() => savePromptVersion(c, BOOK, asSave(null)))).toBe("PROMPT_INVALID_INPUT")
    expect(code(() => resetPromptSelection(c, BOOK, asReset({ ...revision, versionId: crypto.randomUUID() })))).toBe("PROMPT_INVALID_INPUT")
    expect(code(() => restorePromptVersion(c, BOOK, asRestore({ ...revision })))).toBe("PROMPT_INVALID_INPUT")
    for (const entries of ["not an array", null, [], [{ ...entry, extra: 1 }], manyEntries]) {
      expect(code(() => publishUnresolvedSnapshot(c, BOOK, asSnapshot({ ...revision, entries })))).toBe("PROMPT_INVALID_INPUT")
    }
    // Roots and write contexts are schemas too.
    expect(code(() => savePromptVersion({ ...c, beforeCommit: () => undefined } as PromptStoreWriteContext, BOOK, asSave({})))).toBe(
      "PROMPT_INVALID_INPUT",
    )
    expect(code(() => readPromptNamespace(c, BOOK, BOUND))).toBe("PROMPT_INVALID_INPUT")
    expect(fs.readdirSync(c.rootDir)).toEqual([])
  })

  it("PromptNamespaceState accepts only consistent combinations", () => {
    const c = ctx()
    const materialized = save(c, "version A").state
    const inherit = resetPromptSelection(c, BOOK, loaded(c)).state
    const other = ctx()
    const entries = [{ candidate: { kind: "generic" } as const, content: "base copy", savedModel: null }, { candidate: SOL, content: "sol copy", savedModel: null }]
    const unresolved = publishUnresolvedSnapshot(other, BOOK, { ...loaded(other), entries }).state
    if (materialized.state !== "materialized" || inherit.state !== "materialized" || unresolved.state !== "unresolved") {
      throw new Error("unexpected states")
    }
    for (const state of [materialized, inherit, unresolved]) expect(PromptNamespaceState.safeParse(state).success).toBe(true)

    const impossible: unknown[] = [
      { ...materialized, selected: null }, // a version record without its version
      { ...inherit, selected: materialized.selected }, // an inherit record with a selected version
      { ...materialized, selection: unresolved.selection }, // materialized with an unresolved record
      { ...unresolved, selection: materialized.selection }, // unresolved with a version record
      { ...materialized, generation: materialized.generation + 1 }, // generation that is not the record's
      { ...materialized, selection: { ...materialized.selection, versionId: crypto.randomUUID() } },
      { ...unresolved, snapshot: [unresolved.snapshot[0]] }, // snapshot that is not the record's
      { ...unresolved, snapshot: [unresolved.snapshot[1], unresolved.snapshot[0]] },
      { ...materialized, extra: true },
    ]
    for (const state of impossible) expect(PromptNamespaceState.safeParse(state).success).toBe(false)
  })
})

describe("prompt store: containment", () => {
  it("AC-10: all six shipped include partials are accepted families and can be saved", () => {
    const c = ctx()
    const partials = ["_learner_response_controls", "_reading_direction", "_render_fidelity", "_render_node", "_setup_recommender_words", "_text_direction"]
    for (const family of partials) {
      expect(PromptFamilyName.safeParse(family).success).toBe(true)
      const target: PromptNamespaceTarget = { scope: "book", family }
      expect(save(c, `edit for ${family}`, {}, target).outcome).toBe("published")
      expect(selectedContent(read(c, target))).toBe(`edit for ${family}`)
    }
  })

  it("AC-10: invalid names, candidates, revisions, content and version ids are refused before any write", () => {
    const c = ctx()
    const revision = read(c).revision
    const bad: unknown[] = [
      { scope: "book", family: "../escape" },
      { scope: "book", family: "page__sectioning" },
      { scope: "book", family: "__render_node" },
      { scope: "book", family: "_" },
      { scope: "book", family: "_render__node" },
      { scope: "book", family: "page_sectioning", candidate: SOL },
      { scope: "global", family: "page_sectioning", candidate: { ...SOL, modelKey: "openai_gpt_6_1_sol" } },
      { scope: "global", family: "page_sectioning", candidate: { kind: "model", modelId: " openai:gpt-6.1-sol" } },
      { scope: "global", family: "page_sectioning", candidate: { kind: "model", modelId: "../../outside" } },
      { scope: "global", family: "page_sectioning" },
    ]
    for (const target of bad) expect(code(() => readPromptNamespace(rootOf(c), target, BOUND))).toBe("PROMPT_INVALID_INPUT")
    expect(code(() => save(c, ""))).toBe("PROMPT_INVALID_INPUT")
    expect(code(() => save(c, "lone \ud800 surrogate"))).toBe("PROMPT_INVALID_INPUT")
    expect(code(() => save(c, "x", { expectedRevision: "latest" }))).toBe("PROMPT_INVALID_INPUT")
    expect(code(() => save({ ...c, externallySerialized: false as unknown as true }, "x"))).toBe("PROMPT_INVALID_INPUT")
    expect(code(() => save({ ...c, legacyRetentionVerified: false as unknown as true }, "x"))).toBe("PROMPT_INVALID_INPUT")
    expect(
      code(() => restorePromptVersion(c, BOOK, { expectedRevision: revision, boundInputsDigest: BOUND, versionId: "../../outside" })),
    ).toBe("PROMPT_INVALID_INPUT")
    expect(fs.readdirSync(c.rootDir)).toEqual([])

    // A root that is a file is refused. A root where nothing exists holds no namespace: a read is
    // legacy (the same revision an empty root gives) and writes nothing; a dangling link is refused.
    const file = path.join(c.rootDir, "not-a-directory")
    fs.writeFileSync(file, "x")
    expect(code(() => read(ctx(file)))).toBe("PROMPT_INVALID_INPUT")
    const missing = path.join(c.rootDir, "missing")
    const absent = read(ctx(missing))
    expect(absent.state).toBe("legacy")
    expect(absent.revision).toBe(read(ctx(fs.mkdtempSync(path.join(c.rootDir, "empty-")), "book-1")).revision)
    expect(fs.existsSync(missing)).toBe(false)
    const dangling = path.join(c.rootDir, "dangling")
    fs.symlinkSync(path.join(c.rootDir, "nowhere"), dangling)
    expect(code(() => read(ctx(dangling)))).toBe("PROMPT_INVALID_INPUT")
  })

  it("AC-10: model ids keep their exact identity; ids differing by case or punctuation never share a namespace", () => {
    const c = ctx()
    const variants = ["openai:gpt-6.1-sol", "openai:GPT-6.1-Sol", "openai:gpt-6-1-sol", "azure:My-Deployment", "azure:my-deployment"]
    const targets = variants.map((modelId): PromptNamespaceTarget => ({ scope: "global", family: "page_sectioning", candidate: { kind: "model", modelId } }))
    for (const target of targets) save(c, `edit for ${promptNamespaceKey(target)}`, {}, target)

    // One namespace each, with names that stay distinct on a case-insensitive filesystem.
    const keys = targets.map(promptNamespaceKey)
    expect(new Set(keys.map((key) => key.toLowerCase())).size).toBe(variants.length)
    expect(fs.readdirSync(path.join(c.rootDir, PROMPT_STORE_DIR)).sort()).toEqual([...keys].sort())
    for (const key of keys) expect(key).toMatch(/^page_sectioning__[a-f0-9]{64}$/)
    targets.forEach((target, index) => {
      expect(selectedContent(read(c, target))).toBe(`edit for ${keys[index]}`)
      // The exact id, not a lower-cased form, is what the marker and state retain.
      const marker = JSON.parse(fs.readFileSync(path.join(nsDir(c, target), "namespace.json"), "utf8")) as { target: PromptNamespaceTarget }
      expect(marker.target).toEqual(target)
    })
  })

  it("AC-10: a namespace whose marker names another identity is never served or written", () => {
    const c = ctx()
    const upper: PromptNamespaceTarget = { scope: "global", family: "page_sectioning", candidate: { kind: "model", modelId: "openai:GPT-6.1-Sol" } }
    save(c, "sol edit", {}, GLOBAL_SOL)
    // Stand-in for a key collision: SOL's namespace sits where the other id's key points.
    fs.renameSync(nsDir(c, GLOBAL_SOL), nsDir(c, upper))
    const before = tree(c.rootDir)
    expect(code(() => read(c, upper))).toBe("PROMPT_CANDIDATE_COLLISION")
    expect(code(() => save(c, "other edit", {}, upper))).toBe("PROMPT_CANDIDATE_COLLISION")
    expect(code(() => list(c, upper))).toBe("PROMPT_CANDIDATE_COLLISION")
    expect(tree(c.rootDir)).toEqual(before)
  })

  it.skipIf(process.platform === "win32")("AC-10: a child symlink below a valid root is refused and nothing is written outside", () => {
    const outside = tmp("outside")
    const expectNoOutsideWrite = () => expect(fs.readdirSync(outside)).toEqual([])

    // Store directory itself is a link, before any namespace exists.
    const linkedStore = ctx()
    fs.symlinkSync(outside, path.join(linkedStore.rootDir, PROMPT_STORE_DIR))
    expect(code(() => read(linkedStore))).toBe("PROMPT_PATH_UNSAFE")
    expect(code(() => save(linkedStore, "escape"))).toBe("PROMPT_PATH_UNSAFE")
    expectNoOutsideWrite()

    // Namespace directory is a link.
    const linkedNamespace = ctx()
    fs.mkdirSync(path.join(linkedNamespace.rootDir, PROMPT_STORE_DIR))
    fs.symlinkSync(outside, nsDir(linkedNamespace))
    expect(code(() => save(linkedNamespace, "escape"))).toBe("PROMPT_PATH_UNSAFE")
    expectNoOutsideWrite()

    // A committed namespace whose versions/selections directory is swapped for a link.
    for (const child of ["versions", "selections"]) {
      const c = ctx()
      const state = save(c, "version A").state
      fs.renameSync(path.join(nsDir(c), child), path.join(c.rootDir, `moved-${child}`))
      fs.symlinkSync(outside, path.join(nsDir(c), child))
      const input = { expectedRevision: state.revision, boundInputsDigest: BOUND }
      expect(code(() => save(c, "version B"))).toBe("PROMPT_PATH_UNSAFE")
      expect(code(() => resetPromptSelection(c, BOOK, input))).toBe("PROMPT_PATH_UNSAFE")
      expect(code(() => list(c))).toBe("PROMPT_PATH_UNSAFE")
      expectNoOutsideWrite()
    }

    // A pointer, marker, selection record or version file that is a link is not read through.
    const linkedFiles = (c: PromptStoreWriteContext, state: PromptNamespaceState) => [
      path.join(nsDir(c), "current.json"),
      path.join(nsDir(c), "namespace.json"),
      path.join(nsDir(c), "selections", `${state.state === "materialized" ? state.selection.selectionId : ""}.json`),
      path.join(nsDir(c), "versions", `${selectedId(state)}.liquid`),
    ]
    for (const index of [0, 1, 2, 3]) {
      const c = ctx()
      const state = save(c, "version A").state
      const file = linkedFiles(c, state)[index]!
      const copy = path.join(outside, `copy-${index}`)
      fs.renameSync(file, copy)
      fs.symlinkSync(copy, file)
      expect(code(() => read(c))).toBe("PROMPT_PATH_UNSAFE")
      expect(code(() => save(c, "version B"))).toBe("PROMPT_PATH_UNSAFE")
      fs.rmSync(copy)
    }
    expectNoOutsideWrite()
  })
})

describe("the guarded managed change (SPEC-0011 D)", () => {
  it("refuses a global target and a namespace without marker evidence before any write, never running the guard", () => {
    const c = ctx()
    let ran = 0
    const guard = () => { ran++ }
    const input = (target: PromptNamespaceTarget) => ({ ...loaded(c, target), content: "G", intent: "save", savedModel: null, shippedBase: UNKNOWN, currentEffectiveContentSha256: null })
    save(c, "A", {}, GLOBAL_SOL)
    save(c, "A")
    const before = fs.readdirSync(path.join(c.rootDir, PROMPT_STORE_DIR), { recursive: true }).sort()
    for (const target of [GLOBAL_SOL, BOOK]) {
      for (const [kind, raw] of [["save", input(target)], ["reset", loaded(c, target)], ["restore", { ...loaded(c, target), versionId: list(c, target)[0]!.versionId }]] as const) {
        expect(() => mutateMaterializedBookFamily(c, target, kind, raw, guard)).toThrow(expect.objectContaining({ code: "PROMPT_INVALID_INPUT" }))
      }
    }
    expect(() => mutateMaterializedBookFamily(c, BOOK, "save", input(BOOK), undefined as never)).toThrow(expect.objectContaining({ code: "PROMPT_INVALID_INPUT" }))
    expect(ran).toBe(0)
    expect(fs.readdirSync(path.join(c.rootDir, PROMPT_STORE_DIR), { recursive: true }).sort()).toEqual(before)
  })
})

describe("a legacy resolution outside a materialized book family (SPEC-0011 D F2)", () => {
  it("is refused for a global target, a book namespace without marker evidence and create-variant, before any write", () => {
    const c = ctx()
    const evidence = { format: "legacy-evidence-v1", family: "page_sectioning", entries: [], digest: sha(JSON.stringify(["legacy-evidence-v1", "page_sectioning", []])) }
    const legacyResolution = { legacyEvidence: evidence, copies: [] }
    save(c, "A", {}, GLOBAL_SOL)
    save(c, "A")
    const before = fs.readdirSync(path.join(c.rootDir, PROMPT_STORE_DIR), { recursive: true }).sort()
    for (const target of [GLOBAL_SOL, BOOK]) {
      expect(caught(() => save(c, "B", { legacyResolution }, target))?.code).toBe("PROMPT_INVALID_INPUT")
      expect(caught(() => resetPromptSelection(c, target, asReset({ ...loaded(c, target), legacyResolution })))?.code).toBe("PROMPT_INVALID_INPUT")
      expect(caught(() => restorePromptVersion(c, target, asRestore({ ...loaded(c, target), copy: 0, legacyResolution: { ...legacyResolution, copies: [] } })))?.code).toBe("PROMPT_INVALID_INPUT")
    }
    expect(caught(() => save(c, "B", { intent: "create-variant", legacyResolution }, GLOBAL_SOL))?.code).toBe("PROMPT_INVALID_INPUT")
    expect(fs.readdirSync(path.join(c.rootDir, PROMPT_STORE_DIR), { recursive: true }).sort()).toEqual(before)
  })
})
