import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { createHash } from "node:crypto"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { CapturedEvaluatedPromptInput, CapturedPromptInput } from "@adt/types"
import { deriveAdmittedPromptInput, deriveEvaluatedPromptInput, PromptInputRequestError } from "../prompt-inputs.js"
import { capturePromptContexts, createContextBoundPromptEngine, type CapturedPromptContexts } from "../prompt.js"

// One Storyboard-shaped operation capture: a named strategy's dynamic prompt
// (evaluated per section), a static strategy's prompt in the same capture, and
// the hard-default prompt with a render-time include.
const sha = (text: string) => createHash("sha256").update(text, "utf8").digest("hex")
const MODEL = "openai:gpt-6.1-sol"
const DYNAMIC = "web_generation_html", STATIC = "static_render", DEFAULT_NAME = "hard_default_html"
const ENTRY = "Render. {% include part %}", STATIC_ENTRY = "Static. {% include 'static_rules' %}"
const FS_FUNCTIONS = ["existsSync", "readFileSync", "statSync", "lstatSync", "realpathSync", "readdirSync", "openSync", "readSync", "accessSync"] as const

let tmp: string, book: string, prompts: string
const write = (root: string, relative: string, text: string) => {
  fs.mkdirSync(path.dirname(path.join(root, relative)), { recursive: true })
  fs.writeFileSync(path.join(root, relative), text)
}
const ctx = { part: "part_a", section: { id: "s1" } }
const admit = (extra: Partial<Parameters<typeof capturePromptContexts>[1]> = {}) => capturePromptContexts([book, prompts], {
  requests: [{ name: DYNAMIC, modelId: MODEL }, { name: STATIC, modelId: MODEL }, { name: DEFAULT_NAME, modelId: MODEL }],
  evaluations: [{ name: DYNAMIC, modelId: MODEL, context: ctx }, { name: DEFAULT_NAME, modelId: MODEL, context: ctx }],
  basePromptModelId: MODEL, ...extra,
})
const roots = () => ({ book, prompts })
const countFs = <T>(run: () => T): { value: T; calls: number } => {
  const spies = FS_FUNCTIONS.map((name) => vi.spyOn(fs as unknown as Record<string, (...args: unknown[]) => unknown>, name))
  try {
    const value = run()
    return { value, calls: spies.reduce((total, spy) => total + spy.mock.calls.length, 0) }
  } finally { spies.forEach((spy) => spy.mockRestore()) }
}
const refusal = (run: () => unknown): string => {
  try { run() } catch (error) {
    expect(error).toBeInstanceOf(PromptInputRequestError)
    return (error as Error).message
  }
  throw new Error("expected a refusal")
}
const evaluationOf = (captured: CapturedPromptContexts, name: string) => captured.evaluations.find((evaluation) => evaluation.name === name)!

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "context-records-"))
  book = path.join(tmp, "book", "prompts"); prompts = path.join(tmp, "prompts")
  fs.mkdirSync(book, { recursive: true })
  write(prompts, `${DYNAMIC}.liquid`, ENTRY)
  write(prompts, `${DEFAULT_NAME}.liquid`, ENTRY)
  write(prompts, `${STATIC}.liquid`, STATIC_ENTRY)
  write(prompts, "static_rules.liquid", "rules v1")
  write(prompts, "part_a.liquid", "A v1")
})
afterEach(() => { vi.restoreAllMocks(); fs.rmSync(tmp, { recursive: true, force: true }) })

describe("static request inside an evaluated context capture", () => {
  it("derives the static record from the capture alone, binding the whole admission, unchanged by later edits", async () => {
    const captured = await admit()
    expect(captured).toMatchObject({ complete: false })
    expect(captured.evaluations.map((evaluation) => evaluation.name)).toEqual([DYNAMIC, DEFAULT_NAME])
    const options = { name: STATIC, task: "render_strategies.plain", model: { effective: MODEL, source: { kind: "default" as const } }, roots: roots() }
    const record = deriveAdmittedPromptInput(captured, options)
    expect(CapturedPromptInput.parse(record)).toEqual(record)
    expect(record).toMatchObject({
      name: STATIC, task: "render_strategies.plain", precedence: "legacy", namespace: { status: "not-observed" },
      model: { effective: MODEL, source: { kind: "default" }, promptModelId: null },
      selection: { kind: "legacy-file", tier: "prompts-dir", sourceId: `1:${STATIC}.liquid`, resolvedName: STATIC, version: null },
      content: { sha256: sha(STATIC_ENTRY), closureDigest: captured.digest },
    })
    expect(record.revision).toMatch(/^pi1-[a-f0-9]{64}$/)
    write(prompts, `${STATIC}.liquid`, "EDITED"); write(prompts, "static_rules.liquid", "EDITED")
    const again = countFs(() => deriveAdmittedPromptInput(captured, options))
    expect(again.calls).toBe(0)
    expect(again.value).toEqual(record)
    // What the operation's context-bound engine still renders for any section context.
    await expect(createContextBoundPromptEngine(captured).renderText(STATIC, { section: { id: "s2" } }, { modelId: MODEL })).resolves.toBe("Static. rules v1")
  })

  it("still refuses a dynamic request, a look-alike capture and wrong roots, without reading", async () => {
    const captured = await admit()
    const base = { task: "render_strategies.page", model: { effective: MODEL, source: { kind: "default" as const } }, roots: roots() }
    const messages = countFs(() => [
      refusal(() => deriveAdmittedPromptInput(captured, { ...base, name: DYNAMIC })),
      refusal(() => deriveAdmittedPromptInput({ ...captured } as CapturedPromptContexts, { ...base, name: STATIC })),
      refusal(() => deriveAdmittedPromptInput(captured, { ...base, name: STATIC, roots: { book: prompts, prompts: book } })),
    ])
    expect(messages.calls).toBe(0)
    expect(messages.value).toEqual([
      expect.stringMatching(/render-time include/),
      expect.stringMatching(/factory-issued/),
      expect.stringMatching(/do not match/),
    ])
  })
})

describe("dynamic hard-default initial render", () => {
  const options = (captured: CapturedPromptContexts, overrides: Record<string, unknown> = {}) => ({
    name: DEFAULT_NAME, task: "web-rendering", model: { effective: MODEL, source: { kind: "default" as const } },
    roots: roots(), contextDigest: evaluationOf(captured, DEFAULT_NAME).contextDigest, ...overrides,
  })

  it("derives the evaluated record under the existing hard-default identity, from the capture alone", async () => {
    const captured = await admit()
    const evaluation = evaluationOf(captured, DEFAULT_NAME)
    const record = deriveEvaluatedPromptInput(captured, options(captured))
    expect(CapturedEvaluatedPromptInput.parse(record)).toEqual(record)
    expect(record).toMatchObject({
      kind: "prompt-evaluated", phase: "render", name: DEFAULT_NAME, task: "web-rendering",
      model: { effective: MODEL, source: { kind: "default" }, promptModelId: null },
      selection: { kind: "legacy-file", tier: "prompts-dir", sourceId: `1:${DEFAULT_NAME}.liquid`, resolvedName: DEFAULT_NAME, version: null },
      content: { sha256: sha(ENTRY), dependencies: [{ sourceId: "1:part_a.liquid", sha256: sha("A v1"), bytes: 4 }],
        contextDigest: evaluation.contextDigest, evaluationDigest: evaluation.digest, capture: { digest: captured.digest, complete: false } },
    })
    // The same bytes under a named strategy are a different task, hence a different record.
    const named = deriveEvaluatedPromptInput(captured, options(captured, { task: "render_strategies.page" }))
    expect(named.revision).not.toBe(record.revision)
    write(prompts, "part_a.liquid", "A v2")
    const again = countFs(() => deriveEvaluatedPromptInput(captured, options(captured)))
    expect(again.calls).toBe(0)
    expect(again.value).toEqual(record)
  })

  it("keeps the hard-default identity's default model source and refuses other tasks, without reading", async () => {
    const captured = await admit()
    const messages = countFs(() => [
      refusal(() => deriveEvaluatedPromptInput(captured, options(captured, { model: { effective: MODEL, source: { kind: "own" } } }))),
      refusal(() => deriveEvaluatedPromptInput(captured, options(captured, { task: "visual_review" }))),
      refusal(() => deriveEvaluatedPromptInput(captured, options(captured, { task: "web_rendering" }))),
      refusal(() => deriveEvaluatedPromptInput(captured, options(captured, { contextDigest: "0".repeat(64) }))),
    ])
    expect(messages.calls).toBe(0)
    expect(messages.value).toEqual([
      expect.stringMatching(/model/),
      expect.stringMatching(/task/),
      expect.stringMatching(/task/),
      expect.stringMatching(/did not render/),
    ])
  })
})
