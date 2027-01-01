/**
 * SPEC-0011 AC-12 (#1367): the Storyboard phase session retains the late
 * evaluator's ORIGINAL consumed evidence per (page, section, role) for the
 * attempt that rendered it, and only that attempt, once it is settled. Real
 * evaluator, writer, capture, prompt engine and LLM client; only the
 * provider transport is replaced (harness of storyboard-prompt-phases.test.ts).
 */
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { createHash } from "node:crypto"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { z } from "zod"
import { createBookStorage, withBookWriter } from "@adt/storage"
import { captureCurrentBookWriter } from "@adt/storage/internal/book-writer"
import { createLLMModel, createProviderRegistry, derivePromptPhaseInput, PromptInputRequestError, type AnyProviderModule, type ProviderModule, type StructuredTextRequest, type StructuredTextResult, type LLMModel } from "@adt/llm"
import { DEFAULT_TYPOGRAPHY, PageSectioningOutput } from "@adt/types"
import { prepareStoryboardOperationEvidence, assertPreparedStoryboardPage, preparedStoryboardPageInput } from "../storyboard-context-preparation.js"
import { createStoryboardPromptEngine } from "../storyboard-captured-inputs.js"
import { readStoryboardRenderPageInput } from "../storyboard-render-input.js"
import { buildRenderStrategyResolver } from "../web-rendering.js"
import { createStoryboardPromptPhases } from "../storyboard-prompt-phases.js"

let root: string, configPath: string, prompts: string, storage: ReturnType<typeof createBookStorage>
const PROMPT = '{% chat role: "user" %}PHASE {{ phase | default: "initial" }}{% include section_id %}{% endchat %}'
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "storyboard-settled-phases-"))
  configPath = path.join(root, "config.yaml"); prompts = path.join(root, "prompts")
  fs.mkdirSync(prompts)
  fs.writeFileSync(configPath, "structure_types: {}\nrole_types: {}\ndefault_model: fake:one\ndefault_render_strategy: activity\nrender_strategies:\n  activity:\n    render_type: activity\n    config:\n      prompt: shared\n      answer_prompt: shared\n")
  storage = createBookStorage("book", root)
  storage.putExtractedPage({ pageId: "p1", pageNumber: 1, text: "Words", positionedText: { drawItems: [], pageWidth: 1, pageHeight: 1, renderWidth: 1, renderHeight: 1 }, images: [],
    pageImage: { pageId: "p1", imageId: "p1_page", buffer: Buffer.from("page"), hash: "fixture", width: 1, height: 1, format: "png" } })
  storage.putNodeData("page-sectioning", "p1", PageSectioningOutput.parse({ reasoning: "fixture", sections: [{ sectionId: "p1_sec001", sectionType: "activity_fill_in_the_blank", pageNumber: 1,
    isPruned: false, backgroundColor: "white", textColor: "black", nodes: [{ nodeId: "p1_text", role: "text", text: "Words", isPruned: false }] }] }))
  fs.mkdirSync(path.join(root, "book", "prompts"), { recursive: true })
  fs.writeFileSync(path.join(root, "book", "prompts", "shared.liquid"), PROMPT)
  fs.writeFileSync(path.join(root, "book", "prompts", "p1_sec001.liquid"), " held")
})
afterEach(() => { vi.restoreAllMocks(); storage.close(); fs.rmSync(root, { recursive: true, force: true }) })

async function admitted() {
  const sources = { promptsDir: prompts, resolveStyleguide: () => undefined }
  const pair = await prepareStoryboardOperationEvidence(storage, "book", root, configPath, sources, { mode: "stage" })
  assertPreparedStoryboardPage(pair, "p1")
  const input = preparedStoryboardPageInput(pair, "p1") ?? readStoryboardRenderPageInput(storage, "book", { pageId: "p1", origin: { kind: "stage", scope: "page" }, sectionIds: [] },
    { mode: "stage", shared: { typography: DEFAULT_TYPOGRAPHY, bookFonts: [], pageDirection: "ltr" } })
  const phases = createStoryboardPromptPhases(pair, captureCurrentBookWriter(path.join(root, "book")), Date.now(), ["p1"],
    createStoryboardPromptEngine(pair.captured), buildRenderStrategyResolver(pair.captured.config), "stage")
  const requests: StructuredTextRequest[] = []
  const module: ProviderModule<{}> = {
    manifest: { id: "fake", displayName: "Fake", modalities: ["structured-text"], credentialFields: [],
      capabilities: { "structured-text": { strategies: ["native-schema"], recursiveSchemas: true, imageInput: false, temperature: true } },
      defaultModels: { "structured-text": "one" } },
    credentialSchema: z.object({}), cacheFingerprint: () => ({ adapterVersion: "fixture" }),
    createStructuredTextBackend: () => ({ async generateStructured<T>(request: StructuredTextRequest) {
      requests.push(request)
      return { object: { ok: true }, usage: { inputTokens: 1, outputTokens: 1 } } as StructuredTextResult<T>
    } }),
  }
  const registry = createProviderRegistry().register(module as AnyProviderModule).freeze()
  const factory = (modelId: string, promptEngine: Parameters<typeof createLLMModel>[0]["promptEngine"], assertActive: () => void) =>
    createLLMModel({ modelId, promptEngine, assertActive, registry, logLevel: "silent" })
  const fallback = createLLMModel({ modelId: "fake:one", registry, logLevel: "silent" })
  return { phases, input, factory, fallback, requests }
}
const scope = { pageId: "p1", sectionId: "p1_sec001" }
const answer = (model: LLMModel, context: Record<string, unknown> = { phase: "answer", section_id: "p1_sec001" }) =>
  model.generateObject({ schema: z.object({ ok: z.boolean() }), prompt: "shared", context })
const roots = () => ({ book: path.join(root, "book", "prompts"), prompts })
const derive = (evidence: unknown, rootsValue = roots()) => derivePromptPhaseInput(evidence, { scope: { ...scope, role: "answer" }, task: "render_strategies.activity",
  model: { effective: "fake:one", source: { kind: "default" } }, roots: rootsValue })

it("a settled attempt reports its one consumed answer with the original evidence, which alone derives the record", async () => {
  await withBookWriter(path.join(root, "book"), async () => {
    const f = await admitted(), attempt = f.phases.begin(f.input, f.factory)
    await answer(attempt.phaseModel({ ...scope, role: "answer" }, f.fallback))
    expect(JSON.stringify(f.requests.map(request => request.messages))).toContain("PHASE answer held")
    // Not settled yet: nothing is reported.
    expect(() => f.phases.settledPhases("p1")).toThrow("no longer active")
    attempt.complete()
    const [phase, ...others] = f.phases.settledPhases("p1")
    expect(others).toEqual([])
    expect(phase).toMatchObject({ sectionId: "p1_sec001", role: "answer", modelId: "fake:one", renders: 1 })
    expect(Object.isFrozen(phase)).toBe(true)
    const record = derive(phase.evidence)
    expect(record).toMatchObject({ phase: "answer", name: "shared", task: "render_strategies.activity",
      selection: { tier: "book", sourceId: "0:shared.liquid" }, content: { sha256: createHash("sha256").update(PROMPT).digest("hex"),
        dependencies: [{ sourceId: "0:p1_sec001.liquid", bytes: 5 }] } })
    // A structural copy is not the evaluator's evidence; a single root is never synthesized.
    expect(() => derive(structuredClone(phase.evidence))).toThrow(PromptInputRequestError)
    expect(() => derive(phase.evidence, { book: roots().book, prompts: roots().book })).toThrow(PromptInputRequestError)
    f.phases.dispose()
  })
})

it("every render of a role counts: a second render of the same answer phase reports two renders", async () => {
  await withBookWriter(path.join(root, "book"), async () => {
    const f = await admitted(), attempt = f.phases.begin(f.input, f.factory)
    const model = attempt.phaseModel({ ...scope, role: "answer" }, f.fallback)
    await answer(model); await answer(model)
    attempt.complete()
    expect(f.phases.settledPhases("p1")).toEqual([expect.objectContaining({ role: "answer", renders: 2 })])
    f.phases.dispose()
  })
})

it("unsealed revoked, replaced, failed and disposed attempts report no consumed evidence; a sealed attempt keeps what it settled", async () => {
  await withBookWriter(path.join(root, "book"), async () => {
    const f = await admitted()
    // Revoked before sealing: its consumption is dropped and it can never settle.
    const revoked = f.phases.begin(f.input, f.factory)
    await answer(revoked.phaseModel({ ...scope, role: "answer" }, f.fallback))
    revoked.revoke()
    expect(() => revoked.complete()).toThrow("no longer active")
    expect(() => f.phases.settledPhases("p1")).toThrow("no longer active")
    // Revoked after sealing (cleanup before a section re-render publishes):
    // publishable as before, with exactly what it settled; it renders nothing more.
    const sealed = f.phases.begin(f.input, f.factory)
    const sealedModel = sealed.phaseModel({ ...scope, role: "answer" }, f.fallback)
    await answer(sealedModel)
    sealed.complete(); sealed.revoke()
    expect(() => f.phases.assertPage("p1")).not.toThrow()
    await expect(answer(sealedModel)).rejects.toThrow("no longer active")
    expect(f.phases.settledPhases("p1")).toEqual([expect.objectContaining({ role: "answer", renders: 1 })])
    // Replaced: a new attempt never inherits the earlier attempt's consumption.
    const first = f.phases.begin(f.input, f.factory)
    await answer(first.phaseModel({ ...scope, role: "answer" }, f.fallback))
    const retry = f.phases.begin(f.input, f.factory)
    expect(() => f.phases.settledPhases("p1")).toThrow("no longer active")
    retry.complete()
    expect(f.phases.settledPhases("p1")).toEqual([expect.objectContaining({ role: "answer", renders: 0, evidence: undefined })])
    // Failed: a render that throws seals nothing and reports nothing.
    const failed = f.phases.begin(f.input, f.factory)
    const model = failed.phaseModel({ ...scope, role: "answer" }, f.fallback)
    await answer(model)
    await expect(answer(model, { phase: "answer", section_id: "missing_partial" })).rejects.toThrow()
    expect(() => failed.complete()).toThrow("no longer active")
    expect(() => f.phases.settledPhases("p1")).toThrow("no longer active")
    // Disposed: no attempt remains.
    const last = f.phases.begin(f.input, f.factory)
    await answer(last.phaseModel({ ...scope, role: "answer" }, f.fallback))
    last.complete()
    expect(f.phases.settledPhases("p1")).toEqual([expect.objectContaining({ renders: 1 })])
    f.phases.dispose()
    expect(() => f.phases.settledPhases("p1")).toThrow("no longer active")
  })
})
