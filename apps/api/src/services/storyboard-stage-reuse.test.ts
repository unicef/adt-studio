import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { randomUUID } from "node:crypto"
import { createServer, type Server } from "node:http"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { createBookStorage, openBookDb, writeSectioningLifecycle, type Storage } from "@adt/storage"
import { PageSectioningOutput, StoryboardGenerationEvidence, WebRenderingOutput } from "@adt/types"
import { createReviewApplicationContext, type ReviewApplicationContext } from "@adt/pipeline"
import { observeStoryboardProtection } from "../../../../packages/pipeline/src/storyboard-admission.js"
import { createStoryboardGenerationRun } from "../../../../packages/pipeline/src/storyboard-generation-run.js"
import { acceptStoryboardGeneration } from "../../../../packages/pipeline/src/storyboard-generation.js"
import { storyboardInputSources } from "./storyboard-input-sources.js"
import { storyboardReviewSeam } from "./storyboard-review.js"
import { createStageRunner } from "./stage-runner.js"

// Only the screenshot device is replaced. The API stage, HTTP provider client,
// phase authority, renderer, review loop and SQLite publication are real.
const device = vi.hoisted(() => ({ calls: 0 }))
const lifecycle = vi.hoisted(() => ({
  active: new Map<object, number>(), events: [] as Array<{ kind: string; active: number }>,
  afterResult: undefined as (() => Promise<void>) | undefined,
  revoke: undefined as (() => void) | undefined,
}))
vi.mock("@adt/llm", async original => {
  const real = await original<typeof import("@adt/llm")>()
  return { ...real,
    createAcceptedCacheSession: (...args: Parameters<typeof real.createAcceptedCacheSession>) => {
      const session = real.createAcceptedCacheSession(...args)
      lifecycle.active.set(session.cache, 0)
      const snapshot = session.snapshot, discard = session.discard
      session.snapshot = () => { lifecycle.events.push({ kind: "snapshot", active: lifecycle.active.get(session.cache)! }); return snapshot() }
      session.discard = () => { lifecycle.events.push({ kind: "discard", active: lifecycle.active.get(session.cache)! }); discard() }
      return session
    },
    createLLMModel: (options: Parameters<typeof real.createLLMModel>[0]) => {
      const model = real.createLLMModel(options), generate = model.generateObject
      model.generateObject = async <T>(...args: Parameters<typeof generate>) => {
        const cache = options.cacheAccess
        if (cache) lifecycle.active.set(cache, (lifecycle.active.get(cache) ?? 0) + 1)
        try { const result = await generate<T>(...args); await lifecycle.afterResult?.(); return result }
        finally { if (cache) lifecycle.active.set(cache, lifecycle.active.get(cache)! - 1) }
      }
      return model
    },
  }
})
// Narrow real-storage instrumentation: when armed, only the static reuse
// acquisition's read of p1's Sectioning record throws the given error object.
const storageFault = vi.hoisted(() => ({ error: undefined as Error | undefined, thrown: 0 }))
vi.mock("@adt/storage", async original => {
  const real = await original<typeof import("@adt/storage")>()
  return { ...real,
    createBookStorage: (...args: Parameters<typeof real.createBookStorage>) => {
      const storage = real.createBookStorage(...args), latest = storage.getLatestNodeData.bind(storage)
      storage.getLatestNodeData = ((node: string, itemId: string) => {
        if (storageFault.error && node === "page-sectioning" && itemId === "p1" &&
          new Error().stack?.includes("captureReflowableStoryboardInputs")) { storageFault.thrown++; throw storageFault.error }
        return latest(node, itemId)
      }) as typeof storage.getLatestNodeData
      return storage
    },
  }
})
vi.mock("@adt/pipeline", async original => ({
  ...await original<typeof import("@adt/pipeline")>(),
  prepareAndAdmitStoryboardGeneration: async (...args: Parameters<typeof import("@adt/pipeline").prepareAndAdmitStoryboardGeneration>) => {
    const real = await original<typeof import("@adt/pipeline")>()
    const operation = await real.prepareAndAdmitStoryboardGeneration(...args), begin = operation.beginPageAttempt
    operation.beginPageAttempt = (...args) => {
      const attempt = begin(...args)
      lifecycle.revoke = attempt.revoke
      return attempt
    }
    return operation
  },
  createScreenshotRenderer: async () => ({ screenshot: async () => { device.calls++; return "cGl4ZWxz" }, close: async () => {} }),
}))
let root: string, promptsDir: string, configPath: string, webAssetsDir: string
let context: ReviewApplicationContext, server: Server, baseUrl: string
let calls: string[], targets: string[], renderClass: string, onRequest: (kind: string) => Promise<void>
const content = '<section data-section-id="p1_sec001" data-section-type="text"><p data-id="p1_t1">Text</p></section>'
const read = <T>(fn: (storage: Storage) => T) => {
  const storage = createBookStorage("book", root)
  try { return fn(storage) } finally { storage.close() }
}
const output = () => read(storage => storage.getLatestNodeData("web-rendering", "p1"))
const evidence = () => read(storage => storage.getLatestNodeData("storyboard-generation-evidence", JSON.stringify(["p1", output()!.version]))?.data)
const run = (signal?: AbortSignal) => createStageRunner().run("book", {
  booksDir: root, promptsDir, configPath, webAssetsDir, reviewApplicationContext: context,
  credentials: { custom: { baseUrl } }, fromStage: "storyboard", toStage: "storyboard", renderOnly: true, pageErrorPolicy: "stop", signal,
}, { emit() {} })

beforeEach(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "stage-reuse-"))
  promptsDir = path.join(root, "prompts"); fs.mkdirSync(promptsDir)
  webAssetsDir = path.join(root, "assets"); fs.mkdirSync(webAssetsDir)
  configPath = path.join(root, "config.yaml")
  fs.writeFileSync(configPath, "role_types: {}\nstructure_types: {}\ndefault_model: custom:fixture\npage_sectioning:\n  mode: page\ndefault_render_strategy: llm\nrender_strategies:\n  llm:\n    render_type: llm\n    config:\n      prompt: render\n      max_retries: 0\n      visual_refinement:\n        enabled: true\n        prompt: review\n        max_iterations: 1\n")
  fs.writeFileSync(path.join(promptsDir, "render.liquid"), '{% chat role: "user" %}render fixture target=[{{ section_id }}|{% for leaf in leaf_texts %}{{ leaf.text_id }}~{{ leaf.text }};{% endfor %}]{% endchat %}')
  fs.writeFileSync(path.join(promptsDir, "review.liquid"), '{% chat role: "system" %}review fixture{% endchat %}')
  fs.writeFileSync(path.join(webAssetsDir, "tailwind_css.css"), '@import "tailwindcss" source(none);')
  fs.writeFileSync(path.join(webAssetsDir, "base.bundle.min.js"), "const app = 'underline'")
  context = await createReviewApplicationContext({ webAssetsDir, suppliedIdentity: "stage-test-v1" })
  read(storage => {
    storage.putExtractedPage({ pageId: "p1", pageNumber: 1, text: "Text", images: [], positionedText: { drawItems: [], pageWidth: 100, pageHeight: 100, renderWidth: 100, renderHeight: 100 },
      pageImage: { pageId: "p1", imageId: "p1_page", buffer: Buffer.from("pixels"), hash: "pixels", width: 100, height: 100, format: "png" } })
    storage.putNodeData("page-sectioning", "p1", PageSectioningOutput.parse({ reasoning: "", sections: [{
      sectionId: "p1_sec001", sectionType: "text", pageNumber: 1, isPruned: false, backgroundColor: "white", textColor: "black",
      nodes: [{ nodeId: "p1_t1", role: "text", text: "Text", isPruned: false }],
    }] }))
    storage.putNodeData("image-filtering", "p1", { images: [] })
  })
  writeSectioningLifecycle(path.join(root, "book"), "page", true)
  calls = []; targets = []; renderClass = ""; device.calls = 0; onRequest = async () => {}
  lifecycle.active.clear(); lifecycle.events = []; lifecycle.afterResult = undefined; lifecycle.revoke = undefined
  server = createServer(async (request, response) => {
    const chunks: Buffer[] = []
    for await (const chunk of request) chunks.push(Buffer.from(chunk))
    const body = JSON.parse(Buffer.concat(chunks).toString()) as { messages: Array<{ role: string; content: string }> }
    const kind = body.messages.some(message => message.role === "system" && message.content.includes("review fixture")) ? "review" : "render"
    calls.push(kind)
    await onRequest(kind)
    const text = body.messages.map(message => typeof message.content === "string" ? message.content : JSON.stringify(message.content)).join("\n")
    const target = /target=\[([^|]*)\|([^\]]*)\]/.exec(text)
    if (kind === "render" && target) targets.push(target[1])
    const rendered = target ? `<section data-section-id="${target[1]}" data-section-type="text" class="${renderClass}">${target[2].split(";").filter(Boolean).map(leaf => {
      const [id, value] = leaf.split("~"); return `<p data-id="${id}">${value}</p>`
    }).join("")}</section>` : content
    const result = kind === "review" ? { approved: true, reasoning: "approved", content: "" } : { reasoning: "rendered", content: rendered }
    response.writeHead(200, { "Content-Type": "application/json" })
    response.end(JSON.stringify({ id: "fixture", object: "chat.completion", created: 0, model: "fixture",
      choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: JSON.stringify(result) } }],
      usage: { prompt_tokens: 5, completion_tokens: 8, total_tokens: 13 } }))
  })
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve))
  const address = server.address()
  if (!address || typeof address === "string") throw new Error("Missing HTTP listener")
  baseUrl = `http://127.0.0.1:${address.port}/v1`
})
afterEach(async () => {
  server.closeAllConnections()
  await new Promise<void>(resolve => server.close(() => resolve()))
  fs.rmSync(root, { recursive: true, force: true })
})

it("AC-22/23: accepted output and recipe make a repeat no-work even after raw-cache removal", async () => {
  await run()
  expect(calls).toEqual(["render", "review"])
  const first = output(), screenshots = device.calls
  expect(WebRenderingOutput.parse(first!.data).sections).toHaveLength(1)
  expect(StoryboardGenerationEvidence.parse(evidence()).page).toBeDefined()
  expect(StoryboardGenerationEvidence.parse(evidence()).operationId).toEqual(expect.stringMatching(/^[a-f0-9-]{36}$/))
  fs.rmSync(path.join(root, "book", ".cache"), { recursive: true, force: true })
  await run()
  expect(calls).toEqual(["render", "review"])
  expect(device.calls).toBe(screenshots)
  expect(output()).toEqual(first)
  fs.appendFileSync(path.join(promptsDir, "render.liquid"), " changed")
  await run()
  expect(calls.filter(call => call === "render")).toHaveLength(2)
  expect(device.calls).toBeGreaterThan(screenshots)
})

it.each([false, true])("AC-22d: uncertified review repeats but exact LLM requests hit cache (outside=%s)", async outside => {
  const config = path.join(webAssetsDir, "custom.cjs"), external = path.join(root, "outside.html")
  fs.writeFileSync(external, '<p class="p-[211px]">outside</p>')
  fs.writeFileSync(config, `module.exports = { content: ${JSON.stringify(outside ? [external] : [])} }`)
  fs.writeFileSync(path.join(webAssetsDir, "tailwind_css.css"), `@import "tailwindcss"; @config ${JSON.stringify(config)};`)
  context = await createReviewApplicationContext({ webAssetsDir, suppliedIdentity: outside ? "named-application" : undefined })
  await run()
  expect(calls).toEqual(["render", "review"])
  const first = output(), screenshots = device.calls
  expect(StoryboardGenerationEvidence.parse(evidence()).page).toBeUndefined()
  await run()
  expect(calls).toEqual(["render", "review"])
  expect(device.calls).toBeGreaterThan(screenshots)
  expect(output()).toEqual(first)
  expect(StoryboardGenerationEvidence.parse(evidence()).page).toBeUndefined()
})

it("AC-24: cancellation while the caller still owns a completed call drains it before session discard", async () => {
  const controller = new AbortController()
  let entered!: () => void, release!: () => void
  const started = new Promise<void>(resolve => { entered = resolve })
  const held = new Promise<void>(resolve => { release = resolve })
  lifecycle.afterResult = async () => { entered(); await held }
  let finished = false
  const running = run(controller.signal).finally(() => { finished = true })
  const result = running.catch(error => error)
  try {
    await started
    const before = lifecycle.events.length
    controller.abort(new Error("cancel owned render"))
    await new Promise<void>(resolve => setImmediate(resolve))
    expect(finished).toBe(false)
    expect(lifecycle.events.slice(before)).toEqual([])
    expect(output()).toBeNull()
    release()
    expect(await result).toBeInstanceOf(Error)
    expect(lifecycle.events.filter(event => event.kind === "discard").length).toBeGreaterThan(0)
    expect(lifecycle.events.every(event => event.active === 0)).toBe(true)
    expect(read(storage => storage.getNodeItemIds("accepted-llm-cache"))).toEqual([])
    expect(read(storage => storage.getNodeItemIds("storyboard-generation-evidence"))).toEqual([])
    expect(output()).toBeNull()
    // The ordinary call completed before cancellation and remains reusable.
    const raw = fs.readdirSync(path.join(root, "book", ".cache")).filter(file => /^[a-f0-9]{64}\.json$/.test(file))
    expect(raw).toHaveLength(1)
    lifecycle.afterResult = undefined
    await run()
    expect(calls).toEqual(["render", "review"])
    expect(StoryboardGenerationEvidence.parse(evidence()).page).toBeDefined()
  } finally { release(); await result }
})

it("AC-25: ordinary stage retains certified fresh A while rendering B and publishes complete evidence", async () => {
  read(storage => {
    const data = PageSectioningOutput.parse(storage.getLatestNodeData("page-sectioning", "p1")!.data)
    data.sections.push({ ...data.sections[0], sectionId: "p1_sec002", nodes: [{ nodeId: "p1_t2", role: "text", text: "Second", isPruned: false }] })
    storage.putNodeData("page-sectioning", "p1", data)
  })
  await run()
  const first = output()!, before = WebRenderingOutput.parse(first.data)
  // Establish valid accepted fresh-owner evidence through the canonical
  // collector/acceptor. This fixture does not claim targeted UI execution.
  read(storage => {
    const seam = storyboardReviewSeam("book", root, webAssetsDir, context)!
    const generation = createStoryboardGenerationRun({ storage, label: "book", booksDir: root, configPath,
      credentials: { custom: { baseUrl } }, reviewEvidence: seam.readDescriptor(seam.source, seam.budget) })
    try {
      generation.bind(observeStoryboardProtection(storage, "book", root, configPath, storyboardInputSources(promptsDir, configPath, root, "book")))
      const accepted = acceptStoryboardGeneration({ recipe: generation.prepare("p1").recipe,
        rendering: before, renderingVersion: first.version, freshSectionId: "p1_sec001" })
      expect(accepted.freshSections.map(owner => owner.sectionId)).toEqual(["p1_sec001"])
      expect(accepted.page).toBeUndefined()
      storage.putNodeData("storyboard-generation-evidence", JSON.stringify(["p1", first.version]), accepted)
    } finally { generation.discard() }
  })
  fs.rmSync(path.join(root, "book", ".cache"), { recursive: true, force: true })
  calls = []; device.calls = 0
  await run()
  expect(calls).toEqual(["render", "review"])
  const final = WebRenderingOutput.parse(output()!.data)
  expect(final.sections.map(section => section.sectionId)).toEqual(["p1_sec001", "p1_sec002"])
  expect(final.sections[0]).toEqual(before.sections[0])
  expect(StoryboardGenerationEvidence.parse(evidence()).page).toBeDefined()
  expect(StoryboardGenerationEvidence.parse(evidence()).freshSections.map(owner => owner.sectionId)).toEqual(["p1_sec001"])
})

function addHealthyNeighbor() {
  read(storage => {
    storage.putExtractedPage({ pageId: "p2", pageNumber: 2, text: "Neighbor", images: [], positionedText: { drawItems: [], pageWidth: 100, pageHeight: 100, renderWidth: 100, renderHeight: 100 },
      pageImage: { pageId: "p2", imageId: "p2_page", buffer: Buffer.from("pixels2"), hash: "pixels2", width: 100, height: 100, format: "png" } })
    storage.putNodeData("page-sectioning", "p2", PageSectioningOutput.parse({ reasoning: "", sections: [{
      sectionId: "p2_sec001", sectionType: "text", pageNumber: 2, isPruned: false, backgroundColor: "white", textColor: "black",
      nodes: [{ nodeId: "p2_t1", role: "text", text: "Neighbor", isPruned: false }],
    }] }))
    storage.putNodeData("image-filtering", "p2", { images: [] })
  })
}
function useDynamicRenderPrompt() {
  fs.writeFileSync(path.join(promptsDir, "render_rules.liquid"), "rules fixture")
  fs.writeFileSync(path.join(promptsDir, "render.liquid"), `{% chat role: "user" %}{% assign chosen = 'render_rules' %}{% include chosen %} render fixture target=[{{ section_id }}|{% for leaf in leaf_texts %}{{ leaf.text_id }}~{{ leaf.text }};{% endfor %}]{% endchat %}`)
}
function rawSectioningRows(pageId: string) {
  const db = openBookDb(path.join(root, "book", "book.db"))
  try {
    return {
      rows: db.all("SELECT version, data FROM node_data WHERE node = 'page-sectioning' AND item_id = ? ORDER BY version", [pageId]),
      selected: db.all("SELECT version FROM node_current WHERE node = 'page-sectioning' AND item_id = ?", [pageId]),
    }
  } finally { db.close() }
}
type Emitted = { type: string; step?: string; message?: string; error?: string }

it.each([
  ...(["absent", "null", "malformed-json", "invalid-schema"] as const).map(kind => ["static", kind] as const),
  ...(["absent", "null", "malformed-json", "invalid-schema"] as const).map(kind => ["dynamic", kind] as const),
])("RAC-4: unreadable Sectioning is a page-local missing input and a healthy neighbor completes (%s prompt, %s)", async (prompt, kind) => {
  addHealthyNeighbor()
  if (prompt === "dynamic") useDynamicRenderPrompt()
  if (kind === "absent") {
    const db = openBookDb(path.join(root, "book", "book.db"))
    try { db.run("DELETE FROM node_data WHERE node = ? AND item_id = ?", ["page-sectioning", "p1"]) }
    finally { db.close() }
  } else if (kind === "malformed-json") {
    const db = openBookDb(path.join(root, "book", "book.db"))
    try { db.run("UPDATE node_data SET data = ? WHERE node = 'page-sectioning' AND item_id = 'p1'", ["{broken json"]) }
    finally { db.close() }
  } else read(storage => { storage.putNodeData("page-sectioning", "p1", kind === "null" ? null : { sections: "invalid present value" }) })
  const before = rawSectioningRows("p1")
  const events: Emitted[] = []
  await expect(createStageRunner().run("book", {
    booksDir: root, promptsDir, configPath, webAssetsDir, reviewApplicationContext: context,
    credentials: { custom: { baseUrl } }, fromStage: "storyboard", toStage: "storyboard", renderOnly: true, pageErrorPolicy: "stop",
  }, { emit: event => { events.push(event as Emitted) } })).resolves.toBeUndefined()
  // Only the healthy neighbor reaches the provider and publication.
  expect(calls).toEqual(["render", "review"])
  expect(targets).toEqual(["p2_sec001"])
  expect(output()).toBeNull()
  const neighbor = read(storage => storage.getLatestNodeData("web-rendering", "p2"))
  expect(WebRenderingOutput.parse(neighbor!.data).sections.map(section => section.sectionId)).toEqual(["p2_sec001"])
  expect(read(storage => storage.getNodeItemIds("storyboard-generation-evidence"))).toEqual([JSON.stringify(["p2", neighbor!.version])])
  const neighborEvidence = StoryboardGenerationEvidence.parse(read(storage => storage.getLatestNodeData(
    "storyboard-generation-evidence", JSON.stringify(["p2", neighbor!.version]))!.data))
  // The consumed dynamic prompt must remain uncertified; the static positive certifies.
  expect(neighborEvidence.page !== undefined).toBe(prompt === "static")
  // Reported per page as typed missing input, never as a page failure.
  expect(events).toContainEqual(expect.objectContaining({ type: "step-progress", step: "web-rendering", message: expect.stringContaining("STORYBOARD_PAGE_INPUT_MISSING: p1") }))
  expect(events.some(event => event.type === "step-error")).toBe(false)
  // The unreadable record and its history are retained byte-for-byte.
  expect(rawSectioningRows("p1")).toEqual(before)
})

it("malformed Liquid in the selected render prompt remains fatal, not missing input", async () => {
  addHealthyNeighbor()
  fs.writeFileSync(path.join(promptsDir, "render.liquid"), '{% chat role: "user" %}{% if %}broken{% endchat %}')
  const events: Emitted[] = []
  const error = await createStageRunner().run("book", {
    booksDir: root, promptsDir, configPath, webAssetsDir, reviewApplicationContext: context,
    credentials: { custom: { baseUrl } }, fromStage: "storyboard", toStage: "storyboard", renderOnly: true, pageErrorPolicy: "stop",
  }, { emit: event => { events.push(event as Emitted) } }).then(() => undefined, (reason: unknown) => reason)
  expect(error).toBeInstanceOf(Error)
  expect(String((error as Error).message)).not.toContain("STORYBOARD_PAGE_INPUT_MISSING")
  expect(events.some(event => event.message?.includes("STORYBOARD_PAGE_INPUT_MISSING"))).toBe(false)
  expect(events.filter(event => event.type === "step-error").map(event => event.error)).toEqual(
    ["p1", "p2"].map(pageId => expect.stringMatching(new RegExp(`^${pageId} failed: invalid value expression`))))
  expect(calls).toEqual([])
  expect(output()).toBeNull()
  expect(read(storage => storage.getLatestNodeData("web-rendering", "p2"))).toBeNull()
  expect(read(storage => storage.getNodeItemIds("storyboard-generation-evidence"))).toEqual([])
})

it("a non-SyntaxError failure reading the Sectioning record remains a page failure with its original error", async () => {
  addHealthyNeighbor()
  const injected = new Error("controlled sectioning read failure (not JSON)")
  storageFault.error = injected
  storageFault.thrown = 0
  const before = rawSectioningRows("p1")
  const events: Emitted[] = []
  try {
    await expect(createStageRunner().run("book", {
      booksDir: root, promptsDir, configPath, webAssetsDir, reviewApplicationContext: context,
      credentials: { custom: { baseUrl } }, fromStage: "storyboard", toStage: "storyboard", renderOnly: true, pageErrorPolicy: "stop",
    }, { emit: event => { events.push(event as Emitted) } })).rejects.toThrow("PIPELINE_PAGES_FAILED: p1; total=1")
  } finally { storageFault.error = undefined }
  expect(storageFault.thrown).toBeGreaterThan(0)
  expect(events).toContainEqual(expect.objectContaining({ type: "step-error", step: "web-rendering", error: `p1 failed: ${injected.message}` }))
  expect(events.some(event => event.message?.includes("STORYBOARD_PAGE_INPUT_MISSING"))).toBe(false)
  expect(targets).toEqual(["p2_sec001"])
  expect(output()).toBeNull()
  expect(rawSectioningRows("p1")).toEqual(before)
})

it("AC-24: aborting a pending provider writes no raw or accepted cache and no output", async () => {
  const controller = new AbortController()
  let release!: () => void
  const held = new Promise<void>(resolve => { release = resolve })
  onRequest = async () => { controller.abort(new Error("cancel transport")); await held }
  try {
    await expect(run(controller.signal)).rejects.toThrow()
    expect(calls).toEqual(["render"])
    expect(lifecycle.events.every(event => event.active === 0)).toBe(true)
    expect(lifecycle.events.some(event => event.kind === "discard")).toBe(true)
    expect(output()).toBeNull()
    expect(read(storage => storage.getNodeItemIds("accepted-llm-cache"))).toEqual([])
    expect(read(storage => storage.getNodeItemIds("storyboard-generation-evidence"))).toEqual([])
    const cacheDir = path.join(root, "book", ".cache")
    expect(fs.readdirSync(cacheDir).filter(file => /^[a-f0-9]{64}\.json$/.test(file))).toEqual([])
  } finally { release() }
})

it("AC-24: actual phase revocation reaches the pending model's guard before its cache continuation", async () => {
  onRequest = async () => {
    expect(lifecycle.revoke).toBeTypeOf("function")
    lifecycle.revoke!()
  }
  await expect(run()).rejects.toThrow()
  expect(calls).toEqual(["render"])
  expect(output()).toBeNull()
  expect(read(storage => storage.getNodeItemIds("accepted-llm-cache"))).toEqual([])
  expect(read(storage => storage.getNodeItemIds("storyboard-generation-evidence"))).toEqual([])
  expect(fs.readdirSync(path.join(root, "book", ".cache")).filter(file => /^[a-f0-9]{64}\.json$/.test(file))).toEqual([])
  expect(lifecycle.events.every(event => event.active === 0)).toBe(true)
})

it("AC-22: a mixed repeat dispatches only its changed page and preserves its current sibling", async () => {
  read(storage => {
    storage.putExtractedPage({ pageId: "p2", pageNumber: 2, text: "Second", images: [],
      positionedText: { drawItems: [], pageWidth: 100, pageHeight: 100, renderWidth: 100, renderHeight: 100 },
      pageImage: { pageId: "p2", imageId: "p2_page", buffer: Buffer.from("pixels2"), hash: "pixels2", width: 100, height: 100, format: "png" } })
    const sectioning = PageSectioningOutput.parse(storage.getLatestNodeData("page-sectioning", "p1")!.data)
    sectioning.sections[0] = { ...sectioning.sections[0], sectionId: "p2_sec001", pageNumber: 2,
      nodes: [{ nodeId: "p2_t1", role: "text", text: "Second", isPruned: false }] }
    storage.putNodeData("page-sectioning", "p2", sectioning)
    storage.putNodeData("image-filtering", "p2", { images: [] })
  })
  await expect(run()).resolves.toBeUndefined()
  expect(targets.sort()).toEqual(["p1_sec001", "p2_sec001"])
  const first = output(), p2 = read(storage => storage.getLatestNodeData("web-rendering", "p2"))!
  read(storage => {
    const data = PageSectioningOutput.parse(storage.getLatestNodeData("page-sectioning", "p2")!.data)
    data.sections[0].nodes[0].text = "Changed second"
    storage.putNodeData("page-sectioning", "p2", data)
  })
  targets = []
  await expect(run()).resolves.toBeUndefined()
  expect(targets).toEqual(["p2_sec001"])
  expect(output()).toEqual(first)
  expect(read(storage => storage.getLatestNodeData("web-rendering", "p2")!.version)).toBe(p2.version + 1)
})

it("AC-23/24: an authoritative invalidation masks the raw hit and its replacement commits with page evidence", async () => {
  await run()
  const first = output(), cacheDir = path.join(root, "book", ".cache")
  const file = fs.readdirSync(cacheDir).find(name => /^[a-f0-9]{64}\.json$/.test(name) &&
    JSON.parse(fs.readFileSync(path.join(cacheDir, name), "utf8")).reasoning === "rendered")!
  expect(file).toBeTypeOf("string")
  const key = file.slice(0, -5), invalidated = { version: 1, operationId: randomUUID(), state: "superseded" }
  read(storage => { storage.putNodeData("accepted-llm-cache", key, invalidated) })
  // This consumed retry policy changes the recipe without changing the exact
  // successful provider request or deleting its valid legacy raw cache entry.
  fs.writeFileSync(configPath, fs.readFileSync(configPath, "utf8").replace("max_retries: 0", "max_retries: 1"))
  onRequest = async kind => {
    expect(kind).toBe("render")
    expect(output()).toEqual(first)
    expect(read(storage => storage.getLatestNodeData("accepted-llm-cache", key)!.data)).toEqual(invalidated)
  }
  await run()
  expect(calls).toEqual(["render", "review", "render"])
  expect(output()).toEqual(first)
  const accepted = read(storage => storage.getLatestNodeData("accepted-llm-cache", key)!.data)
  expect(accepted).toMatchObject({ state: "accepted", value: { reasoning: "rendered" } })
  expect(accepted).toHaveProperty("operationId", StoryboardGenerationEvidence.parse(evidence()).operationId)
  expect(lifecycle.events.every(event => event.active === 0)).toBe(true)
})

it("AC-22f: a competing accepted-cache value rolls back actual stage output and generation evidence", async () => {
  await run()
  const first = output(), acceptedBefore = evidence(), cacheDir = path.join(root, "book", ".cache")
  const file = fs.readdirSync(cacheDir).find(name => /^[a-f0-9]{64}\.json$/.test(name) &&
    JSON.parse(fs.readFileSync(path.join(cacheDir, name), "utf8")).reasoning === "rendered")!
  expect(file).toBeTypeOf("string")
  const key = file.slice(0, -5), competing = { version: 1, operationId: randomUUID(), state: "accepted",
    value: { reasoning: "competing", content: "Other accepted result" } }
  read(storage => { storage.putNodeData("accepted-llm-cache", key, { version: 1, operationId: randomUUID(), state: "superseded" }) })
  fs.writeFileSync(configPath, fs.readFileSync(configPath, "utf8").replace("max_retries: 0", "max_retries: 1"))
  renderClass = "new-output"
  onRequest = async kind => {
    if (kind === "render") read(storage => { storage.putNodeData("accepted-llm-cache", key, competing) })
  }
  await expect(run()).rejects.toThrow()
  expect(calls).toEqual(["render", "review", "render", "review"])
  expect(output()).toEqual(first)
  expect(evidence()).toEqual(acceptedBefore)
  expect(read(storage => storage.getLatestNodeData("accepted-llm-cache", key)!.data)).toEqual(competing)
  expect(read(storage => storage.getAllNodeVersions("web-rendering", "p1"))).toHaveLength(1)
  expect(lifecycle.events.every(event => event.active === 0)).toBe(true)
})
