import { afterEach, describe, expect, it } from "vitest"
import crypto from "node:crypto"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { PromptNamespaceState, type PromptNamespaceTarget } from "@adt/types"
import {
  PROMPT_STORE_DIR,
  PromptStoreError,
  type PromptStoreWriteContext,
  listPromptVersions,
  publishUnresolvedSnapshot,
  readPromptNamespace,
  resetPromptSelection,
  restorePromptVersion,
  savePromptVersion,
} from "../prompt-store.js"

// SPEC-0011 slice B1 (#1366). Real directories, no mocks. Every mutation here runs
// from one synchronous caller: these tests make no cross-process or concurrency claim.

const sha = (text: string) => crypto.createHash("sha256").update(text).digest("hex")
const BOUND = sha("legacy inputs")
const BOOK: PromptNamespaceTarget = { scope: "book", family: "page_sectioning" }
const SOL = { kind: "model", modelId: "openai:gpt-6.1-sol", modelKey: "openai_gpt_6_1_sol" } as const
const GLOBAL_SOL: PromptNamespaceTarget = { scope: "global", family: "page_sectioning", candidate: SOL }
const UNKNOWN = { status: "unknown" } as const

const dirs: string[] = []
function tmp(name: string): string {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), `prompt-store-${name}-`)))
  dirs.push(dir)
  return dir
}
afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

function ctx(rootDir = tmp("root"), rootId = "book-1"): PromptStoreWriteContext {
  return { rootDir, rootId, externallySerialized: true }
}
const read = (c: PromptStoreWriteContext, target = BOOK, bound = BOUND) => readPromptNamespace(c, target, bound)
function save(c: PromptStoreWriteContext, content: string, extra: Record<string, unknown> = {}, target = BOOK) {
  return savePromptVersion(c, target, {
    expectedRevision: read(c, target).revision,
    boundInputsDigest: BOUND,
    content,
    intent: "save",
    savedModel: "openai:gpt-6.1-sol",
    shippedBase: UNKNOWN,
    ...extra,
  })
}
function code(action: () => unknown): string {
  try {
    action()
  } catch (error) {
    if (error instanceof PromptStoreError) return error.code
    throw error
  }
  return "no error"
}
/** Every file below a directory, so "nothing changed" is checked against real bytes. */
function tree(dir: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const entry of fs.readdirSync(dir, { recursive: true, withFileTypes: true })) {
    const full = path.join(entry.parentPath, entry.name)
    if (entry.isFile()) out[path.relative(dir, full)] = sha(fs.readFileSync(full, "utf8"))
  }
  return out
}
const nsDir = (c: PromptStoreWriteContext, key = "page_sectioning") => path.join(c.rootDir, PROMPT_STORE_DIR, key)
const selectedContent = (state: PromptNamespaceState) => (state.state === "materialized" ? state.selected?.content : undefined)

describe("prompt store: publication and reads", () => {
  it("AC-2: the first Save commits marker and selection together, survives a fresh read and touches nothing else", () => {
    const bundled = tmp("bundled")
    fs.writeFileSync(path.join(bundled, "page_sectioning.liquid"), "shipped")
    fs.chmodSync(bundled, 0o555)
    const bundledBefore = tree(bundled)
    const c = ctx()
    expect(read(c).state).toBe("legacy")

    const result = save(c, "edited ✓ text")
    expect(result.outcome).toBe("published")
    expect(fs.readdirSync(nsDir(c)).sort()).toEqual(["current.json", "namespace.json", "selections", "versions"])
    // One family committed: no unrelated family is marked initialized, no staging residue.
    expect(fs.readdirSync(path.join(c.rootDir, PROMPT_STORE_DIR))).toEqual(["page_sectioning"])

    const reread = read({ ...c })
    expect(PromptNamespaceState.parse(reread)).toEqual(result.state)
    expect(selectedContent(reread)).toBe("edited ✓ text")
    expect(read(c, { scope: "book", family: "visual_review" }).state).toBe("legacy")
    expect(tree(bundled)).toEqual(bundledBefore)
    fs.chmodSync(bundled, 0o755)
  })

  it("AC-8: a failed first publication leaves no committed namespace and the legacy revision stays valid", () => {
    const c = ctx()
    const legacy = read(c)
    const failing = { ...c, beforeCommit: () => { throw new Error("disk full") } }
    expect(() => save(failing, "never committed")).toThrow("disk full")

    // The staging directory is residue, not a namespace: reads still report legacy.
    expect(fs.readdirSync(path.join(c.rootDir, PROMPT_STORE_DIR)).every((name) => name.startsWith(".staging-"))).toBe(true)
    expect(read(c)).toEqual(legacy)
    expect(save(c, "committed").outcome).toBe("published")
    expect(selectedContent(read(c))).toBe("committed")
  })

  it("AC-8: a failed pointer publication keeps the old selection and never activates the orphan version", () => {
    const c = ctx()
    const first = save(c, "version A").state
    const failing = { ...c, beforeCommit: () => { throw new Error("pointer failed") } }
    expect(() => save(failing, "version B")).toThrow("pointer failed")

    // B's immutable bytes exist and are newer, yet A is still the selection.
    expect(listPromptVersions(c, BOOK)).toHaveLength(2)
    expect(read(c)).toEqual(first)
    expect(selectedContent(read(c))).toBe("version A")
  })

  it("AC-8: a missing or corrupt pointer, record or version is an error, never legacy or another version", () => {
    const c = ctx()
    const state = save(c, "version A").state
    const versionId = state.state === "materialized" ? state.selected!.metadata.versionId : ""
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
    fs.writeFileSync(pointer, pointerBytes)
    fs.rmSync(path.join(nsDir(c), "namespace.json"))
    expect(code(() => read(c))).toBe("PROMPT_STORE_CORRUPT")
  })
})

describe("prompt store: revisions", () => {
  it("AC-5: a missing revision is refused and a stale one conflicts, with no change to the store", () => {
    const c = ctx()
    const loaded = save(c, "version A").state
    const current = save(c, "version B").state
    const before = tree(c.rootDir)
    const input = { boundInputsDigest: BOUND, content: "version C", intent: "save", savedModel: null, shippedBase: UNKNOWN } as const

    for (const expectedRevision of [undefined, null, ""]) {
      expect(code(() => savePromptVersion(c, BOOK, { ...input, expectedRevision }))).toBe("PROMPT_REVISION_REQUIRED")
      expect(code(() => resetPromptSelection(c, BOOK, { expectedRevision, boundInputsDigest: BOUND }))).toBe("PROMPT_REVISION_REQUIRED")
      expect(code(() => restorePromptVersion(c, BOOK, { expectedRevision, boundInputsDigest: BOUND, versionId: crypto.randomUUID() }))).toBe(
        "PROMPT_REVISION_REQUIRED",
      )
    }
    let conflict: unknown
    try {
      savePromptVersion(c, BOOK, { ...input, expectedRevision: loaded.revision })
    } catch (error) {
      conflict = error
    }
    expect(conflict).toBeInstanceOf(PromptStoreError)
    expect((conflict as PromptStoreError).code).toBe("PROMPT_CONFLICT")
    expect((conflict as PromptStoreError).current).toEqual(current)
    expect(code(() => resetPromptSelection(c, BOOK, { expectedRevision: loaded.revision, boundInputsDigest: BOUND }))).toBe("PROMPT_CONFLICT")
    expect(tree(c.rootDir)).toEqual(before)
  })

  it("AC-5: a legacy revision binds the captured legacy inputs and dies with the first managed publication", () => {
    const c = ctx()
    const legacy = read(c)
    expect(read(c, BOOK, sha("legacy inputs changed")).revision).not.toBe(legacy.revision)
    const input = { content: "edit", intent: "save", savedModel: null, shippedBase: UNKNOWN } as const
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
    const a2 = restorePromptVersion(c, BOOK, {
      expectedRevision: read(c).revision,
      boundInputsDigest: BOUND,
      versionId: versionA!.versionId,
    }).state

    expect(selectedContent(a2)).toBe("version A")
    expect([a1, a2].map((s) => (s.state === "materialized" ? s.generation : 0))).toEqual([1, 3])
    expect(a2.revision).not.toBe(a1.revision)
    expect(code(() => resetPromptSelection(c, BOOK, { expectedRevision: a1.revision, boundInputsDigest: BOUND }))).toBe("PROMPT_CONFLICT")
    // Restore selected the retained version; it did not rewrite or duplicate it.
    expect(a2.state === "materialized" && a2.selected?.metadata).toEqual(versionA)
    expect(listPromptVersions(c, BOOK)).toHaveLength(2)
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
  it("AC-7: an identical Save is a no-op; explicit creation materializes inherited-identical bytes", () => {
    const c = ctx()
    const inherited = { inheritedContentSha256: sha("generic text") }
    // Ordinary Save of the inherited text, nothing selected yet: nothing is created.
    expect(save(c, "generic text", inherited, GLOBAL_SOL).outcome).toBe("noop")
    expect(fs.existsSync(path.join(c.rootDir, PROMPT_STORE_DIR))).toBe(false)

    const created = save(c, "generic text", { ...inherited, intent: "create-variant" }, GLOBAL_SOL)
    expect(created.outcome).toBe("published")
    expect(selectedContent(read(c, GLOBAL_SOL))).toBe("generic text")
    expect(listPromptVersions(c, GLOBAL_SOL).map((v) => v.origin)).toEqual(["create-variant"])

    // A retry after an ambiguous outcome re-reads and creates no duplicate version.
    const before = tree(c.rootDir)
    for (const intent of ["save", "create-variant"]) {
      const retry = save(c, "generic text", { intent }, GLOBAL_SOL)
      expect(retry).toEqual({ outcome: "noop", state: created.state })
    }
    expect(tree(c.rootDir)).toEqual(before)
  })

  it("AC-9: reset and restore retain every version with its saved-model label and known/unknown provenance", () => {
    const c = ctx()
    save(c, "sol edit", { shippedBase: { status: "known", identity: "release-1.4.0" } })
    save(c, "luna edit", { savedModel: "openai:gpt-6-luna" })
    const reset = resetPromptSelection(c, BOOK, { expectedRevision: read(c).revision, boundInputsDigest: BOUND })
    expect(reset.state).toMatchObject({ state: "materialized", generation: 3, selected: null, selection: { kind: "inherit" } })
    const again = resetPromptSelection(c, BOOK, { expectedRevision: read(c).revision, boundInputsDigest: BOUND })
    expect(again).toEqual({ outcome: "noop", state: reset.state })

    const versions = listPromptVersions(c, BOOK)
    expect(versions.map((v) => [v.savedModel, v.shippedBase.status]).sort()).toEqual([
      ["openai:gpt-6-luna", "unknown"],
      ["openai:gpt-6.1-sol", "known"],
    ])
    const sol = versions.find((v) => v.shippedBase.status === "known")!
    const restored = restorePromptVersion(c, BOOK, { expectedRevision: read(c).revision, boundInputsDigest: BOUND, versionId: sol.versionId })
    expect(restored.state).toMatchObject({ generation: 4, selected: { content: "sol edit", metadata: sol }, selection: { cause: "restore" } })
    expect(listPromptVersions(c, BOOK)).toEqual(versions)

    const missing = { expectedRevision: read(c).revision, boundInputsDigest: BOUND, versionId: crypto.randomUUID() }
    expect(code(() => restorePromptVersion(c, BOOK, missing))).toBe("PROMPT_VERSION_NOT_FOUND")
    // Global Use default is a shipped-default selection, distinct from book inherit.
    save(c, "global sol edit", {}, GLOBAL_SOL)
    const globalReset = resetPromptSelection(c, GLOBAL_SOL, { expectedRevision: read(c, GLOBAL_SOL).revision, boundInputsDigest: BOUND })
    expect(globalReset.state).toMatchObject({ selected: null, selection: { kind: "shipped-default" } })
    expect(listPromptVersions(c, GLOBAL_SOL)).toHaveLength(1)
  })

  it("AC-14: an unresolved family reads its immutable snapshot with unknown provenance until explicitly resolved", () => {
    const c = ctx()
    const entries = [
      { candidate: { kind: "generic" } as const, content: "base copy", savedModel: null },
      { candidate: SOL, content: "sol copy", savedModel: SOL.modelId },
    ]
    const input = { expectedRevision: read(c).revision, boundInputsDigest: BOUND, entries }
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
    const resolved = save(c, "base copy")
    expect(resolved).toMatchObject({ outcome: "published", state: { state: "materialized", generation: 2 } })
    expect(listPromptVersions(c, BOOK)).toHaveLength(3)
  })
})

describe("prompt store: containment", () => {
  it("AC-10: invalid names, candidates, revisions, content and version ids are refused before any write", () => {
    const c = ctx()
    const revision = read(c).revision
    const bad: unknown[] = [
      { scope: "book", family: "../escape" },
      { scope: "book", family: "page__sectioning" },
      { scope: "book", family: "page_sectioning", candidate: SOL },
      { scope: "global", family: "page_sectioning", candidate: { ...SOL, modelKey: "other_model" } },
      { scope: "global", family: "page_sectioning", candidate: { ...SOL, modelId: "OpenAI:GPT" } },
      { scope: "global", family: "page_sectioning" },
    ]
    for (const target of bad) expect(code(() => readPromptNamespace(c, target, BOUND))).toBe("PROMPT_INVALID_INPUT")
    expect(code(() => save(c, ""))).toBe("PROMPT_INVALID_INPUT")
    expect(code(() => save(c, "lone \ud800 surrogate"))).toBe("PROMPT_INVALID_INPUT")
    expect(code(() => save(c, "x", { expectedRevision: "latest" }))).toBe("PROMPT_INVALID_INPUT")
    expect(code(() => save({ ...c, externallySerialized: false as unknown as true }, "x"))).toBe("PROMPT_INVALID_INPUT")
    expect(
      code(() => restorePromptVersion(c, BOOK, { expectedRevision: revision, boundInputsDigest: BOUND, versionId: "../../outside" })),
    ).toBe("PROMPT_INVALID_INPUT")
    expect(fs.readdirSync(c.rootDir)).toEqual([])
  })

  it("AC-10: two model ids sharing a path-safe key cannot share or overwrite a namespace", () => {
    const c = ctx()
    save(c, "sol edit", {}, GLOBAL_SOL)
    const before = tree(c.rootDir)
    const twin: PromptNamespaceTarget = {
      scope: "global",
      family: "page_sectioning",
      candidate: { kind: "model", modelId: "openai:gpt-6-1-sol", modelKey: "openai_gpt_6_1_sol" },
    }
    expect(code(() => readPromptNamespace(c, twin, BOUND))).toBe("PROMPT_CANDIDATE_COLLISION")
    expect(code(() => save(c, "twin edit", {}, twin))).toBe("PROMPT_CANDIDATE_COLLISION")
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
      expect(code(() => listPromptVersions(c, BOOK))).toBe("PROMPT_PATH_UNSAFE")
      expectNoOutsideWrite()
    }

    // A version file that is a link to bytes outside the root is not read through.
    const c = ctx()
    const state = save(c, "version A").state
    const versionId = state.state === "materialized" ? state.selected!.metadata.versionId : ""
    const versionFile = path.join(nsDir(c), "versions", `${versionId}.liquid`)
    fs.writeFileSync(path.join(outside, "secret.liquid"), "version A")
    fs.rmSync(versionFile)
    fs.symlinkSync(path.join(outside, "secret.liquid"), versionFile)
    expect(code(() => read(c))).toBe("PROMPT_PATH_UNSAFE")
    expect(fs.readdirSync(outside)).toEqual(["secret.liquid"])
  })
})
