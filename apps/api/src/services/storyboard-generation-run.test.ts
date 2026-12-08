import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { createServer } from "node:http"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { z } from "zod"
import { createAcceptedCacheSession, writeCache, createProviderRegistry, type StructuredTextRequest } from "@adt/llm"
import { createBookStorage, writeSectioningLifecycle, type Storage } from "@adt/storage"
import { PageSectioningOutput, WebRenderingOutput, StoryboardGenerationEvidence, type StoryboardRenderOrigin } from "@adt/types"
import { readStoryboardProtection, readStoryboardGenerationEvidence, readAcceptedLLMCache, inspectStoryboardGeneration, loadBookConfig,
  computePackagingInputHash, captureStoryboardSource } from "@adt/pipeline"
import { errorHandler } from "../middleware/error-handler.js"
import { createDebugRoutes } from "../routes/debug.js"
import { createPageRoutes } from "../routes/pages.js"
import { createPromptRoutes } from "../routes/prompts.js"
import { createStageRunner } from "./stage-runner.js"
import { exportProject } from "./export-service.js"
import { importProject } from "./import-service.js"
import { reRenderPage } from "./page-edit-service.js"
import { createStoryboardGenerationRun, readStoryboardGenerationPlan } from "./storyboard-generation-run.js"
import { readSkippedPageIds, writeSkippedPageIds } from "./page-skips.js"

let root: string, promptsDir: string, configPath: string
let variant = ""
let calls: StructuredTextRequest[], hook: (() => void) | undefined
const label = "book", pageId = "p1"
const messageText = (request: StructuredTextRequest) => typeof request.messages[0].content === "string"
  ? request.messages[0].content : request.messages[0].content.filter(part => part.type === "text").map(part => part.text).join("")
const tree = () => PageSectioningOutput.parse({ reasoning: "source", sections: [1, 2].map(n => ({
  sectionId: `p1_sec00${n}`, sectionType: "text", pageNumber: 1, isPruned: false, backgroundColor: "white", textColor: "black",
  nodes: [{ nodeId: `p1_t${n}`, role: "text", text: `Text ${n}`, isPruned: false }],
})) })
const registry = createProviderRegistry().register({ manifest: {
  id: "fixture", displayName: "Fixture", modalities: ["structured-text"], credentialFields: [],
  capabilities: { "structured-text": { strategies: ["native-schema"], recursiveSchemas: true, imageInput: true, temperature: true } },
}, credentialSchema: z.object({}), cacheFingerprint: () => ({ adapterVersion: "fixture-v1" }),
createStructuredTextBackend: () => ({ generateStructured: async <T>(request: StructuredTextRequest) => {
  calls.push(request); hook?.()
  const context = JSON.parse(messageText(request)) as { section_id: string; leaf_texts: Array<{ text_id: string; text: string }> }
  return { object: { reasoning: "fixture", content: `<section data-section-id="${context.section_id}" data-section-type="text"${variant ? ` class="${variant}"` : ""}>${context.leaf_texts.map(leaf =>
    `<p data-id="${leaf.text_id}">${leaf.text}</p>`).join("")}</section>` } as T, usage: { inputTokens: 5, outputTokens: 8 } }
} }) }).freeze()
const read = <T>(fn: (storage: Storage) => T) => { const storage = createBookStorage(label, root); try { return fn(storage) } finally { storage.close() } }
const options = () => ({ label, pageId, booksDir: root, promptsDir, configPath, credentials: {}, registry })
const plan = () => read(storage => readStoryboardGenerationPlan({ ...options(), storage }))
const output = () => read(storage => storage.getLatestNodeData("web-rendering", pageId)!)
const evidence = () => read(storage => readStoryboardGenerationEvidence(storage, pageId, output().version))
const fresh = (userInstruction = "", extras: { signal?: AbortSignal; origin?: StoryboardRenderOrigin } = {}) => {
  const snapshot = read(storage => readStoryboardProtection(storage, label, root, configPath, promptsDir))
  return reRenderPage({ ...options(), sectionIndex: 0, origin: { kind: "section-rerender", scope: "section", userInstruction },
    consent: { action: "section", inputReceipt: snapshot.inputReceipt, pages: [snapshot.pages[0]], sectionIds: ["p1_sec001"] }, ...extras })
}
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "storyboard-integrated-")); promptsDir = path.join(root, "prompts"); fs.mkdirSync(promptsDir)
  configPath = path.join(root, "global.yaml")
  fs.writeFileSync(configPath, "role_types: {}\nstructure_types: {}\ndefault_model: fixture:render\ndefault_render_strategy: llm\nrender_strategies:\n  llm:\n    render_type: llm\n    config:\n      prompt: render\n      max_retries: 0\n")
  fs.writeFileSync(path.join(promptsDir, "render.liquid"), '{% chat role: "user" %}{"section_id":{{ section_id | json }},"leaf_texts":{{ leaf_texts | json }}}{% endchat %}')
  read(storage => {
    storage.putExtractedPage({ pageId, pageNumber: 1, text: "Text", images: [], pageImage: { imageId: "p1_page", buffer: Buffer.from("pixels"), hash: "pixels", width: 100, height: 100, format: "png" } })
    storage.putNodeData("page-sectioning", pageId, tree())
    storage.putNodeData("web-rendering", pageId, { source: "ai", sections: tree().sections.map((section, sectionIndex) => ({ sectionId: section.sectionId, sectionIndex,
      sectionType: "text", reasoning: "prior", html: `<section data-section-id="${section.sectionId}"><p>Previous ${sectionIndex}</p></section>` })) })
  })
  calls = []; hook = undefined; variant = ""
})
afterEach(() => fs.rmSync(root, { recursive: true, force: true }))

it("AC-17: AC-19: current-output diagnostic proof rereads selected evidence without content, cache or evidence writes", async () => {
  await reRenderPage(options())
  read(storage => {
    const snapshot = readStoryboardProtection(storage, label, root, configPath, promptsDir)
    const run = createStoryboardGenerationRun({ ...options(), storage, snapshot })
    const versions = storage.getNodeVersionFingerprint(), rendering = storage.getLatestNodeData("web-rendering", pageId)
    try {
      expect(run.verifyCurrent(pageId)).toBe(true)
      expect(run.verifyCurrent("outside-window")).toBe(false)
      expect(storage.getNodeVersionFingerprint()).toEqual(versions)
      expect(storage.getLatestNodeData("web-rendering", pageId)).toEqual(rendering)
      fs.appendFileSync(path.join(promptsDir, "render.liquid"), "changed since admission")
      expect(run.verifyCurrent(pageId)).toBe(false)
      expect(storage.getNodeVersionFingerprint()).toEqual(versions)
    } finally { run.discard() }
  })
  expect(calls).toHaveLength(2)
})

it.each(["manual", "unknown", "imported", "missing", "incomplete", "absent-evidence"] as const)(
  "AC-17: AC-19: diagnostic proof does not accept %s output", async state => {
    if (state !== "absent-evidence") await reRenderPage(options())
    read(storage => {
      const original = WebRenderingOutput.parse(storage.getLatestNodeData("web-rendering", pageId)!.data)
      if (state === "missing") storage.putNodeData("web-rendering", pageId, null)
      else if (state === "manual") storage.putNodeData("web-rendering", pageId, { ...original, source: "manual" })
      else if (state === "unknown") { const { source: _source, ...legacy } = original; storage.putNodeData("web-rendering", pageId, legacy) }
      else if (state === "imported") storage.putNodeData("web-rendering", pageId, { ...original, imported: true })
      else if (state === "incomplete") storage.putNodeData("web-rendering", pageId, { ...original, sections: original.sections.slice(0, 1) })
      const snapshot = readStoryboardProtection(storage, label, root, configPath, promptsDir)
      const run = createStoryboardGenerationRun({ ...options(), storage, snapshot })
      const versions = storage.getNodeVersionFingerprint()
      try { expect(run.verifyCurrent(pageId)).toBe(false); expect(storage.getNodeVersionFingerprint()).toEqual(versions) }
      finally { run.discard() }
    })
    expect(calls).toHaveLength(state === "absent-evidence" ? 0 : 2)
  },
)

it("AC-17: AC-18: diagnostic proof rereads physical image bytes even when selected version and admission receipt match", async () => {
  await reRenderPage(options())
  read(storage => {
    const snapshot = readStoryboardProtection(storage, label, root, configPath, promptsDir)
    const run = createStoryboardGenerationRun({ ...options(), storage, snapshot })
    const versions = storage.getNodeVersionFingerprint()
    try {
      expect(run.verifyCurrent(pageId)).toBe(true)
      const image = storage.getImageMeta(`${pageId}_page`)!
      fs.writeFileSync(path.join(root, label, image.relativePath), "changed actual pixels")
      const current = readStoryboardProtection(storage, label, root, configPath, promptsDir)
      expect(current.pages[0].receipt).toBe(snapshot.pages[0].receipt)
      expect(run.verifyCurrent(pageId)).toBe(false)
      expect(storage.getNodeVersionFingerprint()).toEqual(versions)
    } finally { run.discard() }
  })
  expect(calls).toHaveLength(2)
})

it("AC-17: AC-20: diagnostic proof rejects changed selection, cancellation and deliberate fresh actions", async () => {
  await reRenderPage(options())
  read(storage => {
    const snapshot = readStoryboardProtection(storage, label, root, configPath, promptsDir)
    const controller = new AbortController()
    const run = createStoryboardGenerationRun({ ...options(), storage, snapshot, signal: controller.signal })
    const trial = createStoryboardGenerationRun({ ...options(), storage, snapshot, requests: [{ pageId,
      origin: { kind: "section-rerender", scope: "section" }, sectionIds: ["p1_sec001"],
      consent: { action: "section", inputReceipt: snapshot.inputReceipt, pages: [snapshot.pages[0]], sectionIds: ["p1_sec001"] } }] })
    try {
      expect(run.verifyCurrent(pageId)).toBe(true)
      expect(trial.verifyCurrent(pageId)).toBe(false)
      const original = storage.getLatestNodeData("web-rendering", pageId)!
      storage.putNodeData("web-rendering", pageId, original.data)
      expect(run.verifyCurrent(pageId)).toBe(false)
      controller.abort(new Error("run cancelled"))
      expect(() => run.verifyCurrent(pageId)).toThrow("run cancelled")
    } finally { run.discard(); trial.discard() }
  })
  expect(calls).toHaveLength(2)
})

it("AC-17: AC-20: ordinary scoped proof is eligible but explicit replacement consent is never acknowledged as reuse", async () => {
  await reRenderPage(options())
  read(storage => {
    const snapshot = readStoryboardProtection(storage, label, root, configPath, promptsDir)
    const consent = { action: "stage" as const, inputReceipt: snapshot.inputReceipt, pages: [snapshot.pages[0]], sectionIds: [] }
    const request = { pageId, origin: { kind: "stage" as const, scope: "page" as const }, sectionIds: [] }
    const make = (extra: Partial<Parameters<typeof createStoryboardGenerationRun>[0]>) => createStoryboardGenerationRun({ ...options(), storage, snapshot, ...extra })
    const ordinary = make({ requests: [request] })
    const targeted = make({ requests: [{ ...request, consent }] })
    const whole = make({ consent })
    const outside = make({ requests: [] })
    const switching = make({ snapshot: { ...snapshot, layoutSwitch: true } })
    try {
      expect(ordinary.verifyCurrent(pageId)).toBe(true)
      expect(targeted.verifyCurrent(pageId)).toBe(false)
      expect(whole.verifyCurrent(pageId)).toBe(false)
      expect(outside.verifyCurrent(pageId)).toBe(false)
      expect(switching.verifyCurrent(pageId)).toBe(false)
    } finally { for (const run of [ordinary, targeted, whole, outside, switching]) run.discard() }
  })
  expect(calls).toHaveLength(2)
})

it("AC-17: AC-19: AC-27f: AC-27g: the same planner excludes imported AI claims, handles absent recipe, then counts current output as zero", async () => {
  const before = output()
  read(storage => storage.putNodeData("web-rendering", pageId, { ...WebRenderingOutput.parse(before.data), imported: true }))
  expect(plan().snapshot.workCount).toBe(0)
  expect(plan().plan.unknown.map(page => page.pageId)).toEqual([pageId])
  await expect(reRenderPage(options())).rejects.toThrow(/STORYBOARD_INPUT_CHANGED/)
  expect(calls).toHaveLength(0)
  read(storage => storage.putNodeData("web-rendering", pageId, before.data))
  expect(plan().snapshot.workCount).toBe(1)
  await reRenderPage(options())
  expect(calls).toHaveLength(2)
  expect(plan().snapshot.workCount).toBe(0)
  const accepted = output(), versions = read(storage => storage.getNodeVersionFingerprint())
  fs.rmSync(path.join(root, label, ".cache"), { recursive: true, force: true })
  read(storage => storage.clearStepRuns(["web-rendering"]))
  await reRenderPage(options()); await reRenderPage(options())
  expect(calls).toHaveLength(2)
  expect(output()).toEqual(accepted)
  expect(read(storage => storage.getNodeVersionFingerprint())).toEqual(versions)
})

it.each(["current", "historical"] as const)("AC-17: AC-19: %s selected null is missing despite older recipe evidence and keeps version history", async mode => {
  await reRenderPage(options())
  const original = output()
  const missingVersion = read(storage => storage.putNodeData("web-rendering", pageId, null))
  if (mode === "historical") read(storage => {
    storage.putNodeData("web-rendering", pageId, { ...WebRenderingOutput.parse(original.data), source: "manual" })
    expect(storage.setCurrentNodeVersion("web-rendering", pageId, missingVersion)).toBe(true)
  })
  const history = read(storage => storage.getAllNodeVersions("web-rendering", pageId))
  const missing = plan()
  expect(missing.snapshot.pages[0]).toMatchObject({ exists: false, renderingVersion: missingVersion })
  expect(missing.snapshot.workCount).toBe(1)
  expect(missing.plan.manual).toEqual([])
  expect(missing.plan.unknown).toEqual([])
  expect(evidence()).toBeUndefined()
  fs.rmSync(path.join(root, label, ".cache"), { recursive: true, force: true })
  await reRenderPage(options())
  expect(calls).toHaveLength(4)
  const accepted = output()
  expect(accepted.version).toBeGreaterThan(Math.max(...history.map(row => row.version)))
  expect(WebRenderingOutput.parse(accepted.data).source).toBe("ai")
  expect(evidence()?.page).toBeDefined()
  expect(read(storage => storage.getAllNodeVersions("web-rendering", pageId)).slice(0, history.length)).toEqual(history)
  const versions = read(storage => storage.getNodeVersionFingerprint())
  await reRenderPage(options())
  expect(plan().snapshot.workCount).toBe(0)
  expect(calls).toHaveLength(4)
  expect(read(storage => storage.getNodeVersionFingerprint())).toEqual(versions)
  read(storage => expect(storage.setCurrentNodeVersion("web-rendering", pageId, original.version)).toBe(true))
  await reRenderPage(options())
  expect(calls).toHaveLength(4)
  expect(output()).toEqual(original)
  read(storage => expect(storage.setCurrentNodeVersion("web-rendering", pageId, missingVersion)).toBe(true))
  expect(plan().snapshot.workCount).toBe(1)
  expect(evidence()).toBeUndefined()
})

it.each([undefined, "automatic", "section-rerender"] as const)("AC-19: AC-20d: AC-20j: AC-22g: %s partial fill from null stays generated and completion avoids repeated provider calls", async kind => {
  read(storage => storage.putNodeData("web-rendering", pageId, null))
  const snapshot = read(storage => readStoryboardProtection(storage, label, root, configPath, promptsDir))
  await reRenderPage({ ...options(), sectionIndex: 0, targetSectionId: "p1_sec001",
    ...(kind ? { origin: { kind, scope: "section" as const } } : {}),
    consent: { action: "section", inputReceipt: snapshot.inputReceipt, pages: [snapshot.pages[0]], sectionIds: ["p1_sec001"] } })
  const partial = WebRenderingOutput.parse(output().data)
  expect(partial.source).toBe("ai")
  expect(partial.sections).toHaveLength(1)
  expect(calls.map(call => JSON.parse(messageText(call)).section_id)).toEqual(["p1_sec001"])
  expect(plan().snapshot.workCount).toBe(1)
  expect(plan().plan.unknown).toEqual([])
  expect(evidence()?.freshSections.map(section => section.sectionId)).toEqual(kind === "section-rerender" ? ["p1_sec001"] : [])
  if (kind === "section-rerender") {
    // Missing B still requires whole-page membership reconciliation; execution
    // retains A from its fresh receipt inside that page operation.
    expect(plan().plan.work).toEqual([{ pageId }])
    fs.rmSync(path.join(root, label, ".cache"), { recursive: true, force: true })
  }
  await reRenderPage(options())
  expect(calls.map(call => JSON.parse(messageText(call)).section_id)).toEqual(["p1_sec001", "p1_sec002"])
  expect(WebRenderingOutput.parse(output().data).sections[0]).toEqual(partial.sections[0])
  expect(WebRenderingOutput.parse(output().data).sections).toHaveLength(2)
  expect(evidence()?.page).toBeDefined()
  if (kind === "section-rerender") {
    const response = await createDebugRoutes(root, promptsDir, configPath).request(`/books/${label}/debug/llm-logs`)
    // One attempt for fresh A and one for B; even an accepted-overlay hit for A
    // would add a third log, so this proves evidence reuse before cache lookup.
    expect(await response.json()).toMatchObject({ total: 2 })
  }
  const versions = read(storage => storage.getNodeVersionFingerprint())
  await reRenderPage(options())
  expect(plan().snapshot.workCount).toBe(0)
  expect(calls).toHaveLength(2)
  expect(read(storage => storage.getNodeVersionFingerprint())).toEqual(versions)
})

it.each(["failure", "cancel"] as const)("AC-22i: AC-24a: %s while filling null preserves selection/history and completed ordinary raw calls", async mode => {
  read(storage => storage.putNodeData("web-rendering", pageId, null))
  const missing = output(), history = read(storage => storage.getAllNodeVersions("web-rendering", pageId))
  const controller = new AbortController()
  hook = () => {
    if (calls.length !== 2) return
    if (mode === "failure") throw new Error("B failed after A completed")
    controller.abort(new Error("cancel B after A completed"))
  }
  await expect(reRenderPage({ ...options(), signal: controller.signal })).rejects.toThrow()
  expect(output()).toEqual(missing)
  expect(read(storage => storage.getAllNodeVersions("web-rendering", pageId))).toEqual(history)
  expect(evidence()).toBeUndefined()
  expect(read(storage => storage.getNodeItemIds("accepted-llm-cache"))).toEqual([])
  expect(plan().snapshot.workCount).toBe(1)
  hook = undefined
  await reRenderPage(options())
  // A remains a raw-cache hit. Cancellation after B's valid response retains B too.
  expect(calls).toHaveLength(mode === "failure" ? 3 : 2)
  expect(plan().snapshot.workCount).toBe(0)
  expect(evidence()?.page).toBeDefined()
  expect(read(storage => storage.getNodeItemIds("accepted-llm-cache"))).toEqual([])
})

it.each([{}, { sections: [] }, { source: "manual", sections: [] }, { source: "ai", imported: true, sections: [] }])(
  "AC-19: non-null protected empty output never becomes missing through consumer recipe eligibility (%j)", async value => {
    read(storage => storage.putNodeData("web-rendering", pageId, value))
    const before = output(), versions = read(storage => storage.getNodeVersionFingerprint())
    expect(plan().snapshot.pages[0].exists).toBe(true)
    expect(plan().snapshot.workCount).toBe(0)
    await expect(reRenderPage(options())).rejects.toThrow(/STORYBOARD_INPUT_CHANGED/)
    expect(calls).toHaveLength(0)
    expect(output()).toEqual(before)
    expect(read(storage => storage.getNodeVersionFingerprint())).toEqual(versions)
  },
)

it("AC-20d: AC-20e: fresh A is retained while ordinary B fills missing evidence, then changed A inputs permit regeneration", async () => {
  await fresh()
  expect(calls).toHaveLength(1)
  expect(evidence()?.page).toBeUndefined()
  expect(evidence()?.freshSections.map(section => section.sectionId)).toEqual(["p1_sec001"])
  const a = WebRenderingOutput.parse(output().data).sections[0]
  expect(plan().plan.work).toEqual([{ pageId, sectionIds: ["p1_sec002"] }])
  await reRenderPage(options())
  expect(calls).toHaveLength(2)
  expect(JSON.parse(messageText(calls[1])).section_id).toBe("p1_sec002")
  expect(WebRenderingOutput.parse(output().data).sections[0]).toEqual(a)
  expect(plan().snapshot.workCount).toBe(0)
  read(storage => { const changed = tree(); changed.sections[0].nodes[0].text = "Changed A"; storage.putNodeData("page-sectioning", pageId, changed) })
  await reRenderPage(options())
  expect(calls).toHaveLength(3)
  expect(WebRenderingOutput.parse(output().data).sections[0].html).toContain("Changed A")
})

it("AC-20b: AC-21: AC-26: every explicit trial is fresh; identical typed output changes classification once and stays protected after settings", async () => {
  await reRenderPage(options())
  const generated = output()
  await fresh(); await fresh()
  expect(calls).toHaveLength(4)
  expect(output().version).toBe(generated.version)
  await fresh("Use this layout")
  expect(calls).toHaveLength(5)
  const manual = output()
  expect(WebRenderingOutput.parse(manual.data).source).toBe("manual")
  expect(manual.version).toBe(generated.version + 1)
  await fresh("Use this layout")
  expect(calls).toHaveLength(6)
  expect(output().version).toBe(manual.version)
  fs.appendFileSync(configPath, "concurrency: 2\n")
  expect(plan().snapshot.workCount).toBe(0)
  await expect(reRenderPage(options())).rejects.toThrow(/STORYBOARD_INPUT_CHANGED/)
  expect(read(storage => storage.getAllNodeVersions("web-rendering", pageId).some(row => row.version === generated.version))).toBe(true)
})

it.each(["failure", "cancel", "prompt-race"] as const)("AC-22d: AC-22i: AC-24: %s after provider start preserves accepted output and cache", async mode => {
  await fresh()
  const accepted = output(), before = read(storage => storage.getNodeVersionFingerprint())
  const controller = new AbortController()
  hook = () => {
    if (mode === "failure") throw new Error("fixture provider failed")
    if (mode === "cancel") controller.abort(new Error("fixture cancelled"))
    if (mode === "prompt-race") fs.appendFileSync(path.join(promptsDir, "render.liquid"), " changed")
  }
  await expect(fresh("", { signal: controller.signal })).rejects.toThrow()
  expect(output()).toEqual(accepted)
  expect(read(storage => storage.getNodeVersionFingerprint())).toEqual(before)
})

it("AC-27a: AC-27b: plain prompt Save is free and cancellation of a later trial keeps the saved prompt", async () => {
  await fresh()
  const accepted = output()
  const prompts = createPromptRoutes(promptsDir, root)
  const content = fs.readFileSync(path.join(promptsDir, "render.liquid"), "utf8") + "{% comment %}saved independently{% endcomment %}"
  const response = await prompts.request(`/books/${label}/prompts/render`, {
    method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ content }),
  })
  expect(response.status, await response.text()).toBe(200)
  expect(calls).toHaveLength(1)
  expect(output()).toEqual(accepted)
  const controller = new AbortController()
  hook = () => controller.abort(new Error("cancel trial after Save"))
  await expect(fresh("", { signal: controller.signal })).rejects.toThrow()
  expect(output()).toEqual(accepted)
  const saved = await prompts.request(`/books/${label}/prompts/render`)
  expect((await saved.json() as { content: string }).content).toBe(content)
})

it("AC-23: AC-24: acceptance survives reopen and masks prior request files without a filesystem write-through window", async () => {
  await fresh()
  const first = evidence()!
  expect(first.operationId).toBeTruthy()
  const response = await createDebugRoutes(root, promptsDir, configPath).request(`/books/${label}/debug/llm-logs`)
  const logs = await response.json() as { logs: Array<{ data: { params: { cache: { operationId: string; acceptance: string }; publication: { renderingVersion: number } } } }> }
  expect(logs.logs[0].data.params.cache).toMatchObject({ operationId: first.operationId, acceptance: "operation-accepted" })
  expect(logs.logs[0].data.params.publication.renderingVersion).toBe(output().version)
  const keys = read(storage => storage.getNodeItemIds("accepted-llm-cache"))
  expect(keys.length).toBeGreaterThan(0)
  expect(keys.map(key => read(storage => readAcceptedLLMCache(storage, key))).some(value => value && (value as {state: string}).state === "accepted")).toBe(true)
  await reRenderPage(options())
  expect(calls).toHaveLength(2)
  const current = read(storage => {
    const run = createStoryboardGenerationRun({ ...options(), storage, snapshot: readStoryboardProtection(storage, label, root, configPath, promptsDir) })
    const prepared = run.prepare(pageId)
    try { return inspectStoryboardGeneration({ recipe: prepared.captured.recipe, ...prepared }).current } finally { run.discard() }
  })
  expect(current).toBe(true)
})

it("AC-26: required fresh/changed-recipe work with identical content leaves packaging identity unchanged", async () => {
  await reRenderPage(options())
  const assets = path.join(root, "assets"); fs.mkdirSync(assets)
  const hash = () => read(storage => computePackagingInputHash({ storage, bookDir: path.join(root, label), label,
    language: "en", outputLanguages: ["en"], title: "Book", webAssetsDir: assets, config: {} }))
  const before = hash(), accepted = output()
  await fresh()
  expect(output().version).toBe(accepted.version)
  expect(hash()).toBe(before)
  fs.appendFileSync(path.join(promptsDir, "render.liquid"), "{% comment %}New saved recipe, same request{% endcomment %}")
  expect(plan().snapshot.workCount).toBe(1)
  await reRenderPage(options())
  expect(output().version).toBe(accepted.version)
  expect(hash()).toBe(before)
  expect(plan().snapshot.workCount).toBe(0)
})

it.each(["stage", "page-rerender", "automatic", "merge-render", "unprune"] as const)(
  "AC-20g: AC-20h: AC-20i: AC-20j: the cache-policy adapter never makes %s fresh", kind => {
    read(storage => {
      const snapshot = readStoryboardProtection(storage, label, root, configPath, promptsDir)
      // Admission is covered through real producer callers. This assertion pins
      // the consumer allowlist independently of a shared service's origin.
      const run = createStoryboardGenerationRun({ ...options(), storage, snapshot,
        requests: [{ pageId, origin: { kind, scope: kind === "stage" || kind === "page-rerender" ? "page" : "section" }, sectionIds: ["p1_sec001"] }] })
      try { expect(run.prepare(pageId).session.cache.policy).toBe("ordinary") } finally { run.discard() }
    })
  },
)

it("AC-20l: deterministic templates render/reuse without artificial fresh model calls", async () => {
  const templates = path.join(root, "templates"); fs.mkdirSync(templates)
  fs.writeFileSync(path.join(templates, "plain.liquid"), '<section data-section-id="{{ section_id }}" data-section-type="{{ section_type }}">{% for leaf in leaf_texts %}<p data-id="{{ leaf.text_id }}">{{ leaf.text }}</p>{% endfor %}</section>')
  fs.writeFileSync(configPath, "role_types: {}\nstructure_types: {}\ndefault_render_strategy: deterministic\nrender_strategies:\n  deterministic:\n    render_type: template\n    config:\n      template: plain\n")
  await fresh()
  await reRenderPage(options())
  const accepted = output(), versions = read(storage => storage.getNodeVersionFingerprint())
  await reRenderPage(options())
  expect(calls).toHaveLength(0)
  expect(output()).toEqual(accepted)
  expect(read(storage => storage.getNodeVersionFingerprint())).toEqual(versions)
})

it("AC-18: compatibility: existing computed prompt includes render and then reuse with dependency evidence", async () => {
  const prompt = path.join(promptsDir, "render.liquid"), partial = path.join(promptsDir, "_render.liquid")
  fs.copyFileSync(prompt, partial)
  fs.writeFileSync(prompt, '{% assign fragment = "_render" %}{% include fragment %}')
  await reRenderPage(options())
  const accepted = output()
  expect(calls).toHaveLength(2)
  await reRenderPage(options())
  expect(output()).toEqual(accepted)
  expect(calls).toHaveLength(2)
  fs.appendFileSync(partial, "{% comment %}changed computed dependency{% endcomment %}")
  expect(plan().snapshot.workCount).toBe(1)
  await reRenderPage(options())
  expect(plan().snapshot.workCount).toBe(0)
})

it("AC-20k: AC-20m: custom activity and fixed section actions remain refused before provider work", async () => {
  const before = output()
  read(storage => { const changed = tree(); changed.sections[0].sectionType = "activity_custom_sorting"; storage.putNodeData("page-sectioning", pageId, changed) })
  await expect(fresh()).rejects.toThrow(/STORYBOARD_INPUT_CHANGED/)
  read(storage => storage.putNodeData("page-sectioning", pageId, tree()))
  fs.writeFileSync(configPath, fs.readFileSync(configPath, "utf8").replace("render_type: llm", "render_type: fixed_layout"))
  await expect(fresh()).rejects.toThrow(/STORYBOARD_INPUT_CHANGED/)
  expect(calls).toHaveLength(0)
  expect(output()).toEqual(before)
})


it("AC-26: first recipe acceptance and identical manual classification do not change packaged content", async () => {
  read(storage => storage.putNodeData("web-rendering", pageId, { source: "ai", sections: tree().sections.map((section, sectionIndex) => ({
    sectionId: section.sectionId, sectionIndex, sectionType: "text", reasoning: "fixture",
    html: `<section data-section-id="${section.sectionId}" data-section-type="text"><p data-id="p1_t${sectionIndex + 1}">Text ${sectionIndex + 1}</p></section>`,
  })) }))
  const assets = path.join(root, "assets"); fs.mkdirSync(assets)
  const hash = () => read(storage => computePackagingInputHash({ storage, bookDir: path.join(root, label), label,
    language: "en", outputLanguages: ["en"], title: "Book", webAssetsDir: assets, config: {} }))
  const before = hash(), initial = output()
  await reRenderPage(options())
  expect(output().version).toBe(initial.version)
  expect(hash()).toBe(before)
  await fresh("Keep the same markup")
  expect(WebRenderingOutput.parse(output().data).source).toBe("manual")
  expect(output().version).toBe(initial.version + 1)
  expect(hash()).toBe(before)
})


it("AC-17: AC-24: AC-24b: intact project archive/restore preserves current receipts and masks stale raw request files", async () => {
  await reRenderPage(options())
  const staleKey = "d".repeat(64)
  read(storage => storage.putNodeData("accepted-llm-cache", staleKey, { version: 1,
    operationId: "33333333-3333-4333-8333-333333333333", state: "superseded" }))
  writeCache(path.join(root, label, ".cache"), staleKey, { stale: true })
  fs.writeFileSync(path.join(root, label, `${label}.pdf`), "%PDF-1.7 fixture; no extraction in this archive test")
  const { stream } = await exportProject(label, root)
  const reader = stream.getReader(), chunks: Uint8Array[] = []
  for (;;) { const next = await reader.read(); if (next.done) break; chunks.push(next.value) }
  const restoredRoot = path.join(root, "restored"); fs.mkdirSync(restoredRoot)
  await importProject(Buffer.concat(chunks), restoredRoot)
  const before = calls.length
  await reRenderPage({ ...options(), booksDir: restoredRoot })
  expect(calls).toHaveLength(before)
  const restored = createBookStorage(label, restoredRoot)
  try {
    expect(restored.getLatestNodeData("web-rendering", pageId)).toEqual(output())
    const session = createAcceptedCacheSession({ policy: "ordinary", cacheDir: path.join(restoredRoot, label, ".cache"),
      accepted: { read: key => readAcceptedLLMCache(restored, key) } })
    expect(session.cache.read(staleKey)).toBeNull(); session.discard()
  } finally { restored.close() }
})

it.each([false, true])("AC-17: AC-20a: AC-20c: AC-20f: AC-28: HTTP section actions use fresh transport; the real stage retains A and completes B once (targeted=%s)", async targeted => {
  fs.writeFileSync(configPath, fs.readFileSync(configPath, "utf8").replace("fixture:render", "custom:fixture") + "page_sectioning:\n  mode: page\n")
  writeSectioningLifecycle(path.join(root, label), "page", true)
  const requestedSections: string[] = []
  const server = createServer(async (request, response) => {
    try {
      const chunks: Buffer[] = []
      for await (const chunk of request) chunks.push(Buffer.from(chunk))
      const body = JSON.parse(Buffer.concat(chunks).toString()) as { messages: Array<{ role: string; content: string }> }
      const context = JSON.parse(body.messages.find(message => message.role === "user")!.content) as {
        section_id: string; leaf_texts: Array<{ text_id: string; text: string }>
      }
      requestedSections.push(context.section_id)
      response.writeHead(200, { "Content-Type": "application/json" })
      response.end(JSON.stringify({ id: "fixture", object: "chat.completion", created: 0, model: "fixture",
        choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: JSON.stringify({ reasoning: "transport fixture",
          content: `<section data-section-id="${context.section_id}" data-section-type="text">${context.leaf_texts.map(leaf => `<p data-id="${leaf.text_id}">${leaf.text}</p>`).join("")}</section>`,
        }) } }], usage: { prompt_tokens: 5, completion_tokens: 8, total_tokens: 13 } }))
    } catch (error) { response.writeHead(500); response.end(String(error)) }
  })
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve))
  const address = server.address()
  if (!address || typeof address === "string") throw new Error("Missing fixture listener")
  const baseUrl = `http://127.0.0.1:${address.port}/v1`
  const routes = createPageRoutes(root, promptsDir, "", configPath).onError(errorHandler)
  const requestFresh = async (kind?: "section-rerender" | "activity-regenerate") => {
    const snapshot = read(storage => readStoryboardProtection(storage, label, root, configPath, promptsDir))
    const response = await routes.request(`/books/${label}/pages/${pageId}/re-render?sectionIndex=0`, {
      method: "POST", headers: { "Content-Type": "application/json", "X-Custom-Base-URL": baseUrl },
      body: JSON.stringify({ targetSectionId: "p1_sec001", ...(kind ? { origin: { kind, scope: "section", userInstruction: "" } } : {}),
        consent: { action: "section", inputReceipt: snapshot.inputReceipt, pages: [snapshot.pages[0]], sectionIds: ["p1_sec001"] } }),
    })
    expect(response.status, await response.text()).toBe(200)
  }
  const runStage = (restorePageIds?: string[], extra: Partial<Parameters<ReturnType<typeof createStageRunner>["run"]>[1]> = {}) => createStageRunner().run(label, { booksDir: root, promptsDir, configPath,
    credentials: { custom: { baseUrl } }, fromStage: "storyboard", toStage: "storyboard", restorePageIds, ...extra }, { emit: () => {} })
  try {
    await requestFresh("section-rerender")
    await requestFresh("activity-regenerate")
    expect(requestedSections).toEqual(["p1_sec001", "p1_sec001"])
    // A legacy indexed call with a valid scoped receipt remains ordinary;
    // the producer never fabricates explicit-user intent from sectionIndex.
    await requestFresh()
    expect(requestedSections).toEqual(["p1_sec001", "p1_sec001"])
    const kept = WebRenderingOutput.parse(output().data).sections[0]
    const keptEvidence = StoryboardGenerationEvidence.parse(evidence()).freshSections.find(owner => owner.sectionId === "p1_sec001")
    const keptSource = read(storage => captureStoryboardSource(storage, pageId)?.baseline?.get("p1_sec001"))
    await runStage(targeted ? [pageId] : undefined)
    expect(requestedSections).toEqual(["p1_sec001", "p1_sec001", "p1_sec002"])
    expect(WebRenderingOutput.parse(output().data).sections[0]).toEqual(kept)
    expect(StoryboardGenerationEvidence.parse(evidence()).freshSections.find(owner => owner.sectionId === "p1_sec001")).toEqual(keptEvidence)
    read(storage => {
      const source = captureStoryboardSource(storage, pageId)!
      expect(source.baseline?.get("p1_sec001")).toEqual(keptSource)
      expect(source.baseline?.get("p1_sec002")).toEqual(source.sections.get("p1_sec002"))
    })
    const accepted = output(), versions = read(storage => storage.getNodeVersionFingerprint())
    await runStage(); await runStage()
    expect(requestedSections).toHaveLength(3)
    expect(output()).toEqual(accepted)
    expect(read(storage => storage.getNodeVersionFingerprint())).toEqual(versions)
    // Metadata-only retry acknowledgement must work even though B1 selects no
    // render work. It cannot manufacture another rendering/evidence/cache row.
    read(storage => writeSkippedPageIds(storage, [pageId, "outside-window"]))
    const beforeRetry = read(storage => storage.getNodeVersionFingerprint(["page-skips"]))
    const skipVersion = read(storage => storage.getSelectedNodeVersion("page-skips", "book"))!
    await runStage([pageId])
    expect(requestedSections).toHaveLength(3)
    expect(output()).toEqual(accepted)
    expect(read(storage => readSkippedPageIds(storage))).toEqual(["outside-window"])
    expect(read(storage => storage.getSelectedNodeVersion("page-skips", "book"))).toBe(skipVersion + 1)
    expect(read(storage => storage.getNodeVersionFingerprint(["page-skips"]))).toEqual(beforeRetry)
    await runStage([pageId])
    expect(read(storage => storage.getSelectedNodeVersion("page-skips", "book"))).toBe(skipVersion + 1)
    read(storage => writeSkippedPageIds(storage, [pageId, "outside-window"]))
    const cancelled = new AbortController(); cancelled.abort()
    await expect(runStage([pageId], { signal: cancelled.signal })).rejects.toThrow()
    expect(read(storage => readSkippedPageIds(storage))).toEqual(["outside-window", pageId])
    expect(read(storage => storage.getNodeVersionFingerprint(["page-skips"]))).toEqual(beforeRetry)

    read(storage => storage.putNodeData("web-rendering", pageId, { ...WebRenderingOutput.parse(accepted.data), source: "manual" }))
    const manual = output(), protectedVersions = read(storage => storage.getNodeVersionFingerprint())
    await expect(runStage([pageId])).rejects.toThrow(/STORYBOARD_INPUT_CHANGED/)
    expect(output()).toEqual(manual)
    expect(read(storage => storage.getNodeVersionFingerprint())).toEqual(protectedVersions)
    read(storage => expect(storage.setCurrentNodeVersion("web-rendering", pageId, accepted.version)).toBe(true))

    // Whole-run refusal is deliberately conservative: a raced current page
    // must retain its skip and stop before unrelated remaining paid work.
    read(storage => {
      storage.putExtractedPage({ pageId: "p2", pageNumber: 2, text: "Second", images: [], pageImage: {
        imageId: "p2_page", buffer: Buffer.from("pixels2"), hash: "pixels2", width: 100, height: 100, format: "png" } })
      const source = tree()
      storage.putNodeData("page-sectioning", "p2", { ...source, sections: source.sections.map((section, i) => ({
        ...section, sectionId: `p2_sec00${i + 1}`, pageNumber: 2,
        nodes: section.nodes.map(node => ({ ...node, nodeId: node.nodeId.replace("p1", "p2") })),
      })) })
    })
    const retainedEvidence = evidence()
    read(storage => writeSkippedPageIds(storage, [pageId, "p2", "outside-window"]))
    await runStage()
    expect(requestedSections).toEqual(["p1_sec001", "p1_sec001", "p1_sec002", "p2_sec001", "p2_sec002"])
    expect(output()).toEqual(accepted); expect(evidence()).toEqual(retainedEvidence)
    expect(read(storage => readSkippedPageIds(storage))).toEqual(["outside-window"])
    read(storage => {
      writeSkippedPageIds(storage, [pageId, "p2", "outside-window"])
      const source = PageSectioningOutput.parse(storage.getLatestNodeData("page-sectioning", "p2")!.data)
      source.sections[0].nodes[0].text = "Changed second-page input"
      storage.putNodeData("page-sectioning", "p2", source)
    })
    const beforeConflict = read(storage => storage.getNodeVersionFingerprint())
    const imagePath = read(storage => path.join(root, label, storage.getImageMeta(`${pageId}_page`)!.relativePath))
    await expect(runStage(undefined, { pageSkips: {
      isSkipped: () => false, onSkip: () => () => {},
      admit: () => { fs.writeFileSync(imagePath, "changed between planning and diagnostic acceptance") },
    } })).rejects.toThrow(/STORYBOARD_INPUT_CHANGED/)
    expect(output()).toEqual(accepted)
    expect(read(storage => storage.getNodeVersionFingerprint())).toEqual(beforeConflict)
    expect(read(storage => readSkippedPageIds(storage))).toEqual(["outside-window", pageId, "p2"])
    expect(requestedSections).toHaveLength(5)
  } finally {
    server.closeAllConnections()
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
  }
})


it("AC-20d: pruning C while A is fresh admits page membership reconciliation and renders only B", async () => {
  read(storage => {
    const source = tree(); source.sections.push({ ...source.sections[1], sectionId: "p1_sec003",
      nodes: [{ nodeId: "p1_t3", role: "text", text: "Text 3", isPruned: false }] })
    storage.putNodeData("page-sectioning", pageId, source)
    const rendered = WebRenderingOutput.parse(output().data); rendered.sections.push({ ...rendered.sections[1], sectionId: "p1_sec003", sectionIndex: 2 })
    storage.putNodeData("web-rendering", pageId, rendered)
  })
  await fresh()
  const kept = WebRenderingOutput.parse(output().data).sections[0]
  read(storage => { const source = PageSectioningOutput.parse(storage.getLatestNodeData("page-sectioning", pageId)!.data)
    source.sections[2].isPruned = true; storage.putNodeData("page-sectioning", pageId, source) })
  expect(plan().plan.work).toEqual([{ pageId }])
  await reRenderPage(options())
  expect(calls.map(call => JSON.parse(messageText(call)).section_id)).toEqual(["p1_sec001", "p1_sec002"])
  expect(WebRenderingOutput.parse(output().data).sections).toHaveLength(2)
  expect(WebRenderingOutput.parse(output().data).sections[0]).toEqual(kept)
  expect(plan().snapshot.workCount).toBe(0)
  await reRenderPage(options()); expect(calls).toHaveLength(2)
})


it("AC-17: AC-23: AC-28: reuse is an execution diagnostic, not a model call or a count-read side effect", async () => {
  await reRenderPage(options())
  const before = read(storage => storage.getNodeVersionFingerprint()), callsBefore = calls.length
  const info = vi.spyOn(console, "info").mockImplementation(() => {})
  try {
    plan(); expect(info).not.toHaveBeenCalled()
    await reRenderPage(options())
    expect(info).toHaveBeenCalledWith(expect.stringContaining("reused current accepted output"))
    expect(calls).toHaveLength(callsBefore)
    expect(read(storage => storage.getNodeVersionFingerprint())).toEqual(before)
  } finally { info.mockRestore() }
})


it("AC-20n: AC-24: fresh A on a current page carries sibling proof and selected history keeps its own recipe", async () => {
  await reRenderPage(options())
  const original = output(), sibling = WebRenderingOutput.parse(original.data).sections[1]
  variant = "fresh-target"
  await fresh()
  const accepted = output(), before = calls.length
  expect(accepted.version).toBeGreaterThan(original.version)
  expect(WebRenderingOutput.parse(accepted.data).sections[1]).toEqual(sibling)
  expect(evidence()?.page).toBeDefined()
  await reRenderPage(options()); expect(calls).toHaveLength(before); expect(output()).toEqual(accepted)
  read(storage => expect(storage.setCurrentNodeVersion("web-rendering", pageId, original.version)).toBe(true))
  expect(plan().snapshot.workCount).toBe(0)
  await reRenderPage(options()); expect(calls).toHaveLength(before); expect(output()).toEqual(original)
  read(storage => expect(storage.setCurrentNodeVersion("web-rendering", pageId, accepted.version)).toBe(true))
  expect(plan().snapshot.workCount).toBe(0)
})

it("AC-22i: AC-23: a live page skip discards its generation session and resume reuses only completed ordinary raw calls", async () => {
  fs.writeFileSync(configPath, fs.readFileSync(configPath, "utf8").replace("fixture:render", "custom:fixture") + "page_sectioning:\n  mode: page\n")
  writeSectioningLifecycle(path.join(root, label), "page", true)
  const requested: string[] = []
  let skipped = false, assertAdmission: ((pageIds: string[]) => void) | undefined
  const skipListeners = new Set<(id: string) => void>(), resumeListeners = new Set<(id: string) => void>()
  const server = createServer(async (request, response) => {
    try {
      const chunks: Buffer[] = []; for await (const chunk of request) chunks.push(Buffer.from(chunk))
      const body = JSON.parse(Buffer.concat(chunks).toString()) as { messages: Array<{ role: string; content: string }> }
      const context = JSON.parse(body.messages.find(message => message.role === "user")!.content) as {
        section_id: string; leaf_texts: Array<{ text_id: string; text: string }>
      }
      requested.push(context.section_id)
      const abandoned = requested.length === 2
      if (abandoned) {
        skipped = true; for (const listener of skipListeners) listener(pageId)
        assertAdmission!([pageId])
        skipped = false; for (const listener of resumeListeners) listener(pageId)
      }
      response.writeHead(200, { "Content-Type": "application/json" })
      response.end(JSON.stringify({ id: "fixture", object: "chat.completion", created: 0, model: "fixture",
        choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: JSON.stringify({ reasoning: "transport fixture",
          content: `<section data-section-id="${context.section_id}" data-section-type="text" data-attempt="${abandoned ? "abandoned" : "accepted"}">${context.leaf_texts.map(leaf => `<p data-id="${leaf.text_id}">${leaf.text}</p>`).join("")}</section>`,
        }) } }], usage: { prompt_tokens: 5, completion_tokens: 8, total_tokens: 13 } }))
    } catch (error) { response.writeHead(500); response.end(String(error)) }
  })
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve))
  const address = server.address(); if (!address || typeof address === "string") throw new Error("Missing fixture listener")
  const run = () => createStageRunner().run(label, { booksDir: root, promptsDir, configPath,
    credentials: { custom: { baseUrl: `http://127.0.0.1:${address.port}/v1` } }, fromStage: "storyboard", toStage: "storyboard",
    pageSkips: {
      isSkipped: () => skipped,
      admit: (_ids, guard) => { assertAdmission = guard },
      onSkip: listener => { skipListeners.add(listener); return () => { skipListeners.delete(listener) } },
      onResume: listener => { resumeListeners.add(listener); return () => { resumeListeners.delete(listener) } },
    },
  }, { emit: () => {} })
  try {
    const before = output()
    await run()
    expect(requested).toEqual(["p1_sec001", "p1_sec002", "p1_sec002"])
    expect(output().version).toBe(before.version + 1)
    expect(JSON.stringify(output().data)).not.toContain("abandoned")
    expect(read(storage => readSkippedPageIds(storage))).toEqual([])
    expect(skipListeners.size).toBe(0); expect(resumeListeners.size).toBe(0)
    const response = await createDebugRoutes(root, promptsDir, configPath).request(`/books/${label}/debug/llm-logs`)
    const logs = (await response.json() as { logs: Array<{ data: { cancelled?: boolean; cacheHit: boolean; params: { cache: { operationId: string } } } }> }).logs.map(log => log.data)
    expect(logs.filter(log => log.cancelled)).toHaveLength(1)
    expect(logs.filter(log => log.cacheHit)).toHaveLength(1)
    expect(new Set(logs.map(log => log.params.cache.operationId)).size).toBe(2)
    const accepted = output(), versions = read(storage => storage.getNodeVersionFingerprint())
    await run()
    expect(requested).toHaveLength(3); expect(output()).toEqual(accepted)
    expect(read(storage => storage.getNodeVersionFingerprint())).toEqual(versions)
  } finally {
    server.closeAllConnections()
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
  }
})

it("AC-17: AC-19: fixed current-output retry acknowledges only its diagnostic with no provider or content versions", async () => {
  fs.writeFileSync(configPath, fs.readFileSync(configPath, "utf8").replace("render_type: llm", "render_type: fixed_layout") + "page_sectioning:\n  mode: page\n")
  writeSectioningLifecycle(path.join(root, label), "page", true)
  read(storage => {
    storage.putNodeData("web-rendering", pageId, null)
    storage.putNodeData("positioned-text", pageId, { drawItems: [], pageWidth: 100, pageHeight: 100, renderWidth: 100, renderHeight: 100 })
    storage.putNodeData("image-filtering", pageId, { images: [] })
  })
  const run = (restorePageIds?: string[], signal?: AbortSignal) => createStageRunner().run(label, {
    booksDir: root, promptsDir, configPath, credentials: {}, fromStage: "storyboard", toStage: "storyboard", restorePageIds, signal,
  }, { emit: () => {} })
  await run()
  const accepted = output(), acceptedEvidence = evidence()
  expect(plan().snapshot.workPageIds).toEqual([])
  read(storage => writeSkippedPageIds(storage, [pageId, "outside-window"]))
  const versions = read(storage => storage.getNodeVersionFingerprint(["page-skips"]))
  await run([pageId])
  expect(read(storage => readSkippedPageIds(storage))).toEqual(["outside-window"])
  expect(output()).toEqual(accepted); expect(evidence()).toEqual(acceptedEvidence)
  expect(read(storage => storage.getNodeVersionFingerprint(["page-skips"]))).toEqual(versions)
  read(storage => writeSkippedPageIds(storage, [pageId]))
  const cancelled = new AbortController(); cancelled.abort()
  await expect(run([pageId], cancelled.signal)).rejects.toThrow()
  expect(read(storage => readSkippedPageIds(storage))).toEqual([pageId])
  expect(output()).toEqual(accepted); expect(evidence()).toEqual(acceptedEvidence)
  expect(calls).toHaveLength(0)
})
