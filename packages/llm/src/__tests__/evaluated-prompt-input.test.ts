import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { createHash } from "node:crypto"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { CapturedEvaluatedPromptInput } from "@adt/types"
import { deriveAdmittedPromptInput, deriveEvaluatedPromptInput, PromptInputRequestError } from "../prompt-inputs.js"
import { capturePromptContexts, createContextBoundPromptEngine, type CapturedPromptContexts } from "../prompt.js"

const sha = (text: string) => createHash("sha256").update(text, "utf8").digest("hex")
const NAME = "web_generation_html"
const MODEL = "openai:gpt-6.1-sol"
const TASK = "render_strategies.two_column"
const ENTRY = "Render. {% include part %}"
const FS_FUNCTIONS = ["existsSync", "readFileSync", "statSync", "lstatSync", "realpathSync", "readdirSync", "openSync", "readSync", "accessSync"] as const

let tmp: string
let book: string
let prompts: string
const write = (root: string, relative: string, text: string) => {
  const file = path.join(root, relative)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, text)
}
const ctxA = { part: "part_a", section: { id: "s1" } }
const ctxB = { part: "part_b", section: { id: "s2" } }
const admit = (evaluations: Record<string, unknown>[] = [ctxA, ctxB], extra: Partial<Parameters<typeof capturePromptContexts>[1]> = {}, roots = [book, prompts]) =>
  capturePromptContexts(roots, {
    requests: [{ name: NAME, modelId: MODEL }],
    evaluations: evaluations.map((context) => ({ name: NAME, modelId: MODEL, context })),
    basePromptModelId: MODEL, ...extra,
  })
const options = (captured: CapturedPromptContexts, index = 0, overrides: Record<string, unknown> = {}) => ({
  name: NAME, task: TASK, model: { effective: MODEL, source: { kind: "default" as const } },
  roots: { book, prompts }, contextDigest: captured.evaluations[index].contextDigest, ...overrides,
})
/** Counts every synchronous filesystem call made while `run` executes. */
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

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "evaluated-input-"))
  book = path.join(tmp, "book", "prompts")
  prompts = path.join(tmp, "prompts")
  fs.mkdirSync(book, { recursive: true })
  write(prompts, `${NAME}.liquid`, ENTRY)
  write(prompts, "part_a.liquid", "A v1")
  write(prompts, "part_b.liquid", "B v1")
})
afterEach(() => { fs.rmSync(tmp, { recursive: true, force: true }) })

describe("deriveEvaluatedPromptInput", () => {
  it("derives each section's evaluated initial record from the capture alone, unchanged by later edits", async () => {
    const captured = await admit()
    const raw = { entry: fs.readFileSync(path.join(prompts, `${NAME}.liquid`), "utf8"), a: fs.readFileSync(path.join(prompts, "part_a.liquid"), "utf8") }
    // The static producer refuses this dynamic request: only an evaluated record can describe it.
    const { contextDigest: _evaluatedOnly, ...staticOptions } = options(captured)
    expect(refusal(() => deriveAdmittedPromptInput(captured, staticOptions))).toMatch(/has a render-time include/)

    const a = deriveEvaluatedPromptInput(captured, options(captured, 0))
    const b = deriveEvaluatedPromptInput(captured, options(captured, 1))
    expect(CapturedEvaluatedPromptInput.parse(a)).toEqual(a)
    expect(Object.isFrozen(a.content.dependencies)).toBe(true)
    expect(a).toMatchObject({
      format: 1, kind: "prompt-evaluated", phase: "render", name: NAME, task: TASK,
      model: { effective: MODEL, source: { kind: "default" }, promptModelId: null },
      precedence: "legacy", namespace: { status: "not-observed" },
      selection: { kind: "legacy-file", tier: "prompts-dir", sourceId: `1:${NAME}.liquid`, resolvedName: NAME, version: null },
      content: {
        sha256: sha(raw.entry), dependencies: [{ sourceId: "1:part_a.liquid", sha256: sha(raw.a), bytes: 4 }],
        contextDigest: captured.evaluations[0].contextDigest, evaluationDigest: captured.evaluations[0].digest,
        capture: { digest: captured.digest, complete: false },
      },
      legacyBookObservations: { modelEdit: { status: "not-observed" }, baseEdit: { status: "not-observed" } },
      provenance: { shippedBase: { status: "unknown" } }, projection: null,
    })
    expect(a.revision).toMatch(/^pe1-[a-f0-9]{64}$/)
    expect(b.content.dependencies).toEqual([{ sourceId: "1:part_b.liquid", sha256: sha("B v1"), bytes: 4 }])
    expect(b.revision).not.toBe(a.revision)

    write(prompts, `${NAME}.liquid`, "Edited entry {% include part %}")
    write(prompts, "part_a.liquid", "A v2")
    const again = countFs(() => deriveEvaluatedPromptInput(captured, options(captured, 0)))
    expect(again.calls).toBe(0)
    expect(again.value).toEqual(a)
    // The record describes what the capture's context-bound engine still renders.
    await expect(createContextBoundPromptEngine(captured).renderText(NAME, ctxA, { modelId: MODEL })).resolves.toBe("Render. A v1")
  })

  it("records a selected book version from the held selection", async () => {
    const BOOK_ENTRY = "Book. {% include part %}"
    write(book, `.versions/${NAME}/20270101T000000000Z.liquid`, BOOK_ENTRY)
    write(book, `.versions/${NAME}/.current`, "20270101T000000000Z.liquid")
    const captured = await admit([ctxA])
    const record = deriveEvaluatedPromptInput(captured, options(captured))
    expect(record.selection).toEqual({
      kind: "legacy-file", tier: "book", sourceId: `0:.versions/${NAME}/20270101T000000000Z.liquid`, resolvedName: NAME, version: "20270101T000000000Z.liquid",
    })
    expect(record.content.sha256).toBe(sha(BOOK_ENTRY))
    expect(record.content.dependencies).toEqual([{ sourceId: "1:part_a.liquid", sha256: sha("A v1"), bytes: 4 }])
  })

  it("refuses forged, unprepared, wrong-model, wrong-root, wrong-task and static requests without reading", async () => {
    write(prompts, "static_one.liquid", "Static.")
    const captured = await admit([ctxA], { requests: [{ name: NAME, modelId: MODEL }, { name: "static_one", modelId: MODEL }] })
    const single = await capturePromptContexts([prompts], { requests: [{ name: NAME, modelId: MODEL }], evaluations: [{ name: NAME, modelId: MODEL, context: ctxA }], basePromptModelId: MODEL })
    const unprepared = sha(JSON.stringify(["object", [["part", ["string", "part_b"]]]]))
    const messages = countFs(() => [
      refusal(() => deriveEvaluatedPromptInput({ ...captured } as CapturedPromptContexts, options(captured))),
      refusal(() => deriveEvaluatedPromptInput(captured, options(captured, 0, { contextDigest: unprepared }))),
      refusal(() => deriveEvaluatedPromptInput(captured, options(captured, 0, { model: { effective: "ollama:m1", source: { kind: "own" } } }))),
      refusal(() => deriveEvaluatedPromptInput(captured, options(captured, 0, { roots: { book: prompts, prompts: book } }))),
      refusal(() => deriveEvaluatedPromptInput(captured, options(captured, 0, { roots: { book: null, prompts } }))),
      refusal(() => deriveEvaluatedPromptInput(single, options(single))),
      refusal(() => deriveEvaluatedPromptInput(captured, options(captured, 0, { task: "visual_review" }))),
      refusal(() => deriveEvaluatedPromptInput(captured, options(captured, 0, { task: "web_rendering" }))),
      refusal(() => deriveEvaluatedPromptInput(captured, options(captured, 0, { name: "static_one" }))),
    ])
    expect(messages.calls).toBe(0)
    expect(messages.value).toEqual([
      expect.stringMatching(/factory-issued prompt context capture/),
      expect.stringMatching(/did not render web_generation_html with this context/),
      expect.stringMatching(/was not admitted for model ollama:m1/),
      expect.stringMatching(/do not match the admitted capture's roots/),
      expect.stringMatching(/roots\.book/),
      expect.stringMatching(/do not match the admitted capture's roots/),
      expect.stringMatching(/named render strategy/),
      expect.stringMatching(/named render strategy/),
      expect.stringMatching(/static_one has no render-time include/),
    ])
  })

  it("refuses an evaluation that did not render and one that read a prospective override", async () => {
    const failed = await admit([{ part: "absent_part" }], { continueOnEvaluationError: true })
    expect(failed.evaluations[0].outcome).toBe("missing-target")
    expect(refusal(() => deriveEvaluatedPromptInput(failed, options(failed)))).toMatch(/did not render/)
    const drafted = await admit([ctxA], { sourceOverrides: { [path.join(prompts, "part_a.liquid")]: "A draft" } })
    expect(drafted.evaluations[0].outcome).toBe("rendered")
    expect(refusal(() => deriveEvaluatedPromptInput(drafted, options(drafted)))).toMatch(/prospective source override/)
  })
})
