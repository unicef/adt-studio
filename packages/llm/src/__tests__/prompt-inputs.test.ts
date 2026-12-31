import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { createHash } from "node:crypto"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { CapturedPromptInput, type PromptPrecedence, type PromptStoreWriteContext } from "@adt/types"
import { captureTaskPromptInput, PromptInputRequestError, PromptInputUnavailableError } from "../prompt-inputs.js"
import { publishUnresolvedSnapshot, readPromptNamespace, resetPromptSelection, savePromptVersion } from "../prompt-store.js"

const BOUND = "0".repeat(64)
const BOOK_TARGET = { scope: "book" as const, family: "easy_read" }
const NAMESPACE: PromptPrecedence = { mode: "namespace", bookRootId: "book-1" }
const LEGACY: PromptPrecedence = { mode: "legacy" }
const sha = (text: string) => createHash("sha256").update(text, "utf8").digest("hex")

let tmp: string
let book: string
let prompts: string
let ctx: PromptStoreWriteContext

const write = (root: string, relative: string, text: string) => {
  const file = path.join(root, relative)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, text)
}
const loaded = () => ({ expectedRevision: readPromptNamespace({ rootDir: ctx.rootDir, rootId: ctx.rootId }, BOOK_TARGET, BOUND).revision, boundInputsDigest: BOUND })
const saveEdit = (content: string) => savePromptVersion(ctx, BOOK_TARGET, {
  ...loaded(), content, intent: "save", savedModel: "ollama:m1", shippedBase: { status: "unknown" }, currentEffectiveContentSha256: null,
})
const capture = (model: string, precedence: PromptPrecedence, promptsRoot = prompts) => captureTaskPromptInput({
  name: "easy_read", task: "easy_read", model: { effective: model, source: { kind: "own" } },
  basePromptModelId: "openai:gpt-6.1-sol", roots: { book, prompts: promptsRoot }, precedence,
})
/** Replaces a file with a directory of the same name: present but unreadable. */
const makeUnreadable = (file: string) => {
  fs.rmSync(file, { recursive: true, force: true })
  fs.mkdirSync(file, { recursive: true })
}
/** Every path and byte under the temp tree: reads must leave it unchanged. */
function tree(dir = tmp): Record<string, string> {
  const out: Record<string, string> = {}
  for (const entry of fs.readdirSync(dir, { withFileTypes: true, recursive: true })) {
    const file = path.join(entry.parentPath, entry.name)
    out[path.relative(tmp, file)] = entry.isFile() ? fs.readFileSync(file, "utf8") : "<dir>"
  }
  return out
}
const render = async (frozen: ReturnType<typeof capture>, model: string) =>
  frozen.engine.renderText("easy_read", {}, { modelId: model })

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "adt-prompt-inputs-"))
  book = path.join(tmp, "book", "prompts")
  prompts = path.join(tmp, "prompts")
  fs.mkdirSync(book, { recursive: true })
  write(prompts, "easy_read.liquid", "GLOBAL-BASE")
  write(prompts, "ollama_m1/easy_read.liquid", "GLOBAL-M1")
  write(book, "easy_read.liquid", "BOOK-LEGACY-BASE")
  ctx = { rootDir: book, rootId: "book-1", externallySerialized: true, legacyRetentionVerified: true }
})
afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }))

describe("captureTaskPromptInput legacy precedence (production before D)", () => {
  it("keeps model-first selection, never reads a committed namespace, and does not consult a shadowed base", async () => {
    saveEdit("NAMESPACE-EDIT")
    const before = tree()
    const frozen = capture("ollama:m1", LEGACY)
    expect(tree()).toEqual(before)
    expect(CapturedPromptInput.safeParse(frozen.input).success).toBe(true)
    expect(frozen.input).toMatchObject({
      precedence: "legacy", namespace: { status: "not-observed" }, projection: null,
      selection: { kind: "legacy-file", tier: "prompts-dir", sourceId: "1:ollama_m1/easy_read.liquid", resolvedName: "easy_read__ollama_m1", version: null },
      content: { sha256: sha("GLOBAL-M1") },
      legacyBookObservations: { modelEdit: { status: "absent" }, baseEdit: { status: "not-observed" } },
      provenance: { shippedBase: { status: "unknown" } },
    })
    expect(await render(frozen, "ollama:m1")).toBe("GLOBAL-M1")
  })

  it("renders frozen bytes after an edit while a fresh capture sees it", async () => {
    const frozen = capture("ollama:m1", LEGACY)
    write(prompts, "ollama_m1/easy_read.liquid", "EDITED")
    expect(await render(frozen, "ollama:m1")).toBe("GLOBAL-M1")
    expect(await render(capture("ollama:m1", LEGACY), "ollama:m1")).toBe("EDITED")
  })

  it("separates selection identity from content identity", () => {
    const dir = path.join(book, ".versions", "easy_read__ollama_m1")
    write(dir, "20261201T000000000Z-000.liquid", "SAME")
    write(dir, ".current", "20261201T000000000Z-000.liquid\n")
    const first = capture("ollama:m1", LEGACY).input
    write(dir, "20261202T000000000Z-000.liquid", "SAME")
    write(dir, ".current", "20261202T000000000Z-000.liquid\n")
    const second = capture("ollama:m1", LEGACY).input
    expect(first.selection).toMatchObject({ tier: "book", version: "20261201T000000000Z-000.liquid" })
    expect(first.content.sha256).toBe(second.content.sha256)
    expect(first.revision).not.toBe(second.revision)
    expect(first.legacyBookObservations.modelEdit).toMatchObject({ status: "present", contentSha256: sha("SAME") })
  })

  it("the read revision binds content: a flat-file edit changes it while the selection stays the same", () => {
    const first = capture("ollama:m1", LEGACY).input
    write(prompts, "ollama_m1/easy_read.liquid", "GLOBAL-M1-EDITED")
    const second = capture("ollama:m1", LEGACY).input
    expect(second.selection).toEqual(first.selection)
    expect(second.content.sha256).not.toBe(first.content.sha256)
    expect(second.revision).not.toBe(first.revision)
    // An included partial edit changes the closure, so the revision too.
    write(prompts, "ollama_m1/easy_read.liquid", 'M1 {% include "_part" %}')
    write(prompts, "_part.liquid", "ONE")
    const third = capture("ollama:m1", LEGACY).input
    write(prompts, "_part.liquid", "TWO")
    const fourth = capture("ollama:m1", LEGACY).input
    expect(fourth.content.sha256).toBe(third.content.sha256)
    expect(fourth.content.closureDigest).not.toBe(third.content.closureDigest)
    expect(fourth.revision).not.toBe(third.revision)
  })

  it("the read revision binds the owning root: identical logical paths and bytes in another root differ", () => {
    const other = path.join(tmp, "prompts-copy")
    fs.cpSync(prompts, other, { recursive: true })
    const first = capture("ollama:m1", LEGACY).input
    const second = capture("ollama:m1", LEGACY, other).input
    expect(second.selection).toEqual(first.selection)
    expect(second.content).toEqual(first.content)
    expect(second.revision).not.toBe(first.revision)
    expect(JSON.stringify(second)).not.toContain(tmp)
  })

  it("a malformed or unreadable shadowed base does not block a valid exact-model read; the base consumer still fails", async () => {
    write(book, "ollama_m1/easy_read.liquid", "BOOK-M1")
    write(book, "easy_read.liquid", '{% include "_missing_partial" %}{% if %}')
    const malformed = capture("ollama:m1", LEGACY)
    expect(malformed.input).toMatchObject({
      selection: { tier: "book", sourceId: "0:ollama_m1/easy_read.liquid" },
      legacyBookObservations: { modelEdit: { status: "present", contentSha256: sha("BOOK-M1") }, baseEdit: { status: "not-observed" } },
    })
    expect(await render(malformed, "ollama:m1")).toBe("BOOK-M1")
    makeUnreadable(path.join(book, "easy_read.liquid"))
    expect(await render(capture("ollama:m1", LEGACY), "ollama:m1")).toBe("BOOK-M1")
    // Legacy failure behavior is preserved for a consumer that does use the base.
    expect(() => capture("ollama:m2", LEGACY)).toThrow(expect.objectContaining({ reason: "unreadable" }))
  })

  it("fails as unavailable, not absent, when a required source is unreadable", () => {
    fs.rmSync(path.join(book, "easy_read.liquid"))
    fs.mkdirSync(path.join(book, "easy_read.liquid"))
    expect(() => capture("ollama:m2", LEGACY)).toThrow(expect.objectContaining({ code: "PROMPT_INPUT_UNAVAILABLE", reason: "unreadable" }))
    fs.rmSync(path.join(book, "easy_read.liquid"), { recursive: true })
    fs.rmSync(path.join(prompts, "easy_read.liquid"))
    expect(() => capture("ollama:m2", LEGACY)).toThrow(PromptInputUnavailableError)
  })
})

describe("captureTaskPromptInput request validation", () => {
  const request = (patch: Record<string, unknown>) => ({
    name: "easy_read", task: "easy_read", model: { effective: "ollama:m1", source: { kind: "own" } },
    basePromptModelId: "openai:gpt-6.1-sol", roots: { book, prompts }, precedence: LEGACY, ...patch,
  })

  it("rejects an invalid name, task, model or precedence before any filesystem access", () => {
    const spies = (["existsSync", "readFileSync", "readdirSync", "statSync", "lstatSync", "realpathSync", "openSync"] as const)
      .map((method) => vi.spyOn(fs, method))
    try {
      for (const patch of [
        { name: "../easy_read" }, { name: "" }, { task: "not_a_task" }, { task: "Easy_Read" },
        { model: { effective: "", source: { kind: "own" } } }, { model: { effective: "Ollama Bad:m1", source: { kind: "own" } } },
        { basePromptModelId: "" }, { precedence: { mode: "namespace" } }, { roots: { book: "", prompts } }, { extra: true },
      ]) {
        expect(() => captureTaskPromptInput(request(patch) as never), JSON.stringify(patch)).toThrow(PromptInputRequestError)
      }
      for (const spy of spies) expect(spy).not.toHaveBeenCalled()
    } finally {
      for (const spy of spies) spy.mockRestore()
    }
  })

  it("normalizes the effective model as a qualified id: provider lower-cased, model case kept", async () => {
    const frozen = captureTaskPromptInput(request({ model: { effective: " OLLAMA:m1 ", source: { kind: "task", taskId: "translation" } } }) as never)
    expect(frozen.input.model).toEqual({ effective: "ollama:m1", source: { kind: "task", taskId: "translation" }, promptModelId: "ollama:m1" })
    expect(await render(frozen, "ollama:m1")).toBe("GLOBAL-M1")
    const unprefixed = captureTaskPromptInput(request({ model: { effective: "gpt-4o", source: { kind: "default" } } }) as never)
    expect(unprefixed.input.model).toMatchObject({ effective: "openai:gpt-4o", promptModelId: "openai:gpt-4o" })
  })
})

describe("captureTaskPromptInput without a book root (pre-book setup)", () => {
  const setup = (model: string, patch: Record<string, unknown> = {}) => captureTaskPromptInput({
    name: "easy_read", task: "setup-chat", model: { effective: model, source: { kind: "default" } },
    basePromptModelId: "openai:gpt-6.1-sol", roots: { book: null, prompts }, precedence: LEGACY, ...patch,
  } as never)

  it("captures from the shared prompts root alone and claims no book evidence", async () => {
    write(book, "ollama_m1/easy_read.liquid", "BOOK-M1") // a book on disk is never consulted
    const variant = setup("ollama:m1")
    expect(variant.input).toMatchObject({
      task: "setup-chat", precedence: "legacy", namespace: { status: "no-book-root" },
      model: { effective: "ollama:m1", source: { kind: "default" }, promptModelId: "ollama:m1" },
      selection: { kind: "legacy-file", tier: "prompts-dir", sourceId: "0:ollama_m1/easy_read.liquid", resolvedName: "easy_read__ollama_m1" },
      legacyBookObservations: { modelEdit: { status: "not-observed" }, baseEdit: { status: "not-observed" } },
      projection: null, content: { sha256: sha("GLOBAL-M1") },
    })
    expect(await render(variant, "ollama:m1")).toBe("GLOBAL-M1")
    // A global edit (`.versions` in the shared root) wins over the bundled file, as in the legacy reader.
    const dir = path.join(prompts, ".versions", "easy_read")
    write(dir, "20261231T000000000Z-000.liquid", "GLOBAL-EDIT")
    write(dir, ".current", "20261231T000000000Z-000.liquid\n")
    const base = setup("ollama:m2")
    expect(base.input.selection).toMatchObject({ tier: "prompts-dir", resolvedName: "easy_read", version: "20261231T000000000Z-000.liquid" })
    expect(await render(base, "ollama:m2")).toBe("GLOBAL-EDIT")
    expect(JSON.stringify(base.input)).not.toContain(tmp)
    // The other setup identity, auto mode's PDF readings, takes the same no-book form.
    expect(setup("ollama:m1", { task: "setup-recommender" }).input).toMatchObject({ task: "setup-recommender", namespace: { status: "no-book-root" }, selection: { tier: "prompts-dir" } })
  })

  it("renders frozen bytes after an edit while a fresh capture sees it", async () => {
    const frozen = setup("ollama:m1")
    write(prompts, "ollama_m1/easy_read.liquid", "EDITED")
    expect(await render(frozen, "ollama:m1")).toBe("GLOBAL-M1")
    const fresh = setup("ollama:m1")
    expect(await render(fresh, "ollama:m1")).toBe("EDITED")
    expect(fresh.input.revision).not.toBe(frozen.input.revision)
  })

  it("admits no book root only for a setup task under legacy precedence, rejecting before any filesystem access", () => {
    const spies = (["existsSync", "readFileSync", "readdirSync", "statSync", "lstatSync", "realpathSync", "openSync"] as const)
      .map((method) => vi.spyOn(fs, method))
    const request = (patch: Record<string, unknown>) => ({
      name: "easy_read", task: "setup-chat", model: { effective: "ollama:m1", source: { kind: "default" } },
      basePromptModelId: "openai:gpt-6.1-sol", roots: { book: null, prompts }, precedence: LEGACY, ...patch,
    })
    try {
      for (const patch of [
        { task: "easy_read" }, // a step task without a book root
        { roots: { book, prompts } }, // a setup task given a book root
        { task: "setup-recommender", roots: { book, prompts } }, // either setup task
        { roots: { prompts } }, // the no-book form is explicit, never omitted
        { precedence: NAMESPACE }, // namespace precedence needs a book root
      ]) {
        expect(() => captureTaskPromptInput(request(patch) as never), JSON.stringify(patch)).toThrow(PromptInputRequestError)
      }
      for (const spy of spies) expect(spy).not.toHaveBeenCalled()
    } finally {
      for (const spy of spies) spy.mockRestore()
    }
  })
})

describe("captureTaskPromptInput explicit namespace precedence (synthetic C read)", () => {
  it("legacy namespace state keeps legacy bytes and records the per-consumer projection", () => {
    const frozen = capture("ollama:m1", NAMESPACE)
    expect(frozen.input).toMatchObject({ namespace: { status: "observed", state: "legacy", generation: null }, selection: { kind: "legacy-file" } })
    expect(frozen.input.projection).toEqual({
      outcome: "selected", rule: "common",
      selection: { kind: "edit", sourceId: "0:easy_read.liquid", contentSha256: sha("BOOK-LEGACY-BASE"), candidates: [{ kind: "generic" }] },
      perConsumer: [{ task: "easy_read", modelId: "ollama:m1", selected: { kind: "edit", candidate: { kind: "generic" }, sourceId: "0:easy_read.liquid", contentSha256: sha("BOOK-LEGACY-BASE") } }],
    })
  })

  it("legacy namespace state records an unreadable book base as unavailable evidence without blocking execution", async () => {
    write(book, "ollama_m1/easy_read.liquid", "BOOK-M1")
    makeUnreadable(path.join(book, "easy_read.liquid"))
    const frozen = capture("ollama:m1", NAMESPACE)
    expect(frozen.input.legacyBookObservations).toEqual({
      modelEdit: { status: "present", sourceId: "0:ollama_m1/easy_read.liquid", contentSha256: sha("BOOK-M1") }, baseEdit: { status: "unavailable" },
    })
    expect(frozen.input.projection).toMatchObject({ outcome: "selected", perConsumer: [{ selected: { kind: "edit", sourceId: "0:ollama_m1/easy_read.liquid" } }] })
    expect(await render(frozen, "ollama:m1")).toBe("BOOK-M1")
    // The base consumer executes from that base: it fails as the legacy reader does, never as absent.
    expect(() => capture("ollama:m2", NAMESPACE)).toThrow(expect.objectContaining({ reason: "unreadable" }))
  })

  it("a selected family version wins over the model variant for every model", async () => {
    saveEdit("NAMESPACE-EDIT")
    const before = tree()
    for (const model of ["ollama:m1", "ollama:m2", "openai:gpt-6.1-sol"]) {
      const frozen = capture(model, NAMESPACE)
      expect(frozen.input).toMatchObject({
        namespace: { status: "observed", state: "materialized", generation: 1 },
        selection: { kind: "namespace-version", tier: "book" }, content: { sha256: sha("NAMESPACE-EDIT") },
        projection: { outcome: "initialized", state: "materialized" },
      })
      expect(await render(frozen, model)).toBe("NAMESPACE-EDIT")
    }
    expect(tree()).toEqual(before)
  })

  it("committed selected and unresolved reads ignore a deleted or unreadable unused legacy main", async () => {
    saveEdit("NAMESPACE-EDIT")
    fs.rmSync(path.join(book, "easy_read.liquid"))
    expect(await render(capture("ollama:m2", NAMESPACE), "ollama:m2")).toBe("NAMESPACE-EDIT")
    makeUnreadable(path.join(book, "easy_read.liquid"))
    makeUnreadable(path.join(book, "ollama_m1", "easy_read.liquid"))
    expect(() => capture("ollama:m2", LEGACY)).toThrow(expect.objectContaining({ reason: "unreadable" }))
    const selected = capture("ollama:m1", NAMESPACE)
    expect(selected.input).toMatchObject({ legacyBookObservations: { modelEdit: { status: "not-observed" }, baseEdit: { status: "not-observed" } } })
    expect(await render(selected, "ollama:m1")).toBe("NAMESPACE-EDIT")

    // A fresh namespace: an unresolved snapshot is only ever a first publication.
    fs.rmSync(path.join(book, ".prompt-store"), { recursive: true })
    publishUnresolvedSnapshot(ctx, BOOK_TARGET, { ...loaded(), entries: [{ candidate: { kind: "generic" }, content: "SNAPSHOT-GENERIC", savedModel: "ollama:m1" }] })
    expect(await render(capture("ollama:m2", NAMESPACE), "ollama:m2")).toBe("SNAPSHOT-GENERIC")
    fs.rmSync(path.join(book, "easy_read.liquid"), { recursive: true })
    expect(await render(capture("ollama:m1", NAMESPACE), "ollama:m1")).toBe("SNAPSHOT-GENERIC")
  })

  it("inherit suppresses only the book family: an unreadable book family is not consulted, book partials stay reachable", async () => {
    write(prompts, "easy_read.liquid", 'GLOBAL-BASE {% include "_book_only" %}')
    write(book, "_book_only.liquid", "BOOK-PARTIAL")
    write(book, "ollama_m1/easy_read.liquid", "BOOK-M1")
    saveEdit("NAMESPACE-EDIT")
    resetPromptSelection(ctx, BOOK_TARGET, loaded())
    makeUnreadable(path.join(book, "easy_read.liquid"))
    const frozen = capture("ollama:m2", NAMESPACE)
    expect(frozen.input).toMatchObject({ namespace: { state: "materialized", generation: 2 }, selection: { kind: "namespace-inherit", tier: "prompts-dir" } })
    expect(await render(frozen, "ollama:m2")).toBe("GLOBAL-BASE BOOK-PARTIAL")
    expect(await render(capture("ollama:m1", NAMESPACE), "ollama:m1")).toBe("GLOBAL-M1")
  })

  it("static partials render as the legacy reader renders the same bytes, for selected, unresolved and inherit", async () => {
    write(prompts, "_shared.liquid", "GLOBAL-SHARED")
    write(book, "_shared.liquid", "BOOK-SHARED")
    write(book, "_book_only.liquid", "BOOK-ONLY")
    write(prompts, "easy_read.liquid", 'G {% include "_shared" %} {% include "_book_only" %}')
    const template = 'E {% include "_shared" %} {% include "_book_only" %}'
    // Legacy expectations: the same bytes as the book's own edit, and the global family with no book edit.
    write(book, "easy_read.liquid", template)
    const legacyEdit = await render(capture("ollama:m2", LEGACY), "ollama:m2")
    fs.rmSync(path.join(book, "easy_read.liquid"))
    const legacyInherit = await render(capture("ollama:m2", LEGACY), "ollama:m2")
    expect([legacyEdit, legacyInherit]).toEqual(["E BOOK-SHARED BOOK-ONLY", "G GLOBAL-SHARED BOOK-ONLY"])

    saveEdit(template)
    expect(await render(capture("ollama:m2", NAMESPACE), "ollama:m2")).toBe(legacyEdit)
    resetPromptSelection(ctx, BOOK_TARGET, loaded())
    expect(await render(capture("ollama:m2", NAMESPACE), "ollama:m2")).toBe(legacyInherit)
    fs.rmSync(path.join(book, ".prompt-store"), { recursive: true })
    publishUnresolvedSnapshot(ctx, BOOK_TARGET, { ...loaded(), entries: [{ candidate: { kind: "model", modelId: "ollama:m2" }, content: template, savedModel: "ollama:m2" }] })
    expect(await render(capture("ollama:m2", NAMESPACE), "ollama:m2")).toBe(legacyEdit)
    expect(await render(capture("ollama:m3", NAMESPACE), "ollama:m3")).toBe(legacyInherit)
  })

  it("unresolved uses the snapshot entry for the exact model, else inherits", async () => {
    publishUnresolvedSnapshot(ctx, BOOK_TARGET, { ...loaded(), entries: [{ candidate: { kind: "model", modelId: "ollama:m1" }, content: "SNAPSHOT-M1", savedModel: "ollama:m1" }] })
    const covered = capture("ollama:m1", NAMESPACE)
    expect(covered.input).toMatchObject({ namespace: { state: "unresolved" }, selection: { kind: "namespace-unresolved-entry", tier: "book" } })
    expect(await render(covered, "ollama:m1")).toBe("SNAPSHOT-M1")
    const uncovered = capture("ollama:m2", NAMESPACE)
    expect(uncovered.input.selection.kind).toBe("namespace-inherit")
    expect(await render(uncovered, "ollama:m2")).toBe("GLOBAL-BASE")
  })

  it("unresolved matches the exact, case-preserved model only; a wrong-model entry is never used", async () => {
    publishUnresolvedSnapshot(ctx, BOOK_TARGET, { ...loaded(), entries: [
      { candidate: { kind: "model", modelId: "ollama:M1" }, content: "SNAPSHOT-UPPER", savedModel: "ollama:M1" },
      { candidate: { kind: "model", modelId: "ollama:m3" }, content: "SNAPSHOT-M3", savedModel: "ollama:m3" },
    ] })
    const lower = capture("ollama:m1", NAMESPACE)
    expect(lower.input.selection.kind).toBe("namespace-inherit")
    expect(await render(lower, "ollama:m1")).toBe("GLOBAL-M1")
    expect(await render(capture("OLLAMA:M1", NAMESPACE), "ollama:M1")).toBe("SNAPSHOT-UPPER")
    expect(await render(capture("ollama:m2", NAMESPACE), "ollama:m2")).toBe("GLOBAL-BASE")
  })

  it("the read revision changes across a managed A→B→A selection of the same bytes", () => {
    saveEdit("SAME")
    const first = capture("ollama:m1", NAMESPACE).input
    saveEdit("OTHER")
    saveEdit("SAME")
    const second = capture("ollama:m1", NAMESPACE).input
    expect(second.content.sha256).toBe(first.content.sha256)
    expect(second.namespace).not.toEqual(first.namespace)
    expect(second.revision).not.toBe(first.revision)
  })

  it("a corrupt namespace is unavailable, never legacy", () => {
    fs.mkdirSync(path.join(book, ".prompt-store", "easy_read"), { recursive: true })
    expect(() => capture("ollama:m1", NAMESPACE)).toThrow(expect.objectContaining({ code: "PROMPT_INPUT_UNAVAILABLE", reason: "namespace-unavailable" }))
    expect(capture("ollama:m1", LEGACY).input.selection.kind).toBe("legacy-file")
  })
})
