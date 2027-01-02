import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { createHash } from "node:crypto"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { CapturedPromptInput, DEFAULT_BASE_PROMPT_MODEL_ID, TranslatedImageAsset, type PromptPrecedence, type PromptStoreWriteContext } from "@adt/types"
import { captureTaskPromptInput, deriveAdmittedPromptInput, PromptInputRequestError, PromptInputUnavailableError } from "../prompt-inputs.js"
import { captureLiquidSources, capturePromptContexts, capturePromptSources, createPromptEngine } from "../prompt.js"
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

describe("deriveAdmittedPromptInput (record from an already-admitted static capture)", () => {
  const BASE = "openai:gpt-6.1-sol"
  const STRATEGY = "render_strategies.two_column"
  const own = { kind: "own" as const }
  const admit = (requests: Array<{ name: string; modelId: string }>, extra: Omit<Parameters<typeof capturePromptSources>[1] & object, "requests" | "basePromptModelId"> = {}) =>
    capturePromptSources([book, prompts], { requests, basePromptModelId: BASE, ...extra })
  const derive = (captured: Parameters<typeof deriveAdmittedPromptInput>[0], model: string, overrides: Partial<Parameters<typeof deriveAdmittedPromptInput>[1]> = {}) =>
    deriveAdmittedPromptInput(captured, { name: "easy_read", task: STRATEGY, model: { effective: model, source: own }, roots: { book, prompts }, ...overrides })
  /** Every fs entry point the capture readers use: any call during derivation fails the test. */
  const trapFs = () => {
    const calls: string[] = []
    for (const key of ["readFileSync", "readFile", "statSync", "stat", "lstatSync", "lstat", "existsSync", "exists", "readdirSync", "readdir", "realpathSync", "openSync", "open", "accessSync", "access", "opendirSync"] as const) {
      vi.spyOn(fs, key).mockImplementation(((...args: unknown[]) => { calls.push(`${key}:${String(args[0])}`); throw new Error(`fs.${key} during derivation`) }) as never)
    }
    return calls
  }
  afterEach(() => vi.restoreAllMocks())

  it("a single-request admission yields exactly the producer's record", () => {
    for (const model of ["ollama:m1", BASE]) {
      const expected = capture(model, LEGACY).input
      expect(derive(admit([{ name: "easy_read", modelId: model }]), model, { task: "easy_read" })).toEqual(expected)
    }
  })

  it("reads nothing after admission: edits and deletions cannot change the record, which binds the whole admission", async () => {
    const admitted = admit([{ name: "easy_read", modelId: "ollama:m1" }, { name: "easy_read", modelId: BASE }])
    const before = derive(admitted, "ollama:m1")
    write(prompts, "ollama_m1/easy_read.liquid", "EDITED")
    write(book, "ollama_m1/easy_read.liquid", "BOOK-M1-ADDED")
    fs.rmSync(path.join(book, "easy_read.liquid"))
    const calls = trapFs()
    const after = derive(admitted, "ollama:m1")
    const base = derive(admitted, BASE)
    vi.restoreAllMocks()
    fs.rmSync(tmp, { recursive: true, force: true })
    const third = (() => { const c = trapFs(); const r = derive(admitted, "ollama:m1"); expect(c).toEqual([]); return r })()
    vi.restoreAllMocks()
    expect(calls).toEqual([])
    expect(after).toEqual(before)
    expect(third).toEqual(before)
    expect(Object.isFrozen(after.content)).toBe(true)
    expect(after.content).toEqual({ sha256: sha("GLOBAL-M1"), closureDigest: admitted.digest })
    // Both records bind the same whole-admission closure, not a per-request one.
    expect(base.content).toEqual({ sha256: sha("BOOK-LEGACY-BASE"), closureDigest: admitted.digest })
    expect(base.revision).not.toBe(after.revision)
    expect(await createPromptEngine(admitted).renderText("easy_read", {}, { modelId: "ollama:m1" })).toBe("GLOBAL-M1")
  })

  it("binds the exact executed source, model, model source and book evidence", () => {
    write(book, "ollama_m1/easy_read.liquid", "BOOK-M1")
    const admitted = admit([{ name: "easy_read", modelId: "ollama:m1" }, { name: "easy_read", modelId: BASE }])
    expect(derive(admitted, "ollama:m1", { model: { effective: "ollama:m1", source: { kind: "task", taskId: "storyboard" } } })).toMatchObject({
      task: STRATEGY, precedence: "legacy", namespace: { status: "not-observed" }, projection: null,
      model: { effective: "ollama:m1", source: { kind: "task", taskId: "storyboard" }, promptModelId: "ollama:m1" },
      selection: { kind: "legacy-file", tier: "book", sourceId: "0:ollama_m1/easy_read.liquid", resolvedName: "easy_read__ollama_m1", version: null },
      content: { sha256: sha("BOOK-M1") },
      legacyBookObservations: { modelEdit: { status: "present", sourceId: "0:ollama_m1/easy_read.liquid", contentSha256: sha("BOOK-M1") }, baseEdit: { status: "not-observed" } },
      provenance: { shippedBase: { status: "unknown" } },
    })
    expect(derive(admitted, BASE)).toMatchObject({
      model: { effective: BASE, promptModelId: null },
      selection: { tier: "book", sourceId: "0:easy_read.liquid", resolvedName: "easy_read" },
      content: { sha256: sha("BOOK-LEGACY-BASE") },
      legacyBookObservations: { modelEdit: { status: "not-observed" }, baseEdit: { status: "present", sourceId: "0:easy_read.liquid" } },
    })
    // Only what was admitted: another model, or another name, is refused, never resolved anew.
    expect(() => derive(admitted, "ollama:m2")).toThrow(PromptInputRequestError)
    expect(() => derive(admitted, "ollama:m1", { name: "other" })).toThrow(PromptInputRequestError)
  })

  it("keeps no-book semantics: shared prompts root only, no book evidence, setup tasks only", () => {
    const admitted = capturePromptSources([prompts], { requests: [{ name: "easy_read", modelId: "ollama:m1" }], basePromptModelId: BASE })
    const expected = captureTaskPromptInput({ name: "easy_read", task: "setup-chat", model: { effective: "ollama:m1", source: own }, basePromptModelId: BASE, roots: { book: null, prompts }, precedence: LEGACY }).input
    const derived = derive(admitted, "ollama:m1", { task: "setup-chat", roots: { book: null, prompts } })
    expect(derived).toEqual(expected)
    expect(derived).toMatchObject({ namespace: { status: "no-book-root" }, selection: { tier: "prompts-dir", sourceId: "0:ollama_m1/easy_read.liquid" }, legacyBookObservations: { modelEdit: { status: "not-observed" }, baseEdit: { status: "not-observed" } } })
    expect(() => derive(admitted, "ollama:m1", { roots: { book: null, prompts } })).toThrow(PromptInputRequestError)
  })

  it("refuses captures that are not factory-issued static prompt captures", async () => {
    const admitted = admit([{ name: "easy_read", modelId: "ollama:m1" }])
    // A factory-issued context capture, evaluated or not, is a static admission for its non-dynamic requests (see context-capture-records.test.ts); a copy of one is not.
    const contexts = await capturePromptContexts([book, prompts], { requests: [{ name: "easy_read", modelId: "ollama:m1" }], evaluations: [{ name: "easy_read", modelId: "ollama:m1", context: {} }], basePromptModelId: BASE })
    const template = captureLiquidSources([book, prompts], { requests: [{ name: "easy_read" }], versioned: false })
    for (const value of [{ ...contexts }, template, { ...admitted }, null]) {
      expect(() => derive(value as never, "ollama:m1")).toThrow(PromptInputRequestError)
    }
  })

  it("refuses root roles the admission did not have, rather than assigning them", () => {
    const admitted = admit([{ name: "easy_read", modelId: "ollama:m1" }])
    expect(() => derive(admitted, "ollama:m1", { roots: { book: prompts, prompts: book } })).toThrow(/roots/)
    expect(() => derive(admitted, "ollama:m1", { roots: { book: null, prompts }, task: "setup-chat" })).toThrow(/roots/)
    const bookOnly = capturePromptSources([book], { requests: [{ name: "easy_read", modelId: "ollama:m1" }], basePromptModelId: BASE })
    expect(() => derive(bookOnly, "ollama:m1")).toThrow(/roots/)
    const familyNarrowed = admit([{ name: "easy_read", modelId: "ollama:m1" }], { familyRoots: [prompts] })
    expect(() => derive(familyNarrowed, "ollama:m1")).toThrow(/roots/)
  })

  it("refuses an admitted request with a render-time include, before deriving and without reading", () => {
    write(book, "easy_read.liquid", "BOOK {% include chosen %}")
    write(prompts, "part.liquid", "PART")
    const admitted = admit([{ name: "easy_read", modelId: BASE }])
    expect(admitted.requests).toMatchObject([{ name: "easy_read", dynamic: true }])
    const calls = trapFs()
    expect(() => derive(admitted, BASE)).toThrow(PromptInputRequestError)
    expect(() => derive(admitted, BASE)).toThrow(/render-time include.*not derivable from a static capture/)
    vi.restoreAllMocks()
    expect(calls).toEqual([])
  })

  it("refuses a selection served by a prospective override and reports an admitted but unresolved prompt as missing", async () => {
    const draft = path.join(book, ".versions", "easy_read", "__draft__.liquid")
    const drafted = admit([{ name: "easy_read", modelId: BASE }], { sourceOverrides: { [draft]: "DRAFT" } })
    expect(await createPromptEngine(drafted).renderText("easy_read", {}, { modelId: BASE })).toBe("DRAFT")
    expect(() => derive(drafted, BASE)).toThrow(/prospective source override/)
    const missing = admit([{ name: "absent_prompt", modelId: "ollama:m1" }])
    expect(() => derive(missing, "ollama:m1", { name: "absent_prompt" })).toThrow(expect.objectContaining({ code: "PROMPT_INPUT_UNAVAILABLE", reason: "missing" }))
  })
})

describe("image generation book operation (ai_image_generation)", () => {
  const IMAGE_MODEL = "openai:gpt-image-2.6-flare"
  const defaultSource = { kind: "default" as const }
  // The caller's shape: book prompts dir then shared prompts dir, one request, the book's base prompt model if any.
  const admitImage = (basePromptModelId?: string) =>
    capturePromptSources([book, prompts], { requests: [{ name: "ai_image_generation", modelId: IMAGE_MODEL }], basePromptModelId })
  const deriveImage = (captured: ReturnType<typeof admitImage>, overrides: Partial<Parameters<typeof deriveAdmittedPromptInput>[1]> = {}) =>
    deriveAdmittedPromptInput(captured, { name: "ai_image_generation", task: "image-generation", model: { effective: IMAGE_MODEL, source: defaultSource }, roots: { book, prompts }, ...overrides })
  const trapFs = () => {
    const calls: string[] = []
    for (const key of ["readFileSync", "readFile", "statSync", "stat", "lstatSync", "lstat", "existsSync", "exists", "readdirSync", "readdir", "realpathSync", "openSync", "open", "accessSync", "access", "opendirSync"] as const) {
      vi.spyOn(fs, key).mockImplementation(((...args: unknown[]) => { calls.push(`${key}:${String(args[0])}`); throw new Error(`fs.${key} during derivation`) }) as never)
    }
    return calls
  }
  beforeEach(() => {
    write(prompts, "ai_image_generation.liquid", "GLOBAL-IMAGE\n")
    write(book, "ai_image_generation.liquid", "  BOOK-IMAGE {{ prompt }}\n")
  })
  afterEach(() => vi.restoreAllMocks())

  it("derives the book-tier record from the admitted capture and reads nothing afterwards", async () => {
    const admitted = admitImage()
    const before = deriveImage(admitted)
    expect(before).toMatchObject({
      task: "image-generation", precedence: "legacy", namespace: { status: "not-observed" }, projection: null,
      model: { effective: IMAGE_MODEL, source: { kind: "default" } },
      selection: { kind: "legacy-file", tier: "book", sourceId: "0:ai_image_generation.liquid", version: null },
      // The original, untrimmed bytes: trimming is the renderer's concern, not the record's.
      content: { sha256: sha("  BOOK-IMAGE {{ prompt }}\n"), closureDigest: admitted.digest },
    })
    write(book, "ai_image_generation.liquid", "EDITED")
    fs.rmSync(path.join(prompts, "ai_image_generation.liquid"))
    const calls = trapFs()
    const after = deriveImage(admitted)
    vi.restoreAllMocks()
    fs.rmSync(tmp, { recursive: true, force: true })
    expect(calls).toEqual([])
    expect(after).toEqual(before)
    expect((await createPromptEngine(admitted).renderText("ai_image_generation", { prompt: "a cat" }, { modelId: IMAGE_MODEL })).trim()).toBe("BOOK-IMAGE a cat")
  })

  it("matches the producer's own record, with or without the book's base prompt model", () => {
    for (const base of [undefined, "openai:gpt-6.1-sol"]) {
      // An unset book base prompt model is the capture's built-in default; the producer takes it explicitly.
      const expected = captureTaskPromptInput({
        name: "ai_image_generation", task: "image-generation", model: { effective: IMAGE_MODEL, source: defaultSource },
        basePromptModelId: base ?? DEFAULT_BASE_PROMPT_MODEL_ID, roots: { book, prompts }, precedence: LEGACY,
      }).input
      expect(deriveImage(admitImage(base))).toEqual(expected)
    }
  })

  it("falls back to the shared prompts dir when the book has no file", () => {
    fs.rmSync(path.join(book, "ai_image_generation.liquid"))
    expect(deriveImage(admitImage())).toMatchObject({
      selection: { kind: "legacy-file", tier: "prompts-dir", sourceId: "1:ai_image_generation.liquid" },
      content: { sha256: sha("GLOBAL-IMAGE\n") },
      legacyBookObservations: { modelEdit: { status: "absent" }, baseEdit: { status: "absent" } },
    })
  })

  it("refuses a pinned or inherited model source, namespace precedence and a missing book root", () => {
    const admitted = admitImage()
    for (const source of [{ kind: "own" as const }, { kind: "task" as const, taskId: "storyboard" }]) {
      expect(() => deriveImage(admitted, { model: { effective: IMAGE_MODEL, source } })).toThrow(PromptInputRequestError)
    }
    expect(() => captureTaskPromptInput({
      name: "ai_image_generation", task: "image-generation", model: { effective: IMAGE_MODEL, source: defaultSource },
      basePromptModelId: DEFAULT_BASE_PROMPT_MODEL_ID, roots: { book, prompts }, precedence: NAMESPACE,
    })).toThrow(PromptInputRequestError)
    const shared = capturePromptSources([prompts], { requests: [{ name: "ai_image_generation", modelId: IMAGE_MODEL }] })
    expect(() => deriveImage(shared as never, { roots: { book: null, prompts } })).toThrow(PromptInputRequestError)
    // No alias: the call-log task type is the identity, not the prompt or task-kind name.
    for (const task of ["ai_image_generation", "image-generate", "ai-image-edit"]) {
      expect(() => deriveImage(admitted, { task })).toThrow(PromptInputRequestError)
    }
  })

  it("persists as a validated captured-input record", () => {
    expect(CapturedPromptInput.parse(deriveImage(admitImage())).task).toBe("image-generation")
  })
})

describe("image translation static context admission (image-translation)", () => {
  const IMAGE_MODEL = "google:gemini-3.1-flash-image"
  const VARIANT_DIR = "google_gemini_3_1_flash_image"
  const ownSource = { kind: "own" as const }
  // The stage's admission shape: book prompts dir then shared prompts dir, one request, no evaluated context.
  const admitContexts = (name = "image_translation", extra: Partial<Parameters<typeof capturePromptContexts>[1]> = {}) =>
    capturePromptContexts([book, prompts], { requests: [{ name, modelId: IMAGE_MODEL }], evaluations: [], ...extra })
  const deriveImage = (captured: Parameters<typeof deriveAdmittedPromptInput>[0], overrides: Partial<Parameters<typeof deriveAdmittedPromptInput>[1]> = {}) =>
    deriveAdmittedPromptInput(captured, { name: "image_translation", task: "image-translation", model: { effective: IMAGE_MODEL, source: ownSource }, roots: { book, prompts }, ...overrides })
  const trapFs = () => {
    const calls: string[] = []
    for (const key of ["readFileSync", "readFile", "statSync", "stat", "lstatSync", "lstat", "existsSync", "exists", "readdirSync", "readdir", "realpathSync", "openSync", "open", "accessSync", "access", "opendirSync"] as const) {
      vi.spyOn(fs, key).mockImplementation(((...args: unknown[]) => { calls.push(`${key}:${String(args[0])}`); throw new Error(`fs.${key} during derivation`) }) as never)
    }
    return calls
  }
  beforeEach(() => {
    write(prompts, "image_translation.liquid", "GLOBAL-TRANSLATE\n")
    write(book, "image_translation.liquid", "  BOOK-TRANSLATE\n")
  })
  afterEach(() => vi.restoreAllMocks())

  it("derives the admitted record from the context capture alone and reads nothing afterwards", async () => {
    const captured = await admitContexts()
    expect(captured).toMatchObject({ complete: true, evaluations: [] })
    const before = deriveImage(captured)
    expect(before).toMatchObject({
      task: "image-translation", precedence: "legacy", namespace: { status: "not-observed" }, projection: null,
      model: { effective: IMAGE_MODEL, source: { kind: "own" }, promptModelId: IMAGE_MODEL },
      selection: { kind: "legacy-file", tier: "book", sourceId: "0:image_translation.liquid", resolvedName: "image_translation", version: null },
      content: { sha256: sha("  BOOK-TRANSLATE\n"), closureDigest: captured.digest },
      legacyBookObservations: { modelEdit: { status: "absent" }, baseEdit: { status: "present", sourceId: "0:image_translation.liquid", contentSha256: sha("  BOOK-TRANSLATE\n") } },
    })
    write(book, "image_translation.liquid", "EDITED")
    write(book, `${VARIANT_DIR}/image_translation.liquid`, "VARIANT-ADDED")
    fs.rmSync(path.join(prompts, "image_translation.liquid"))
    const calls = trapFs()
    const after = deriveImage(captured)
    vi.restoreAllMocks()
    fs.rmSync(tmp, { recursive: true, force: true })
    expect(calls).toEqual([])
    expect(after).toEqual(before)
    expect(Object.isFrozen(after.content)).toBe(true)
    // The admitted engine still renders the admitted bytes, which the record describes.
    expect(await createPromptEngine(captured).renderText("image_translation", {}, { modelId: IMAGE_MODEL })).toBe("  BOOK-TRANSLATE\n")
  })

  it("keeps the static capture's selection and book evidence, and binds the context's own digest and root identities", async () => {
    write(prompts, `${VARIANT_DIR}/image_translation.liquid`, "GLOBAL-VARIANT")
    const captured = await admitContexts()
    const fromContext = deriveImage(captured)
    const fromStatic = deriveImage(capturePromptSources([book, prompts], { requests: [{ name: "image_translation", modelId: IMAGE_MODEL }] }))
    const producer = captureTaskPromptInput({
      name: "image_translation", task: "image-translation", model: { effective: IMAGE_MODEL, source: ownSource },
      basePromptModelId: DEFAULT_BASE_PROMPT_MODEL_ID, roots: { book, prompts }, precedence: LEGACY,
    }).input
    expect(fromContext).toMatchObject({
      selection: { tier: "prompts-dir", sourceId: `1:${VARIANT_DIR}/image_translation.liquid`, resolvedName: `image_translation__${VARIANT_DIR}` },
      content: { sha256: sha("GLOBAL-VARIANT"), closureDigest: captured.digest },
    })
    for (const other of [fromStatic, producer]) {
      expect({ ...fromContext, revision: null, content: { ...fromContext.content, closureDigest: null } })
        .toEqual({ ...other, revision: null, content: { ...other.content, closureDigest: null } })
    }
    expect(fromContext.content.closureDigest).not.toBe(fromStatic.content.closureDigest)
    // The same bytes under a new book directory: same digest, different root identity, so a different revision.
    expect(deriveImage(await admitContexts())).toEqual(fromContext)
    fs.renameSync(path.join(tmp, "book"), path.join(tmp, "book-old"))
    write(book, "image_translation.liquid", "  BOOK-TRANSLATE\n")
    const moved = deriveImage(await admitContexts())
    expect(moved.content).toEqual(fromContext.content)
    expect(moved.revision).not.toBe(fromContext.revision)
  })

  it("records a configured prompt name and the image default as model source", async () => {
    write(book, "custom_translate.liquid", "CUSTOM")
    const record = deriveImage(await admitContexts("custom_translate"), { name: "custom_translate", model: { effective: IMAGE_MODEL, source: { kind: "default" } } })
    expect(record).toMatchObject({ name: "custom_translate", model: { source: { kind: "default" } }, selection: { sourceId: "0:custom_translate.liquid" }, content: { sha256: sha("CUSTOM") } })
  })

  it("refuses an inherited model source, namespace precedence, a missing book root and other task spellings", async () => {
    const captured = await admitContexts()
    expect(() => deriveImage(captured, { model: { effective: IMAGE_MODEL, source: { kind: "task", taskId: "translation" } } })).toThrow(PromptInputRequestError)
    expect(() => captureTaskPromptInput({
      name: "image_translation", task: "image-translation", model: { effective: IMAGE_MODEL, source: ownSource },
      basePromptModelId: DEFAULT_BASE_PROMPT_MODEL_ID, roots: { book, prompts }, precedence: NAMESPACE,
    })).toThrow(PromptInputRequestError)
    const shared = await capturePromptContexts([prompts], { requests: [{ name: "image_translation", modelId: IMAGE_MODEL }], evaluations: [] })
    expect(() => deriveImage(shared, { roots: { book: null, prompts } })).toThrow(PromptInputRequestError)
    for (const task of ["image_translation", "image-generation", "image-generate"]) {
      expect(() => deriveImage(captured, { task })).toThrow(PromptInputRequestError)
    }
  })

  it("describes the static request of an evaluated capture, and refuses a dynamic request and look-alike context captures, without reading", async () => {
    const evaluated = await admitContexts("image_translation", { evaluations: [{ name: "image_translation", modelId: IMAGE_MODEL, context: {} }] })
    write(book, "dynamic_translate.liquid", "BOOK {% include chosen %}")
    const incomplete = await admitContexts("dynamic_translate")
    expect(incomplete).toMatchObject({ complete: false, requests: [{ name: "dynamic_translate", dynamic: true }] })
    const genuine = await admitContexts()
    const calls = trapFs()
    // The evaluated request has no render-time include: its held static closure is what the engine renders for any context.
    expect(deriveImage(evaluated)).toMatchObject({ content: { sha256: sha("  BOOK-TRANSLATE\n"), closureDigest: evaluated.digest } })
    expect(() => deriveImage(incomplete, { name: "dynamic_translate" })).toThrow(/dynamic_translate has a render-time include/)
    for (const value of [{ ...genuine }, Object.freeze({ ...genuine })]) {
      expect(() => deriveImage(value as never)).toThrow(/factory-issued static prompt capture/)
    }
    vi.restoreAllMocks()
    expect(calls).toEqual([])
  })

  it("reports a missing prompt as unavailable, never as an empty record", async () => {
    const missing = await admitContexts("absent_translate")
    expect(missing.requests).toMatchObject([{ name: "absent_translate", resolved: null }])
    expect(() => deriveImage(missing, { name: "absent_translate" })).toThrow(expect.objectContaining({ code: "PROMPT_INPUT_UNAVAILABLE", reason: "missing" }))
    expect(() => deriveImage(missing, { name: "image_translation" })).toThrow(/was not admitted/)
  })

  it("persists as a validated captured-input record, kept on the translated image manifest", async () => {
    const record = deriveImage(await admitContexts())
    expect(CapturedPromptInput.parse(record).task).toBe("image-translation")
    const manifest = { source: "ai", imageId: "p1_im001_tr_es", sourceImageId: "p1_im001", language: "es", pageId: "p1", relativePath: "images/p1_im001_tr_es.png", hash: "a".repeat(64), width: 10, height: 20 }
    // The stored JSON round trip, as the versioned node row holds it.
    const stamped = JSON.parse(JSON.stringify({ ...manifest, promptInput: record }))
    expect(TranslatedImageAsset.parse(stamped)).toEqual({ ...manifest, promptInput: record })
    expect(TranslatedImageAsset.parse(manifest)).toEqual(manifest)
    expect(TranslatedImageAsset.safeParse({ ...manifest, promptInput: { ...record, content: { ...record.content, sha256: "not-a-digest" } } }).success).toBe(false)
  })
})
