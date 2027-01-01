// SPEC-0011 AC-12 (#1367): the hard-default LLM render (no render strategy
// selected) is identified by its existing call-log task type `web-rendering`,
// with the default model as its model source. The capture is the one the
// render fallback makes: the book prompts dir, then the shared prompts dir,
// one request for `web_generation_html`, the book's base prompt model.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { createHash } from "node:crypto"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { CapturedPromptInput, DEFAULT_BASE_PROMPT_MODEL_ID, DEFAULT_LLM_MODEL_ID, HardDefaultRenderPromptInputTask } from "@adt/types"
import { captureTaskPromptInput, deriveAdmittedPromptInput, PromptInputRequestError } from "../prompt-inputs.js"
import { capturePromptSources, createPromptEngine } from "../prompt.js"

const NAME = "web_generation_html"
const VARIANT_MODEL = "openai:gpt-6-luna" // has a bundled web_generation_html variant
const VARIANT_FILE = path.join("openai_gpt_6_luna", `${NAME}.liquid`)
const BASE_MODEL = DEFAULT_BASE_PROMPT_MODEL_ID // the base prompt model: the flat base file, no variant lookup
const sha = (text: string) => createHash("sha256").update(text, "utf8").digest("hex")
const repoPrompts = path.resolve(process.cwd(), "prompts")
let tmp: string, book: string, prompts: string

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "hard-default-render-"))
  book = path.join(tmp, "book", "prompts")
  prompts = path.join(tmp, "prompts")
  fs.mkdirSync(book, { recursive: true })
  fs.cpSync(repoPrompts, prompts, { recursive: true })
})
afterEach(() => {
  vi.restoreAllMocks()
  fs.rmSync(tmp, { recursive: true, force: true })
})

const admit = (modelId: string) =>
  capturePromptSources([book, prompts], { requests: [{ name: NAME, modelId }], basePromptModelId: DEFAULT_BASE_PROMPT_MODEL_ID })
const options = (modelId: string, overrides: Record<string, unknown> = {}) => ({
  name: NAME, task: "web-rendering", model: { effective: modelId, source: { kind: "default" as const } }, roots: { book, prompts }, ...overrides,
})
const produce = (modelId: string, overrides: Record<string, unknown> = {}) => captureTaskPromptInput({
  ...options(modelId), basePromptModelId: DEFAULT_BASE_PROMPT_MODEL_ID, precedence: { mode: "legacy" }, ...overrides,
} as Parameters<typeof captureTaskPromptInput>[0])

describe("hard-default LLM render identity (web-rendering)", () => {
  it("is its own task, never a render strategy name", () => {
    expect(HardDefaultRenderPromptInputTask.options).toEqual(["web-rendering"])
    expect(DEFAULT_LLM_MODEL_ID).not.toBe(VARIANT_MODEL)
    expect(DEFAULT_LLM_MODEL_ID).not.toBe(BASE_MODEL)
  })

  it.each([
    { label: "a model with a bundled variant", modelId: VARIANT_MODEL, resolvedName: `${NAME}__openai_gpt_6_luna`, file: VARIANT_FILE, promptModelId: VARIANT_MODEL },
    { label: "the base prompt model", modelId: BASE_MODEL, resolvedName: NAME, file: `${NAME}.liquid`, promptModelId: null },
  ])("records the default-model render for $label", ({ modelId, resolvedName, file, promptModelId }) => {
    const { input } = produce(modelId)
    expect(input).toMatchObject({
      name: NAME, task: "web-rendering", precedence: "legacy",
      model: { effective: modelId, source: { kind: "default" }, promptModelId },
      selection: { kind: "legacy-file", tier: "prompts-dir", resolvedName, version: null },
      content: { sha256: sha(fs.readFileSync(path.join(prompts, file), "utf8")) },
    })
    expect(CapturedPromptInput.parse(input).task).toBe("web-rendering")
  })

  it("derives the same record from the fallback's own capture without reading, after the disk changes", async () => {
    const original = fs.readFileSync(path.join(prompts, VARIANT_FILE), "utf8")
    const admitted = admit(VARIANT_MODEL)
    expect(admitted.scope).toBe("closure")
    expect(admitted.requests[0]).toMatchObject({ dynamic: false, missing: [] })
    const before = deriveAdmittedPromptInput(admitted, options(VARIANT_MODEL))
    expect(before).toEqual(produce(VARIANT_MODEL).input)
    expect(before.content.sha256).toBe(sha(original))
    expect(before.content.closureDigest).toBe(admitted.digest)

    fs.writeFileSync(path.join(prompts, VARIANT_FILE), `CHANGED ${original}`)
    const calls: string[] = []
    for (const key of ["readFileSync", "readFile", "statSync", "stat", "lstatSync", "lstat", "existsSync", "readdirSync", "readdir", "realpathSync", "openSync", "open", "accessSync", "access"] as const) {
      vi.spyOn(fs, key).mockImplementation(((...args: unknown[]) => { calls.push(`${key}:${String(args[0])}`); throw new Error(`fs.${key} during derivation`) }) as never)
    }
    const after = deriveAdmittedPromptInput(admitted, options(VARIANT_MODEL))
    const engine = createPromptEngine(admitted)
    const resolved = engine.resolvePrompt(NAME, { modelId: VARIANT_MODEL })
    vi.restoreAllMocks()
    expect(calls).toEqual([])
    expect(after).toEqual(before)
    // The record's raw hash is of the exact bytes the captured engine renders from.
    expect(sha(admitted.files.get(resolved.filePath)!)).toBe(before.content.sha256)
    expect(admitted.files.get(resolved.filePath)).not.toContain("CHANGED")
  })

  it.each([
    { label: "an own model pin", overrides: { model: { effective: VARIANT_MODEL, source: { kind: "own" } } } },
    { label: "an inherited model", overrides: { model: { effective: VARIANT_MODEL, source: { kind: "task", taskId: "page_sectioning" } } } },
    { label: "the activity render task", overrides: { task: "activity-rendering" } },
  ])("refuses $label", ({ overrides }) => {
    expect(() => produce(VARIANT_MODEL, overrides)).toThrow(PromptInputRequestError)
    expect(() => deriveAdmittedPromptInput(admit(VARIANT_MODEL), options(VARIANT_MODEL, overrides) as never)).toThrow(PromptInputRequestError)
  })

  it("refuses namespace precedence and a missing book root", () => {
    expect(() => produce(VARIANT_MODEL, { precedence: { mode: "namespace", bookRootId: "book-1" } })).toThrow(PromptInputRequestError)
    expect(() => produce(VARIANT_MODEL, { roots: { book: null, prompts } })).toThrow(PromptInputRequestError)
  })
})
