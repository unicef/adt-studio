import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { createServer, type Server } from "node:http"
import { createHash } from "node:crypto"
import { Hono } from "hono"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { createBookStorage, openBookDb, writeSectioningLifecycle, type Storage } from "@adt/storage"
import { PageSectioningOutput, StoryboardGenerationEvidence, WebRenderingOutput, type StoryboardConsent } from "@adt/types"
import { createReviewApplicationContext, putSourceNodeData, readStoryboardProtection, type ReviewApplicationContext } from "@adt/pipeline"
import { storyboardInputSources } from "./storyboard-input-sources.js"
import { createStageRunner } from "./stage-runner.js"
import { reRenderPage, reRenderPages } from "./page-edit-service.js"
import { createPageRoutes } from "../routes/pages.js"
import { createPackageRoutes } from "../routes/package.js"
import { createAdtPreviewRoutes } from "../routes/adt-preview.js"
import { createDebugRoutes } from "../routes/debug.js"
import { errorHandler } from "../middleware/error-handler.js"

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
let calls: string[], targets: string[], served: string[], renderClass: string, onRequest: (kind: string) => Promise<void>
/** Queued visual-review responses (schema-valid); empty means approve. */
let reviews: Array<{ approved: boolean; reasoning: string; content: string }>
const extra: Server[] = []
const content = '<section data-section-id="p1_sec001" data-section-type="text"><p data-id="p1_t1">Text</p></section>'
const read = <T>(fn: (storage: Storage) => T) => {
  const storage = createBookStorage("book", root)
  try { return fn(storage) } finally { storage.close() }
}
const output = () => read(storage => storage.getLatestNodeData("web-rendering", "p1"))
/** Section content without the server-owned prompt input records (SPEC-0011 AC-12). Every use is
 * paired, in the same case, with `recordsOf` on the old and new versions: the generated version
 * keeps its records, a retained/manual entry carries none, a generated target carries its own. */
const withoutRecords = (sections: WebRenderingOutput["sections"]) => sections.map(({ promptInputs: _record, ...entry }) => entry)
const promptSha = (name: string) => createHash("sha256").update(fs.readFileSync(path.join(promptsDir, `${name}.liquid`))).digest("hex")
/** Per section of one stored version: its initial record (name, admitted bytes) and each late
 * phase's consumed record (name, admitted bytes) or unrecorded state; null when it has none. */
const recordsOf = (data: unknown) => WebRenderingOutput.parse(data).sections.map(section => [section.sectionId, section.promptInputs ? {
  render: [section.promptInputs.render.name, section.promptInputs.render.content.sha256],
  ...Object.fromEntries(Object.entries(section.promptInputs.phases ?? {}).map(([role, value]) => [role, "kind" in value ? [value.name, value.content.sha256] : value.status])),
} : null])
/** A section the attempt generated under the fixture strategy: initial and consumed review records. */
const generatedRecord = () => ({ render: ["render", promptSha("render")], review: ["review", promptSha("review")] })
const storedVersion = (version: number, pageId = "p1") => read(storage => storage.getAllNodeVersions("web-rendering", pageId).find(row => row.version === version))
const evidence = () => read(storage => storage.getLatestNodeData("storyboard-generation-evidence", JSON.stringify(["p1", output()!.version]))?.data)
const run = (signal?: AbortSignal) => createStageRunner().run("book", {
  booksDir: root, promptsDir, configPath, webAssetsDir, reviewApplicationContext: context,
  credentials: { custom: { baseUrl } }, fromStage: "storyboard", toStage: "storyboard", renderOnly: true, pageErrorPolicy: "stop", signal,
}, { emit() {} })

beforeEach(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "targeted-reuse-"))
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
    const sectioning = PageSectioningOutput.parse(storage.getLatestNodeData("page-sectioning", "p1")!.data)
    sectioning.sections.push({ ...sectioning.sections[0], sectionId: "p1_sec002", nodes: [{ nodeId: "p1_t2", role: "text", text: "Sibling", isPruned: false }] })
    storage.putNodeData("page-sectioning", "p1", sectioning)
    storage.putNodeData("image-filtering", "p1", { images: [] })
  })
  writeSectioningLifecycle(path.join(root, "book"), "page", true)
  calls = []; targets = []; served = []; renderClass = ""; device.calls = 0; onRequest = async () => {}; reviews = []
  lifecycle.active.clear(); lifecycle.events = []; lifecycle.afterResult = undefined; lifecycle.revoke = undefined
  ;({ server, baseUrl } = await listen("A"))
})
afterEach(async () => {
  for (const listener of [server, ...extra.splice(0)]) {
    listener.closeAllConnections()
    await new Promise<void>(resolve => listener.close(() => resolve()))
  }
  fs.rmSync(root, { recursive: true, force: true })
})

/** One real OpenAI-compatible listener; `tag` records which endpoint served each request. */
async function listen(tag: string): Promise<{ server: Server; baseUrl: string }> {
  const listener = createServer(async (request, response) => {
    const chunks: Buffer[] = []
    for await (const chunk of request) chunks.push(Buffer.from(chunk))
    const body = JSON.parse(Buffer.concat(chunks).toString()) as { messages: Array<{ role: string; content: string }> }
    const kind = body.messages.some(message => message.content.includes("answer fixture")) ? "answer"
      : body.messages.some(message => message.role === "system" && message.content.includes("review fixture")) ? "review" : "render"
    calls.push(kind)
    await onRequest(kind)
    const text = body.messages.map(message => typeof message.content === "string" ? message.content : JSON.stringify(message.content)).join("\n")
    const target = /target=\[([^|]*)\|([^\]]*)\]/.exec(text)
    if (kind === "render" && target) targets.push(target[1])
    served.push(`${tag}:${kind}:${target?.[1] ?? ""}`)
    const rendered = target ? `<section data-section-id="${target[1]}" data-section-type="text" class="${renderClass}">${target[2].split(";").filter(Boolean).map(leaf => {
      const [id, value] = leaf.split("~"); return `<p data-id="${id}">${value}</p>`
    }).join("")}</section>` : content
    const result = kind === "answer" ? { reasoning: "answers", answers: [{ id: "choice", value: "correct" }] } : kind === "review" ? reviews.shift() ?? { approved: true, reasoning: "approved", content: "" } : { reasoning: "rendered", content: rendered }
    response.writeHead(200, { "Content-Type": "application/json" })
    response.end(JSON.stringify({ id: "fixture", object: "chat.completion", created: 0, model: "fixture",
      choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: JSON.stringify(result) } }],
      usage: { prompt_tokens: 5, completion_tokens: 8, total_tokens: 13 } }))
  })
  await new Promise<void>(resolve => listener.listen(0, "127.0.0.1", resolve))
  const address = listener.address()
  if (!address || typeof address === "string") throw new Error("Missing HTTP listener")
  return { server: listener, baseUrl: `http://127.0.0.1:${address.port}/v1` }
}

const fresh = (signal?: AbortSignal, userInstruction?: string, automaticInstruction?: string, kind: "section-rerender" | "activity-regenerate" = "section-rerender") => {
  const snapshot = read(storage => readStoryboardProtection(storage, "book", root, configPath, storyboardInputSources(promptsDir, configPath, root, "book")))
  return reRenderPage({ label: "book", pageId: "p1", sectionIndex: 0, targetSectionId: "p1_sec001",
    origin: { kind, scope: "section", userInstruction, automaticInstruction },
    consent: { action: "section", inputReceipt: snapshot.inputReceipt, pages: snapshot.pages.filter(page => page.pageId === "p1"), sectionIds: ["p1_sec001"] },
    booksDir: root, promptsDir, configPath, webAssetsDir, reviewApplicationContext: context,
    credentials: { custom: { baseUrl } }, signal })
}
const raw = () => {
  const directory = path.join(root, "book", ".cache")
  return Object.fromEntries(fs.existsSync(directory) ? fs.readdirSync(directory).filter(name => /^[a-f0-9]{64}\.json$/.test(name))
    .map(name => [name, fs.readFileSync(path.join(directory, name), "utf8")]) : [])
}
const accepted = () => read(storage => Object.fromEntries(storage.getNodeItemIds("accepted-llm-cache")
  .map(key => [key, storage.getLatestNodeData("accepted-llm-cache", key)!.data])))

// Restore uses the public guarded pointer-selection route, not a new receipt
// writer. Keep all versions of evidence as well as output in these assertions.
const savedHistory = () => read(storage => ({
  output: storage.getAllNodeVersions("web-rendering", "p1"),
  proof: Object.fromEntries(storage.getNodeItemIds("storyboard-generation-evidence")
    .map(key => [key, storage.getAllNodeVersions("storyboard-generation-evidence", key)])),
}))
/** The page's current canonical protection snapshot, scoped to p1 and restore,
 * read immediately before the request exactly as the editor would confirm it. */
const restoreConsent = (): StoryboardConsent => read(storage => {
  const state = readStoryboardProtection(storage, "book", root, configPath, storyboardInputSources(promptsDir, configPath, root, "book"))
  return { action: "restore", inputReceipt: state.inputReceipt, pages: state.pages.filter(page => page.pageId === "p1"), sectionIds: [] }
})
// The route must resolve the book's real configuration, as the stage does, or
// its current input receipt cannot equal the confirmed snapshot.
const requestRestore = (body: Record<string, unknown>) => new Hono().onError(errorHandler).route("/", createPageRoutes(root, promptsDir, webAssetsDir, configPath))
  .request("/books/book/versions/web-rendering/p1/restore", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
const restoreRendering = async (version: number, baseVersion = read(storage => storage.getCurrentNodeVersion("web-rendering", "p1"))) =>
  requestRestore({ version, baseVersion, storyboardConsent: restoreConsent() })

it("restore without page consent is refused without selecting, writing history or calling the provider", async () => {
  await run()
  const first = output()!
  renderClass = "fresh-version"
  await fresh()
  const latest = output()!, history = savedHistory(), cache = accepted()
  expect(latest.version).toBeGreaterThan(first.version)
  calls = []; lifecycle.events = []
  const refused = await requestRestore({ version: first.version, baseVersion: latest.version })
  expect(refused.status).toBe(409)
  expect(await refused.json()).toMatchObject({ error: expect.stringContaining("STORYBOARD_INPUT_CHANGED") })
  expect(read(storage => storage.getSelectedNodeVersion("web-rendering", "p1"))).toBe(latest.version)
  expect(output()).toEqual(latest)
  expect(savedHistory()).toEqual(history)
  expect(accepted()).toEqual(cache)
  expect(calls).toEqual([])
  expect(lifecycle.events).toEqual([])
})

it("restore selects the saved version's current receipt without copying output or refreshing proof", async () => {
  await run()
  const first = output()!, firstProof = evidence()
  renderClass = "fresh-version"
  await fresh()
  expect(output()!.version).toBeGreaterThan(first.version)
  const history = savedHistory(), cache = accepted()
  calls = []; lifecycle.events = []
  const restored = await restoreRendering(first.version)
  expect(restored.status, await restored.clone().text()).toBe(200)
  expect(output()).toEqual(first)
  expect(evidence()).toEqual(firstProof)
  expect(savedHistory()).toEqual(history)
  expect(calls).toEqual([])
  expect(lifecycle.events).toEqual([])
  await run()
  expect(calls).toEqual([])
  expect(lifecycle.events.filter(event => event.kind === "snapshot")).toEqual([])
  expect(output()).toEqual(first)
  expect(savedHistory()).toEqual(history)
  expect(accepted()).toEqual(cache)
})

it("a restored stale receipt cannot borrow a newer version's current recipe", async () => {
  await run()
  const first = output()!, firstProof = evidence()
  read(storage => {
    const source = PageSectioningOutput.parse(storage.getLatestNodeData("page-sectioning", "p1")!.data)
    source.sections[0].nodes[0].text = "Changed source"
    storage.putNodeData("page-sectioning", "p1", source)
  })
  await run()
  const current = output()!, history = savedHistory()
  expect(current.version).toBeGreaterThan(first.version)
  expect(WebRenderingOutput.parse(current.data).sections[0].html).toContain("Changed source")
  calls = []; lifecycle.events = []
  expect((await restoreRendering(first.version)).status).toBe(200)
  expect(savedHistory()).toEqual(history)
  expect(evidence()).toEqual(firstProof)
  expect(calls).toEqual([])
  await run()
  expect(output()!.version).toBeGreaterThan(first.version)
  expect(WebRenderingOutput.parse(output()!.data).sections[0].html).toContain("Changed source")
  expect(lifecycle.events.some(event => event.kind === "snapshot")).toBe(true)
  expect(read(storage => storage.getLatestNodeData("storyboard-generation-evidence", JSON.stringify(["p1", first.version]))!.data)).toEqual(firstProof)
})

it.each(["missing", "invalidated"] as const)("selected %s evidence does not inherit another version's receipt", async kind => {
  await run()
  const first = output()!
  renderClass = "later"
  await fresh()
  const latest = output()!, latestProof = evidence()
  let target = first.version
  if (kind === "missing") {
    // A compatibility writer has real output but no generation receipt.
    target = read(storage => storage.putNodeData("web-rendering", "p1", {
      ...WebRenderingOutput.parse(first.data), sections: WebRenderingOutput.parse(first.data).sections.map(section => ({ ...section, html: section.html.replace("Text", "Unreceipted") })),
    }))
    expect((await restoreRendering(latest.version)).status).toBe(200)
  } else {
    read(storage => storage.putNodeData("storyboard-generation-evidence", JSON.stringify(["p1", first.version]), null))
  }
  const history = savedHistory()
  calls = []; lifecycle.events = []
  expect((await restoreRendering(target)).status).toBe(200)
  expect(savedHistory()).toEqual(history)
  expect(evidence()).toBe(kind === "missing" ? undefined : null)
  expect(calls).toEqual([])
  await run()
  expect(lifecycle.events.some(event => event.kind === "snapshot")).toBe(true)
  expect(StoryboardGenerationEvidence.parse(evidence()).operationId).not.toBe(StoryboardGenerationEvidence.parse(latestProof).operationId)
  expect(read(storage => storage.getLatestNodeData("storyboard-generation-evidence", JSON.stringify(["p1", latest.version]))!.data)).toEqual(latestProof)
})

it("an identical instructed trial retains the generated version for guarded restore; failed restore changes nothing", async () => {
  await run()
  const generated = output()!, generatedProof = evidence()
  // Nonblank typed instructions are a manual-origin trial even when the
  // provider returns identical publishable HTML. An ordinary editor no-op is
  // a different origin and is not used as a stand-in for this contract.
  await fresh(undefined, "Keep these exact words")
  expect(withoutRecords(WebRenderingOutput.parse(output()!.data).sections)).toEqual(withoutRecords(WebRenderingOutput.parse(generated.data).sections))
  expect(WebRenderingOutput.parse(output()!.data).source).toBe("manual")
  expect(output()!.version).toBeGreaterThan(generated.version)
  // The trial's target is its own generated record; the retained sibling has none; the generated version keeps both.
  expect(recordsOf(output()!.data)).toEqual([["p1_sec001", generatedRecord()], ["p1_sec002", null]])
  expect(recordsOf(generated.data)).toEqual([["p1_sec001", generatedRecord()], ["p1_sec002", generatedRecord()]])
  expect(storedVersion(generated.version)).toEqual(generated)
  const history = savedHistory()
  calls = []; lifecycle.events = []
  expect((await restoreRendering(generated.version, generated.version)).status).toBe(409)
  expect(savedHistory()).toEqual(history)
  expect(WebRenderingOutput.parse(output()!.data).source).toBe("manual")
  expect((await restoreRendering(generated.version)).status).toBe(200)
  expect(output()).toEqual(generated)
  expect(evidence()).toEqual(generatedProof)
  expect(savedHistory()).toEqual(history)
  await run()
  expect(output()).toEqual(generated)
  expect(calls).toEqual([])
  expect(lifecycle.events.filter(event => event.kind === "snapshot")).toEqual([])
})

it("selected output invalidation requires work while an explicit restore can select its retained accepted version", async () => {
  await run()
  const generated = output()!, proof = evidence()
  const invalidated = read(storage => storage.putNodeData("web-rendering", "p1", null))
  expect(invalidated).toBeGreaterThan(generated.version)
  expect(read(storage => storage.getSelectedNodeVersion("web-rendering", "p1"))).toBe(invalidated)
  lifecycle.events = []; calls = []
  await run()
  expect(lifecycle.events.some(event => event.kind === "snapshot")).toBe(true)
  expect(output()!.version).toBeGreaterThan(invalidated)
  const history = savedHistory()
  expect((await restoreRendering(generated.version)).status).toBe(200)
  expect(output()).toEqual(generated)
  expect(evidence()).toEqual(proof)
  expect(savedHistory()).toEqual(history)
  calls = []; lifecycle.events = []
  await run()
  expect(calls).toEqual([])
  expect(lifecycle.events.filter(event => event.kind === "snapshot")).toEqual([])
  expect(savedHistory()).toEqual(history)
})

it("fresh section ignores prior exact cache, retains sibling, and commits fresh evidence/cache with its output", async () => {
  await run()
  const generated = output()!
  const before = WebRenderingOutput.parse(output()!.data), oldRaw = raw()
  calls = []; targets = []; renderClass = "fresh"
  await fresh()
  expect(calls).toEqual(["render", "review"])
  expect(targets).toEqual(["p1_sec001"])
  const rendering = WebRenderingOutput.parse(output()!.data)
  expect(rendering.sections[0].html).toContain('class="fresh"')
  expect(withoutRecords([rendering.sections[1]])).toEqual(withoutRecords([before.sections[1]]))
  expect(recordsOf(rendering)).toEqual([["p1_sec001", generatedRecord()], ["p1_sec002", null]])
  expect(recordsOf(generated.data)).toEqual([["p1_sec001", generatedRecord()], ["p1_sec002", generatedRecord()]])
  expect(storedVersion(generated.version)).toEqual(generated)
  const proof = StoryboardGenerationEvidence.parse(evidence())
  expect(proof.freshSections.map(item => item.sectionId)).toEqual(["p1_sec001"])
  expect(Object.values(accepted())).toEqual(expect.arrayContaining([expect.objectContaining({ state: "accepted", operationId: proof.operationId })]))
  expect(raw()).toEqual(oldRaw)
  expect(lifecycle.events.filter(event => event.kind === "snapshot").length).toBeGreaterThan(0)
  expect(lifecycle.events.every(event => event.active === 0)).toBe(true)
  calls = []; targets = []
  await run()
  expect(calls).toEqual([])
  await fresh()
  expect(calls).toEqual(["render", "review"])
})

it.each([undefined, "   ", "Rewrite with shorter sentences"])("only a nonblank user instruction excludes the target from reusable fresh evidence (%s)", async instruction => {
  await run()
  calls = []
  await fresh(undefined, instruction, "Keep the source meaning")
  expect(calls).toEqual(["render", "review"])
  const proof = StoryboardGenerationEvidence.parse(evidence())
  expect(proof.freshSections.map(item => item.sectionId)).toEqual(instruction?.trim() ? [] : ["p1_sec001"])
})

it("failed fresh review leaves previous output, evidence and exact cache untouched", async () => {
  await run()
  const first = output(), before = evidence(), files = raw(), overlay = accepted()
  calls = []; renderClass = "unaccepted"
  onRequest = async kind => { if (kind === "review") lifecycle.revoke!() }
  await expect(fresh()).rejects.toThrow()
  expect(calls).toEqual(["render", "review"])
  expect(output()).toEqual(first)
  expect(evidence()).toEqual(before)
  expect(raw()).toEqual(files)
  expect(accepted()).toEqual(overlay)
  expect(lifecycle.events.every(event => event.active === 0)).toBe(true)
})

// SPEC-0001 AC-23/AC-25: a schema-valid review response whose revised HTML the
// structural validator rejects must not become an accepted exact cache entry.
// Exact keys come from the real llm_log written by the real client.
const twoReviewIterations = () => fs.writeFileSync(configPath, fs.readFileSync(configPath, "utf8").replace("max_iterations: 1", "max_iterations: 2"))
const rejectedRevision = { approved: false, reasoning: "revise", content: '<section data-section-id="p1_sec001" data-section-type="text"><p data-id="p1_unknown">Invented</p></section>' }
const approval = { approved: true, reasoning: "approved after revision", content: "" }
/** Successful visual-review rows, oldest first, read the way the debug route does. */
const reviewRows = () => {
  const db = openBookDb(path.join(root, "book", "book.db"))
  try {
    return (db.all("SELECT data FROM llm_log ORDER BY id") as Array<{ data: string }>)
      .map(row => JSON.parse(row.data) as { taskType: string; success: boolean; params?: { cache?: { operationId: string; key: string } } })
      .filter(entry => entry.taskType === "visual-review")
  } finally { db.close() }
}
const reviewLog = (operationId: string | undefined) => {
  expect(operationId).toEqual(expect.any(String))
  return reviewRows().filter(entry => entry.params?.cache?.operationId === operationId)
}

it("AC-25: a structurally rejected review revision is superseded while the later valid approval is accepted with last-valid HTML", async () => {
  twoReviewIterations()
  await run()
  const generated = output()!
  const before = WebRenderingOutput.parse(output()!.data), files = raw()
  calls = []; renderClass = "fresh"
  reviews = [rejectedRevision, approval]
  await fresh()
  expect(calls).toEqual(["render", "review", "review"])
  const rendering = WebRenderingOutput.parse(output()!.data)
  // Last valid HTML (the fresh initial render) is published; the rejected revision is not.
  expect(rendering.sections[0].html).toContain('class="fresh"')
  expect(rendering.sections[0].html).not.toContain("p1_unknown")
  expect(withoutRecords([rendering.sections[1]])).toEqual(withoutRecords([before.sections[1]]))
  // Two review iterations render the review prompt once: the target keeps one consumed review record.
  expect(recordsOf(rendering)).toEqual([["p1_sec001", generatedRecord()], ["p1_sec002", null]])
  expect(storedVersion(generated.version)).toEqual(generated)
  expect(recordsOf(generated.data)).toEqual([["p1_sec001", generatedRecord()], ["p1_sec002", generatedRecord()]])
  const proof = StoryboardGenerationEvidence.parse(evidence())
  const log = reviewLog(proof.operationId)
  expect(log.map(entry => entry.success)).toEqual([true, true])
  const [rejectedKey, approvedKey] = log.map(entry => entry.params!.cache!.key)
  expect(rejectedKey).not.toBe(approvedKey)
  const overlay = accepted()
  expect(overlay[rejectedKey]).toEqual({ version: 1, operationId: proof.operationId, state: "superseded" })
  expect(overlay[approvedKey]).toEqual({ version: 1, operationId: proof.operationId, state: "accepted", value: approval })
  expect(raw()).toEqual(files)
})

it("AC-25: a validated review revision is published and its response stays accepted", async () => {
  twoReviewIterations()
  await run()
  calls = []; renderClass = "fresh"
  const revision = { approved: false, reasoning: "revise", content: '<section data-section-id="p1_sec001" data-section-type="text" class="revised"><p data-id="p1_t1">Text</p></section>' }
  reviews = [revision, approval]
  await fresh()
  expect(calls).toEqual(["render", "review", "review"])
  expect(WebRenderingOutput.parse(output()!.data).sections[0].html).toContain('class="revised"')
  const proof = StoryboardGenerationEvidence.parse(evidence())
  const [revisedKey, approvedKey] = reviewLog(proof.operationId).map(entry => entry.params!.cache!.key)
  const overlay = accepted()
  expect(overlay[revisedKey]).toEqual({ version: 1, operationId: proof.operationId, state: "accepted", value: revision })
  expect(overlay[approvedKey]).toEqual({ version: 1, operationId: proof.operationId, state: "accepted", value: approval })
})

it("AC-23: failure after a rejected review revision retains the previous accepted value for that exact key", async () => {
  twoReviewIterations()
  await run()
  renderClass = "fresh"
  await fresh()
  const first = output(), before = evidence(), files = raw(), overlay = accepted()
  const priorOperation = StoryboardGenerationEvidence.parse(before).operationId
  const [priorKey] = reviewLog(priorOperation).map(entry => entry.params!.cache!.key)
  // The previous fresh action's real accepted approval for the first review request.
  expect(overlay[priorKey]).toEqual({ version: 1, operationId: priorOperation, state: "accepted", value: { approved: true, reasoning: "approved", content: "" } })
  calls = []
  reviews = [rejectedRevision, approval]
  let reviewsSeen = 0
  onRequest = async kind => { if (kind === "review" && ++reviewsSeen === 2) lifecycle.revoke!() }
  await expect(fresh()).rejects.toThrow()
  expect(calls).toEqual(["render", "review", "review"])
  // The same render response makes the same first review request: the rejected
  // candidate was staged on the previously accepted key and must not replace it.
  const failedRows = reviewLog(reviewRows().at(-1)!.params!.cache!.operationId)
  expect(failedRows[0].params!.cache!.operationId).not.toBe(priorOperation)
  expect(failedRows[0]).toMatchObject({ success: true, params: { cache: { key: priorKey } } })
  expect(output()).toEqual(first)
  expect(evidence()).toEqual(before)
  expect(raw()).toEqual(files)
  expect(accepted()).toEqual(overlay)
  expect(lifecycle.events.every(event => event.active === 0)).toBe(true)
})

type ReviewRow = ReturnType<typeof reviewRows>[number] & { params: { cache: { operationId: string; key: string; disposition?: string; policy: string } } }
const lastOperationRows = () => reviewLog(reviewRows().at(-1)!.params!.cache!.operationId) as ReviewRow[]

it("AC-24a/AC-25: an ordinary run keeps the ungoverned raw response of a rejected revision, so identical required work repeats no review", async () => {
  twoReviewIterations()
  reviews = [rejectedRevision, approval]
  await run()
  // p1_sec001: render, rejected revision, approval; then sibling p1_sec002: render, approval.
  expect(calls).toEqual(["render", "review", "review", "render", "review"])
  const first = output()!
  // The last valid HTML (the initial render) is published, not the rejected revision.
  expect(WebRenderingOutput.parse(first.data).sections[0].html).not.toContain("p1_unknown")
  const firstRows = lastOperationRows()
  expect(firstRows.map(row => [row.success, row.params.cache.policy, row.params.cache.disposition])).toEqual(Array(3).fill([true, "ordinary", "raw-write"]))
  const [rejectedKey, approvedKey, siblingKey] = firstRows.map(row => row.params.cache.key)
  const files = raw()
  // Ungoverned ordinary responses stay ordinary file-cache entries; nothing enters the overlay.
  expect(accepted()).toEqual({})
  // Selected-output invalidation forces real stage work on identical inputs (requests are unchanged).
  read(storage => storage.putNodeData("web-rendering", "p1", null))
  calls = []; lifecycle.events = []
  await run()
  expect(lifecycle.events.some(event => event.kind === "snapshot")).toBe(true)
  expect.soft(calls).toEqual([])
  expect.soft(files[`${rejectedKey}.json`] && JSON.parse(files[`${rejectedKey}.json`])).toEqual(rejectedRevision)
  expect.soft(JSON.parse(files[`${approvedKey}.json`])).toEqual(approval)
  const rerunRows = lastOperationRows()
  expect(rerunRows.map(row => [row.params.cache.key, row.params.cache.disposition])).toEqual([[rejectedKey, "raw-hit"], [approvedKey, "raw-hit"], [siblingKey, "raw-hit"]])
  expect(raw()).toEqual(files)
  expect(WebRenderingOutput.parse(output()!.data).sections).toEqual(WebRenderingOutput.parse(first.data).sections)
})

it("AC-23: an ordinary run supersedes an overlay-governed rejected candidate only through publication, leaving raw files and other accepted entries", async () => {
  twoReviewIterations()
  await run()
  renderClass = "fresh"
  reviews = [rejectedRevision, approval]
  await fresh()
  const freshOperation = StoryboardGenerationEvidence.parse(evidence()).operationId
  const [governedKey, approvedKey] = reviewLog(freshOperation).map(entry => entry.params!.cache!.key)
  const overlay = accepted(), files = raw()
  expect(overlay[governedKey]).toMatchObject({ state: "superseded", operationId: freshOperation })
  // Identical inputs; ordinary policy. The governed first review request misses
  // the superseded overlay and reaches the provider, which rejects again.
  read(storage => storage.putNodeData("web-rendering", "p1", null))
  calls = []; reviews = [rejectedRevision]
  await run()
  expect(calls).toEqual(["review"])
  const rows = lastOperationRows()
  // The sibling's review request is ungoverned and still served from its raw file.
  expect(rows.map(row => [row.params.cache.policy, row.params.cache.key, row.params.cache.disposition])).toEqual([["ordinary", governedKey, "staged-write"], ["ordinary", approvedKey, "overlay-hit"], ["ordinary", expect.any(String), "raw-hit"]])
  // The rejected candidate was staged (never a raw write) and excluded again. Its
  // published superseded marker is equivalent to the stored one, so the acceptance
  // writer leaves the shared overlay exactly as it was (no new accepted value, no new row).
  expect(raw()).toEqual(files)
  expect(accepted()).toEqual(overlay)
  expect(read(storage => storage.getAllNodeVersions("accepted-llm-cache", governedKey).length)).toBe(1)
  expect(WebRenderingOutput.parse(output()!.data).sections[0].html).toContain('class="fresh"')
})

it("aborting after a completed fresh result waits for the tracked caller before discarding candidates", async () => {
  await run()
  const first = output(), before = evidence(), files = raw(), overlay = accepted()
  calls = []; lifecycle.events = []
  let entered!: () => void, release!: () => void
  const atResult = new Promise<void>(resolve => { entered = resolve })
  const held = new Promise<void>(resolve => { release = resolve })
  lifecycle.afterResult = async () => { entered(); await held }
  const controller = new AbortController()
  let settled = false
  const pending = fresh(controller.signal).then(() => { throw new Error("Expected cancellation") }, error => error).finally(() => { settled = true })
  try {
    await atResult
    controller.abort(new Error("cancel fresh"))
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(settled).toBe(false)
    expect(lifecycle.events).toEqual([])
    release()
    expect(await pending).toBeInstanceOf(Error)
    expect(calls).toEqual(["render"])
    expect(output()).toEqual(first); expect(evidence()).toEqual(before)
    expect(raw()).toEqual(files); expect(accepted()).toEqual(overlay)
    expect(lifecycle.events.some(event => event.kind === "discard")).toBe(true)
    expect(lifecycle.events.every(event => event.active === 0)).toBe(true)
  } finally { release(); await pending }
})

it("activity regeneration isolates initial, answer and review candidates in the same fresh session", async () => {
  fs.writeFileSync(configPath, fs.readFileSync(configPath, "utf8").replace("render_type: llm", "render_type: activity").replace("      max_retries: 0", "      max_retries: 0\n      answer_prompt: answers"))
  fs.writeFileSync(path.join(promptsDir, "answers.liquid"), '{% chat role: "user" %}answer fixture {{ activity_html }}{% endchat %}')
  await run()
  const files = raw(), sibling = WebRenderingOutput.parse(output()!.data).sections[1]
  calls = []
  await fresh(undefined, undefined, undefined, "activity-regenerate")
  expect(calls).toEqual(["render", "review", "answer"])
  const after = WebRenderingOutput.parse(output()!.data)
  expect(after.sections[0].activityAnswers).toEqual({ choice: "correct" })
  expect(after.sections[1]).toEqual(sibling)
  expect(raw()).toEqual(files)
  const proof = StoryboardGenerationEvidence.parse(evidence())
  const writes = Object.values(accepted()).filter(entry => (entry as { state: string }).state === "accepted")
  expect(writes).toHaveLength(3)
  expect(writes.every(entry => (entry as { operationId: string }).operationId === proof.operationId)).toBe(true)
})

it.each(["abort", "revoke"])("pending fresh provider %s cannot overwrite old raw or accepted cache", async mode => {
  await run(); await fresh()
  const first = output(), before = evidence(), files = raw(), overlay = accepted()
  calls = []; lifecycle.events = []
  const controller = new AbortController()
  onRequest = async () => { if (mode === "abort") controller.abort(new Error("cancel transport")); else lifecycle.revoke!() }
  await expect(fresh(controller.signal)).rejects.toThrow()
  expect(calls).toEqual(["render"])
  expect(output()).toEqual(first); expect(evidence()).toEqual(before)
  expect(raw()).toEqual(files); expect(accepted()).toEqual(overlay)
  expect(lifecycle.events.some(event => event.kind === "discard")).toBe(true)
  expect(lifecycle.events.every(event => event.active === 0)).toBe(true)
})

it("a changed source refuses fresh publication without accepting its completed candidates", async () => {
  await run(); await fresh()
  const first = output(), before = evidence(), files = raw(), overlay = accepted()
  calls = []; renderClass = "conflicted"
  onRequest = async kind => {
    if (kind === "render") read(storage => {
      const data = PageSectioningOutput.parse(storage.getLatestNodeData("page-sectioning", "p1")!.data)
      data.sections[0].nodes[0].text = "Changed during provider"
      storage.putNodeData("page-sectioning", "p1", data)
    })
  }
  await expect(fresh()).rejects.toThrow()
  expect(calls).toEqual(["render", "review"])
  expect(output()).toEqual(first); expect(evidence()).toEqual(before)
  expect(raw()).toEqual(files); expect(accepted()).toEqual(overlay)
})

it("ordinary unprune fills only the missing owner using its prior raw response rather than fresh policy", async () => {
  await run()
  const generated = output()!
  const initial = WebRenderingOutput.parse(output()!.data)
  read(storage => { storage.putNodeData("web-rendering", "p1", { source: "ai", sections: [initial.sections[1]] }) })
  calls = []
  await reRenderPage({ label: "book", pageId: "p1", sectionIndex: 0, targetSectionId: "p1_sec001",
    origin: { kind: "unprune", scope: "section" }, booksDir: root, promptsDir, configPath, webAssetsDir,
    reviewApplicationContext: context, credentials: { custom: { baseUrl } } })
  expect(calls).toEqual([])
  expect(withoutRecords([WebRenderingOutput.parse(output()!.data).sections[1]])).toEqual(withoutRecords([initial.sections[1]]))
  expect(WebRenderingOutput.parse(output()!.data).sections.map(section => section.sectionId)).toEqual(["p1_sec001", "p1_sec002"])
  // The fill reuses the prior raw response for its admitted owner only (no provider call): the
  // filled owner carries the record of the inputs it rendered from (input identity, not provider
  // execution); the retained sibling carries none; the generated version keeps both of its own.
  expect(recordsOf(output()!.data)).toEqual([["p1_sec001", generatedRecord()], ["p1_sec002", null]])
  expect(storedVersion(generated.version)).toEqual(generated)
  expect(recordsOf(generated.data)).toEqual([["p1_sec001", generatedRecord()], ["p1_sec002", generatedRecord()]])
  expect(StoryboardGenerationEvidence.parse(evidence()).freshSections).toEqual([])
})

// Ordinary page requests: the operation's own current-result proof decides.
const ordinary = (pageIds: string[]) => reRenderPages(pageIds.map(pageId => ({ label: "book", pageId,
  booksDir: root, promptsDir, configPath, webAssetsDir, reviewApplicationContext: context, credentials: { custom: { baseUrl } } })))
const versions = (pageId: string) => read(storage => storage.getAllNodeVersions("web-rendering", pageId).length)
const addSecondPage = () => read(storage => {
  storage.putExtractedPage({ pageId: "p2", pageNumber: 2, text: "Second", images: [], positionedText: { drawItems: [], pageWidth: 100, pageHeight: 100, renderWidth: 100, renderHeight: 100 },
    pageImage: { pageId: "p2", imageId: "p2_page", buffer: Buffer.from("pixels2"), hash: "pixels2", width: 100, height: 100, format: "png" } })
  storage.putNodeData("page-sectioning", "p2", PageSectioningOutput.parse({ reasoning: "", sections: [{
    sectionId: "p2_sec001", sectionType: "text", pageNumber: 2, isPruned: false, backgroundColor: "white", textColor: "black",
    nodes: [{ nodeId: "p2_t1", role: "text", text: "Second", isPruned: false }],
  }] }))
  storage.putNodeData("image-filtering", "p2", { images: [] })
})
const changeSource = (pageId: string, text: string, section = 0) => read(storage => {
  const data = PageSectioningOutput.parse(storage.getLatestNodeData("page-sectioning", pageId)!.data)
  data.sections[section].nodes[0].text = text
  storage.putNodeData("page-sectioning", pageId, data)
})

it("an ordinary page request regenerates only the outdated sibling and retains the accepted fresh owner byte-for-byte", async () => {
  await run()
  renderClass = "fresh"
  await fresh()
  const freshA = WebRenderingOutput.parse(output()!.data).sections[0]
  expect(freshA.html).toContain('class="fresh"')
  const before = output()!
  changeSource("p1", "Sibling changed", 1)
  calls = []; targets = []; renderClass = "ordinary"
  const [result] = await ordinary(["p1"])
  // Only B reached the provider; A's accepted fresh output is kept exactly.
  expect(calls).toEqual(["render", "review"])
  expect(targets).toEqual(["p1_sec002"])
  const accepted = output()!
  expect(accepted.version).toBe(before.version + 1)
  expect(result).toEqual({ version: accepted.version, rendering: accepted.data })
  const rendering = WebRenderingOutput.parse(accepted.data)
  expect(rendering.sections.map(section => [section.sectionId, section.sectionIndex])).toEqual([["p1_sec001", 0], ["p1_sec002", 1]])
  expect(withoutRecords([rendering.sections[0]])).toEqual(withoutRecords([freshA]))
  expect(rendering.sections[1].html).toContain("Sibling changed")
  expect(rendering.sections[1].html).toContain('class="ordinary"')
  // The retained owner carries no record; the regenerated sibling of this ordinary targeted page
  // request (default page origin) carries its own generated record. The fresh version keeps its own.
  expect(recordsOf(rendering)).toEqual([["p1_sec001", null], ["p1_sec002", generatedRecord()]])
  expect(storedVersion(before.version)).toEqual(before)
  expect(recordsOf(before.data)).toEqual([["p1_sec001", generatedRecord()], ["p1_sec002", null]])
  const proof = StoryboardGenerationEvidence.parse(evidence())
  expect(proof).toMatchObject({ pageId: "p1", renderingVersion: accepted.version })
  expect(proof.page).toEqual({ recipe: expect.stringMatching(/^[a-f0-9]{64}$/), output: expect.stringMatching(/^[a-f0-9]{64}$/) })
  // The accepted whole page is current for a later ordinary request.
  calls = []
  const [again] = await ordinary(["p1"])
  expect(calls).toEqual([])
  expect(again).toEqual({ version: accepted.version, rendering: accepted.data })
  expect(output()).toEqual(accepted)
})

it("an ordinary current page returns its previous version without provider work", async () => {
  await run()
  const before = output()!
  calls = []
  const [result] = await ordinary(["p1"])
  expect(calls).toEqual([])
  expect(result).toEqual({ version: before.version, rendering: before.data })
  expect(output()).toEqual(before)
  expect(versions("p1")).toBe(1)
})

it("a mixed batch renders only the outdated page and returns results in request order", async () => {
  addSecondPage()
  await run()
  const current = output()!
  changeSource("p2", "Second changed")
  const outdated = read(storage => storage.getLatestNodeData("web-rendering", "p2")!)
  calls = []; targets = []
  const results = await ordinary(["p1", "p2"])
  expect(calls).toEqual(["render", "review"])
  expect(targets).toEqual(["p2_sec001"])
  expect(results[0]).toEqual({ version: current.version, rendering: current.data })
  const p2 = read(storage => storage.getLatestNodeData("web-rendering", "p2")!)
  expect(p2.version).toBe(outdated.version + 1)
  expect(results[1]).toEqual({ version: p2.version, rendering: p2.data })
  expect(WebRenderingOutput.parse(p2.data).sections[0].html).toContain("Second changed")
  expect(output()).toEqual(current)
})

it("fixed layout publishes changed geometry from the checked common input with accepted evidence, then reuses it", async () => {
  fs.writeFileSync(configPath, "role_types: {}\nstructure_types: {}\npage_sectioning:\n  mode: page\ndefault_render_strategy: fixed\nrender_strategies:\n  fixed:\n    render_type: fixed_layout\n")
  // Fixed layout requires an explicit decision for every page image, as the fixed suite records.
  read(storage => {
    storage.putNodeData("image-filtering", "p1", { images: storage.getPageImages("p1").map(image => ({ imageId: image.imageId, isPruned: true })) })
    if (!storage.getLatestNodeData("positioned-text", "p1")) storage.putNodeData("positioned-text", "p1", { drawItems: [], pageWidth: 100, pageHeight: 100, renderWidth: 100, renderHeight: 100 })
  })
  await run()
  const initial = output()!
  expect(StoryboardGenerationEvidence.parse(evidence())).toMatchObject({ pageId: "p1", renderingVersion: initial.version, freshSections: [] })
  read(storage => {
    const prior = storage.getLatestNodeData("positioned-text", "p1")!.data as { pageWidth: number }
    storage.putNodeData("positioned-text", "p1", { ...prior, pageWidth: prior.pageWidth + 1 })
  })
  const fixedBefore = read(storage => storage.getSelectedNodeVersion("fixed-layout-sectioning", "p1"))
  calls = []
  const [published] = await ordinary(["p1"])
  expect(calls).toEqual([])
  const accepted = output()!
  expect(published).toEqual({ version: initial.version + 1, rendering: accepted.data })
  expect(accepted.data).not.toEqual(initial.data)
  expect(read(storage => storage.getSelectedNodeVersion("fixed-layout-sectioning", "p1"))).toBe((fixedBefore ?? 0) + 1)
  // The accepted version, not the previous one, carries the page recipe and output digest.
  const proof = StoryboardGenerationEvidence.parse(evidence())
  expect(proof).toMatchObject({ pageId: "p1", renderingVersion: accepted.version, freshSections: [] })
  expect(proof.page).toEqual({ recipe: expect.stringMatching(/^[a-f0-9]{64}$/), output: expect.stringMatching(/^[a-f0-9]{64}$/) })
  // A later ordinary request finds that accepted version current: no new version.
  const [again] = await ordinary(["p1"])
  expect(again).toEqual({ version: accepted.version, rendering: accepted.data })
  expect(versions("p1")).toBe(accepted.version)
  expect(calls).toEqual([])
})

it("a stage-consent batch replaces only the named protected page while the AI page keeps its accepted fresh owner", async () => {
  addSecondPage()
  await run()
  renderClass = "fresh"
  await fresh()
  const freshA = WebRenderingOutput.parse(output()!.data).sections[0]
  // A saved manual edit protects p2.
  read(storage => storage.putNodeData("web-rendering", "p2", { ...WebRenderingOutput.parse(storage.getLatestNodeData("web-rendering", "p2")!.data), source: "manual" }))
  changeSource("p1", "Sibling changed", 1)
  // p2's source also changes, so its replacement cannot be served from its earlier raw response.
  changeSource("p2", "Second replaced")
  const before = { p1: output()!, p2: read(storage => storage.getLatestNodeData("web-rendering", "p2")!) }
  const batch = (consent?: import("@adt/types").StoryboardConsent) => reRenderPages(["p1", "p2"].map(pageId => ({ label: "book", pageId, booksDir: root,
    promptsDir, configPath, webAssetsDir, reviewApplicationContext: context, credentials: { custom: { baseUrl } }, consent })))
  // Without consent the protected page refuses the batch before any provider work.
  calls = []
  await expect(batch()).rejects.toThrow("STORYBOARD_INPUT_CHANGED")
  expect(calls).toEqual([])
  const snapshot = read(storage => readStoryboardProtection(storage, "book", root, configPath, storyboardInputSources(promptsDir, configPath, root, "book")))
  expect(snapshot.pages.find(page => page.pageId === "p1")?.classification).toBe("ai")
  const protectedPage = snapshot.pages.find(page => page.pageId === "p2")!
  expect(protectedPage.classification).toBe("manual")
  // The same stage consent on both requests names only p2.
  const consent = { action: "stage" as const, inputReceipt: snapshot.inputReceipt, pages: [protectedPage], sectionIds: [] }
  calls = []; targets = []; renderClass = "ordinary"
  const results = await batch(consent)
  // p1 renders only its outdated sibling; p2 is regenerated as an explicit replacement.
  expect(targets).toEqual(["p1_sec002", "p2_sec001"])
  expect(calls).toEqual(["render", "review", "render", "review"])
  const after = { p1: output()!, p2: read(storage => storage.getLatestNodeData("web-rendering", "p2")!) }
  expect(results).toEqual([{ version: after.p1.version, rendering: after.p1.data }, { version: after.p2.version, rendering: after.p2.data }])
  expect(after.p1.version).toBe(before.p1.version + 1)
  const p1 = WebRenderingOutput.parse(after.p1.data)
  expect(p1.sections.map(section => [section.sectionId, section.sectionIndex])).toEqual([["p1_sec001", 0], ["p1_sec002", 1]])
  expect(withoutRecords([p1.sections[0]])).toEqual(withoutRecords([freshA]))
  expect(p1.sections[1].html).toContain("Sibling changed")
  // The retained owner carries no record; the regenerated sibling carries its own generated record; the fresh version keeps its own.
  expect(recordsOf(p1)).toEqual([["p1_sec001", null], ["p1_sec002", generatedRecord()]])
  expect(storedVersion(before.p1.version)).toEqual(before.p1)
  expect(recordsOf(before.p1.data)).toEqual([["p1_sec001", generatedRecord()], ["p1_sec002", null]])
  expect(StoryboardGenerationEvidence.parse(evidence())).toMatchObject({ pageId: "p1", renderingVersion: after.p1.version,
    page: { recipe: expect.stringMatching(/^[a-f0-9]{64}$/), output: expect.stringMatching(/^[a-f0-9]{64}$/) } })
  expect(after.p2.version).toBe(before.p2.version + 1)
  const p2 = WebRenderingOutput.parse(after.p2.data)
  expect(p2.source).toBe("ai")
  expect(p2.sections.map(section => section.sectionId)).toEqual(["p2_sec001"])
  expect(p2.sections[0].html).toContain('class="ordinary"')
  expect(p2.sections[0].html).toContain("Second replaced")
  // The explicitly replaced page's generated owner carries its own record; its earlier manual row is unchanged.
  expect(recordsOf(p2)).toEqual([["p2_sec001", generatedRecord()]])
  expect(storedVersion(before.p2.version, "p2")).toEqual(before.p2)
  // Both pages are now current: an ordinary repeat makes no provider work.
  calls = []
  await ordinary(["p1", "p2"])
  expect(calls).toEqual([])
  expect({ p1: output(), p2: read(storage => storage.getLatestNodeData("web-rendering", "p2")) }).toEqual(after)
})

// Direct service batches whose items carry their own provider endpoints: each
// page's recipe must name the identity its own runtime model used.
const proofOf = (pageId: string) => read(storage => {
  const row = storage.getLatestNodeData("web-rendering", pageId)!
  const data = storage.getLatestNodeData("storyboard-generation-evidence", JSON.stringify([pageId, row.version]))?.data
  return { version: row.version, evidence: data === undefined ? undefined : StoryboardGenerationEvidence.parse(data) }
})
/** Every item gets its own freshly allocated credentials object. */
const batchOf = (entries: Array<[pageId: string, endpoint: string]>) => reRenderPages(entries.map(([pageId, endpoint]) => ({ label: "book", pageId,
  booksDir: root, promptsDir, configPath, webAssetsDir, reviewApplicationContext: context, credentials: { custom: { baseUrl: endpoint } } })))
const servedBy = (tag: string) => served.filter(entry => entry.startsWith(`${tag}:`))
const useActivity = () => {
  fs.writeFileSync(configPath, fs.readFileSync(configPath, "utf8").replace("render_type: llm", "render_type: activity").replace("      max_retries: 0", "      max_retries: 0\n      answer_prompt: answers"))
  fs.writeFileSync(path.join(promptsDir, "answers.liquid"), '{% chat role: "user" %}answer fixture {{ activity_html }}{% endchat %}')
}

it.each(["llm", "activity"] as const)("a direct mixed-endpoint %s batch records each page's recipe for the endpoint that rendered it", async type => {
  if (type === "activity") useActivity()
  const roles = (tag: string, section: string) => [`${tag}:render:${section}`, `${tag}:review:`, ...type === "activity" ? [`${tag}:answer:`] : []]
  addSecondPage()
  const b = await listen("B"), c = await listen("C"); extra.push(b.server, c.server)
  await run()
  // Both pages are current for the stage's scalar endpoint A. Moving only p2 to
  // B must still admit and render p2 alone, from admission planning onwards.
  const staged = proofOf("p1")
  served = []
  await batchOf([["p1", baseUrl], ["p2", b.baseUrl]])
  expect(servedBy("A")).toEqual([])
  expect(servedBy("B")).toEqual(roles("B", "p2_sec001"))
  expect(proofOf("p1")).toEqual(staged)
  changeSource("p1", "Text changed"); changeSource("p2", "Second changed")
  served = []
  await batchOf([["p1", baseUrl], ["p2", b.baseUrl]])
  // Each page's render, review and (activity) answer were consumed from its own endpoint.
  expect(servedBy("A")).toEqual(roles("A", "p1_sec001"))
  expect(servedBy("B")).toEqual(roles("B", "p2_sec001"))
  const first = { p1: proofOf("p1"), p2: proofOf("p2") }
  expect(first.p1.evidence?.page && first.p2.evidence?.page).toBeTruthy()
  // An unchanged repeat is current for both pages: no provider work, no evidence change.
  served = []
  const repeat = await batchOf([["p1", baseUrl], ["p2", b.baseUrl]])
  expect(served).toEqual([])
  expect(repeat.map(result => result.version)).toEqual([first.p1.version, first.p2.version])
  expect({ p1: proofOf("p1"), p2: proofOf("p2") }).toEqual(first)
  // p2 alone through its producer is current too.
  served = []
  await batchOf([["p2", b.baseUrl]])
  expect(served).toEqual([])
  expect(proofOf("p2")).toEqual(first.p2)
  // Changing only p2's effective endpoint invalidates only p2.
  served = []
  await batchOf([["p1", baseUrl], ["p2", c.baseUrl]])
  expect(servedBy("A")).toEqual([])
  expect(servedBy("B")).toEqual([])
  expect(servedBy("C")).toEqual(roles("C", "p2_sec001"))
  expect(proofOf("p1")).toEqual(first.p1)
  const moved = proofOf("p2")
  expect(moved.evidence?.page?.output).toBe(first.p2.evidence?.page?.output)
  expect(moved.evidence?.page?.recipe).not.toBe(first.p2.evidence?.page?.recipe)
  served = []
  await batchOf([["p2", c.baseUrl]])
  expect(served).toEqual([])
  expect(proofOf("p2")).toEqual(moved)
})

it("independently allocated equivalent credentials keep one identity across batch, repeat and stage", async () => {
  addSecondPage()
  await run()
  changeSource("p1", "Text changed"); changeSource("p2", "Second changed")
  served = []
  await batchOf([["p1", baseUrl], ["p2", baseUrl]])
  expect(servedBy("A")).toEqual(["A:render:p1_sec001", "A:review:", "A:render:p2_sec001", "A:review:"])
  const first = { p1: proofOf("p1"), p2: proofOf("p2") }
  served = []
  await batchOf([["p2", baseUrl], ["p1", baseUrl]])
  expect(served).toEqual([])
  expect({ p1: proofOf("p1"), p2: proofOf("p2") }).toEqual(first)
  // The stage's scalar credentials compose the same recipes.
  await run()
  expect(served).toEqual([])
  expect({ p1: proofOf("p1"), p2: proofOf("p2") }).toEqual(first)
})

it("the HTTP batch route's one shared credentials object renders and then reuses every page", async () => {
  addSecondPage()
  await run()
  changeSource("p1", "Text changed"); changeSource("p2", "Second changed")
  const app = new Hono().onError(errorHandler).route("/", createPageRoutes(root, promptsDir, webAssetsDir, configPath, undefined, context))
  const send = () => app.request("/books/book/pages/re-render", { method: "POST",
    headers: { "Content-Type": "application/json", "X-Custom-Base-URL": baseUrl }, body: JSON.stringify({ pageIds: ["p1", "p2"] }) })
  served = []
  const response = await send()
  expect(response.status, await response.clone().text()).toBe(200)
  expect(servedBy("A")).toEqual(["A:render:p1_sec001", "A:review:", "A:render:p2_sec001", "A:review:"])
  const first = { p1: proofOf("p1"), p2: proofOf("p2") }
  served = []
  expect((await send()).status).toBe(200)
  expect(served).toEqual([])
  expect({ p1: proofOf("p1"), p2: proofOf("p2") }).toEqual(first)
})

it("a current page changed during neighboring render work is refused at final verification", async () => {
  addSecondPage()
  await run()
  const current = output()!
  changeSource("p2", "Second changed")
  calls = []
  onRequest = async kind => { if (kind === "render") changeSource("p1", "Changed during neighbor") }
  await expect(ordinary(["p1", "p2"])).rejects.toThrow("Current rendering could not be verified")
  expect(calls).toEqual(["render", "review"])
  expect(output()).toEqual(current)
  expect(versions("p1")).toBe(1)
})

// SB-AC-2 (SPEC-0002 effective no-op Save). Real stage admission, local HTTP
// provider, render/review/cache/publication and the canonical guarded editor
// route; only the screenshot device is replaced in the base fixture.
const saveRoute = () => new Hono().onError(errorHandler).route("/", createPageRoutes(root, promptsDir, webAssetsDir, configPath, undefined, context))
const editorSave = (body: Record<string, unknown>) => saveRoute().request("/books/book/pages/p1/storyboard", {
  method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
})
const protection = () => read(storage => readStoryboardProtection(storage, "book", root, configPath, storyboardInputSources(promptsDir, configPath, root, "book")))
const sourceRow = () => read(storage => storage.getLatestNodeData("page-sectioning", "p1")!)
/** Every persisted fact an effective no-op Save must leave untouched. */
const persisted = () => read(storage => ({
  rendering: storage.getAllNodeVersions("web-rendering", "p1"),
  sectioning: storage.getAllNodeVersions("page-sectioning", "p1"),
  selected: [storage.getSelectedNodeVersion("web-rendering", "p1"), storage.getSelectedNodeVersion("page-sectioning", "p1")],
  output: storage.getLatestNodeData("web-rendering", "p1"),
  source: storage.getLatestNodeData("page-sectioning", "p1"),
  steps: storage.getStepRuns(),
  downstream: storage.getAllNodeVersions("accessibility-assessment", "book"),
  evidence: storage.getLatestNodeData("storyboard-generation-evidence", JSON.stringify(["p1", storage.getLatestNodeData("web-rendering", "p1")!.version]))?.data,
}))
const editableSource = () => {
  const { source: _serverSource, ...editable } = PageSectioningOutput.parse(sourceRow().data)
  return editable
}

it("SB-AC-2 identical editor save retains generated classification and version", async () => {
  await run()
  const generated = output()!, proof = evidence()
  const response = await editorSave({ renderingBaseVersion: generated.version,
    rendering: { sections: WebRenderingOutput.parse(generated.data).sections } })
  expect(response.status).toBe(200)
  expect(output()).toEqual(generated)
  expect(evidence()).toEqual(proof)
})

it("SB-AC-2 identical rendering-only save is an effective no-op: exact rows, evidence, receipt and no provider/screenshot/cache work", async () => {
  await run()
  const generated = output()!
  expect(StoryboardGenerationEvidence.parse(evidence())).toMatchObject({ pageId: "p1", renderingVersion: generated.version })
  read(storage => { storage.putNodeData("accessibility-assessment", "book", { retained: "existing assessment" }) })
  const before = persisted(), receipt = protection(), cache = { raw: raw(), accepted: accepted() }
  expect(receipt.pages.find(page => page.pageId === "p1")?.classification).toBe("ai")
  calls = []; device.calls = 0
  // Public markers in the request cannot be promoted onto a no-op; the route
  // retains only what the server already selected.
  const response = await editorSave({ renderingBaseVersion: generated.version,
    rendering: { source: "manual", mergeState: { kind: "merge" }, sections: WebRenderingOutput.parse(generated.data).sections } })
  expect(response.status, await response.clone().text()).toBe(200)
  const result = await response.json() as { renderingVersion: number; rendering: unknown; sectioningVersion: number; sectioning: unknown }
  expect(result).toMatchObject({ renderingVersion: generated.version, rendering: generated.data,
    sectioningVersion: before.source!.version, sectioning: before.source!.data })
  expect(persisted()).toEqual(before)
  expect(WebRenderingOutput.parse(output()!.data).source).toBe(WebRenderingOutput.parse(generated.data).source)
  expect(WebRenderingOutput.parse(output()!.data).mergeState).toBeUndefined()
  expect(protection()).toEqual(receipt)
  expect({ raw: raw(), accepted: accepted() }).toEqual(cache)
  expect(calls).toEqual([])
  expect(device.calls).toBe(0)
  // Still current for the ordinary producer afterwards: no regeneration.
  const [again] = await ordinary(["p1"])
  expect(calls).toEqual([])
  expect(again).toEqual({ version: generated.version, rendering: generated.data })
})

it("SB-AC-2 identical paired source/render save is an effective no-op on both sides", async () => {
  await run()
  const generated = output()!, source = sourceRow()
  read(storage => { storage.putNodeData("accessibility-assessment", "book", { retained: "existing assessment" }) })
  const before = persisted(), receipt = protection(), cache = { raw: raw(), accepted: accepted() }
  calls = []; device.calls = 0
  const response = await editorSave({ baseVersion: source.version, renderingBaseVersion: generated.version, renderingInSync: true,
    sectioning: { ...editableSource(), source: "manual" },
    rendering: { source: "manual", sections: WebRenderingOutput.parse(generated.data).sections } })
  expect(response.status, await response.clone().text()).toBe(200)
  expect(await response.json()).toMatchObject({ sectioningVersion: source.version, sectioning: source.data,
    renderingVersion: generated.version, rendering: generated.data })
  expect(persisted()).toEqual(before)
  expect(protection()).toEqual(receipt)
  expect(protection().pages.find(page => page.pageId === "p1")?.classification).toBe("ai")
  expect({ raw: raw(), accepted: accepted() }).toEqual(cache)
  expect(calls).toEqual([])
  expect(device.calls).toBe(0)
})

it("SB-AC-2 an identical save against stale base versions is a 409 conflict with no writes", async () => {
  await run()
  const staleRendering = output()!.version, staleSource = sourceRow().version
  // A real newer generation: source changes and the ordinary producer republishes.
  changeSource("p1", "Text changed")
  await ordinary(["p1"])
  const current = output()!
  expect(current.version).toBeGreaterThan(staleRendering)
  expect(sourceRow().version).toBeGreaterThan(staleSource)
  const before = persisted(), receipt = protection()
  calls = []; device.calls = 0
  const sections = WebRenderingOutput.parse(current.data).sections
  const renderingOnly = await editorSave({ renderingBaseVersion: staleRendering, rendering: { sections } })
  expect(renderingOnly.status).toBe(409)
  const paired = await editorSave({ baseVersion: staleSource, renderingBaseVersion: current.version, renderingInSync: true,
    sectioning: editableSource(), rendering: { sections } })
  expect(paired.status).toBe(409)
  expect(persisted()).toEqual(before)
  expect(protection()).toEqual(receipt)
  expect(calls).toEqual([])
  expect(device.calls).toBe(0)
})

it.each(["style", "whitespace"] as const)("SB-AC-2 a meaningful %s edit creates one rendering version and stops being generated", async kind => {
  await run()
  const generated = output()!, proof = evidence(), source = sourceRow()
  const sections = WebRenderingOutput.parse(generated.data).sections
  expect(sections[0].html).not.toContain("color: red")
  // Text/catalog equality is insufficient: only an inline style changes.
  const edited = sections.map((section, index) => index === 0
    ? { ...section, html: kind === "style" ? section.html.replace('<p data-id="p1_t1"', '<p data-id="p1_t1" style="color: red"') : section.html.replace(">Text</p>", ">Text </p>") } : section)
  expect(edited[0].html).not.toBe(sections[0].html)
  calls = []; device.calls = 0
  const response = await editorSave({ renderingBaseVersion: generated.version, rendering: { sections: edited } })
  expect(response.status, await response.clone().text()).toBe(200)
  const saved = output()!
  expect(saved.version).toBe(generated.version + 1)
  expect(await response.json()).toMatchObject({ renderingVersion: saved.version, rendering: saved.data })
  expect(WebRenderingOutput.parse(saved.data).sections[0].html).toBe(edited[0].html)
  // The generated version stays in history with its evidence; the edit has none.
  expect(versions("p1")).toBe(generated.version + 1)
  expect(read(storage => storage.getLatestNodeData("storyboard-generation-evidence", JSON.stringify(["p1", generated.version]))?.data)).toEqual(proof)
  expect(evidence()).toBeUndefined()
  // A rendering-only edit does not version the source.
  expect(sourceRow()).toEqual(source)
  // Protection follows the runtime's existing manual semantics; never generated.
  expect(protection().pages.find(page => page.pageId === "p1")?.classification).not.toBe("ai")
  expect(calls).toEqual([])
  expect(device.calls).toBe(0)
})

// R2 / SPEC-0001 B3 + AC-26: the real package and preview routes identify
// publishable reader content. Recipe evidence, accepted cache rows and the
// exact Storyboard source receipt are bookkeeping, while source-change
// disclosure is recomputed live on a reused bundle.
/** Reader assets the package route requires (as in package.test.ts), written
 * before any rendering so both runs observe the same runtime directory. */
const packageAssets = () => {
  fs.mkdirSync(path.join(webAssetsDir, "libs/fontawesome/css"), { recursive: true })
  fs.writeFileSync(path.join(webAssetsDir, "libs/fontawesome/css/all.min.css"), ".icon { display: inline; }")
  fs.writeFileSync(path.join(webAssetsDir, "base.bundle.local.js"), "const app = 'underline'")
  fs.writeFileSync(path.join(webAssetsDir, "fonts.css"), "body { font-family: serif; }")
}
const publication = () => new Hono().onError(errorHandler)
  .route("/api", createPackageRoutes(root, webAssetsDir, configPath, undefined, promptsDir))
  .route("/api", createAdtPreviewRoutes(root, webAssetsDir, configPath, promptsDir))
const packageBook = async () => {
  const response = await publication().request("/api/books/book/package-adt", { method: "POST" })
  expect(response.status, await response.clone().text()).toBe(200)
  return await response.json() as { version: string; warnings: Array<{ kind: string; pageId: string }> }
}
const previewVersion = async () => {
  const response = await publication().request("/api/books/book/adt-preview/assets/config.json")
  expect(response.status).toBe(200)
  return (await response.json() as { bundleVersion: string }).bundleVersion
}
const packagedPage = () => fs.readFileSync(path.join(root, "book", "adt", "p1_sec001.html"), "utf8")
/** The physical published bundle: a rebuild swaps in a new staged directory. */
const artifact = () => {
  const adt = path.join(root, "book", "adt")
  return { directory: fs.realpathSync(adt), hash: fs.readFileSync(path.join(adt, ".build-hash"), "utf8"),
    version: fs.readFileSync(path.join(adt, ".build-version"), "utf8"),
    page: fs.statSync(path.join(adt, "p1_sec001.html"), { bigint: true }).mtimeNs }
}
const receiptKey = (version: number) => JSON.stringify(["web-rendering", "p1", version])
const receipts = (version = output()!.version) => read(storage => storage.getAllNodeVersions("source-generation-state", receiptKey(version)))
/** A real source edit consumed by the render recipe (leaf `text_type`) whose
 * provider request bytes (this fixture prompt emits ids and texts only) are
 * unchanged: the accepted publication reuses the exact cached response. */
const retagLeaf = (role: string) => read(storage => {
  const data = PageSectioningOutput.parse(storage.getLatestNodeData("page-sectioning", "p1")!.data)
  data.sections[0].nodes[0].role = role
  putSourceNodeData(storage, "page-sectioning", "p1", data)
})

it("R2 AC-26: a changed recipe re-rendering identical content reuses the package while its live source warning clears", async () => {
  packageAssets()
  await run()
  retagLeaf("caption")
  const generated = output()!
  const stale = await packageBook()
  expect(stale.warnings).toEqual([{ kind: "storyboard-source-changed", pageId: "p1" }])
  const before = artifact(), preview = await previewVersion(), proof = StoryboardGenerationEvidence.parse(evidence())
  const receipt = receipts(generated.version)
  calls = []
  await run()
  // Accepted publication through the changed recipe: new proof and source
  // receipt, identical publishable output and no duplicate content version.
  const accepted = StoryboardGenerationEvidence.parse(evidence())
  expect(accepted.operationId).not.toBe(proof.operationId)
  expect(accepted.page?.recipe).not.toBe(proof.page?.recipe)
  expect(accepted.page?.output).toBe(proof.page?.output)
  expect(output()).toEqual(generated)
  expect(receipts(generated.version).length).toBe(receipt.length + 1)
  const reused = await packageBook()
  expect(reused.warnings).toEqual([])
  expect(reused.version).toBe(stale.version)
  expect(artifact()).toEqual(before)
  expect(await previewVersion()).toBe(preview)
  // A cached package replays its build warnings, but this disclosure is live.
  expect(JSON.parse(fs.readFileSync(path.join(root, "book", "adt", ".build-warnings"), "utf8"))).toEqual(stale.warnings)
  calls = []
  await run()
  expect(calls).toEqual([])
  expect((await packageBook()).warnings).toEqual([])
})

it("R2 AC-26: fresh identical output records new evidence without content, receipt or package changes", async () => {
  packageAssets()
  await run()
  const generated = output()!, packaged = await packageBook()
  const before = artifact(), preview = await previewVersion(), receipt = receipts(), proof = evidence()
  calls = []
  await fresh()
  expect(calls).toEqual(["render", "review"])
  expect(output()).toEqual(generated)
  expect(StoryboardGenerationEvidence.parse(evidence()).operationId).not.toBe(StoryboardGenerationEvidence.parse(proof).operationId)
  expect(receipts()).toEqual(receipt)
  const again = await packageBook()
  expect(again).toEqual(packaged)
  expect(artifact()).toEqual(before)
  expect(await previewVersion()).toBe(preview)
})

it("R2 AC-26: a generated→manual transition keeps reader identity; a real HTML change rebuilds", async () => {
  packageAssets()
  await run()
  const generated = output()!, packaged = await packageBook()
  const before = artifact(), preview = await previewVersion()
  await fresh(undefined, "Keep these exact words")
  const manual = output()!
  expect(manual.version).toBeGreaterThan(generated.version)
  expect(WebRenderingOutput.parse(manual.data).source).toBe("manual")
  expect(withoutRecords(WebRenderingOutput.parse(manual.data).sections)).toEqual(withoutRecords(WebRenderingOutput.parse(generated.data).sections))
  // The trial target is its own generated record, the retained sibling has none; the generated version keeps both.
  expect(recordsOf(manual.data)).toEqual([["p1_sec001", generatedRecord()], ["p1_sec002", null]])
  expect(storedVersion(generated.version)).toEqual(generated)
  expect(recordsOf(generated.data)).toEqual([["p1_sec001", generatedRecord()], ["p1_sec002", generatedRecord()]])
  const same = await packageBook()
  expect(same).toEqual(packaged)
  expect(artifact()).toEqual(before)
  expect(await previewVersion()).toBe(preview)
  renderClass = "changed"
  await fresh()
  expect(WebRenderingOutput.parse(output()!.data).sections[0].html).toContain('class="changed"')
  const rebuilt = await packageBook()
  expect(rebuilt.version).not.toBe(packaged.version)
  expect(artifact().hash).not.toBe(before.hash)
  expect(packagedPage()).toContain("changed")
  const changed = await previewVersion()
  expect(changed).not.toBe(preview)
  // A malformed selected rendering (compatibility writer) is never equal reader
  // content: each selected malformed version keeps its own preview identity.
  read(storage => storage.putNodeData("web-rendering", "p1", { sections: "damaged" }))
  const damaged = await previewVersion()
  expect(damaged).not.toBe(changed)
  read(storage => storage.putNodeData("web-rendering", "p1", { sections: "damaged" }))
  expect(await previewVersion()).not.toBe(damaged)
})

// SPEC-0001 B8/AC-23/AC-28 (#1313 R4): the debug log read may state that an
// attempt's operation committed page output, sourced only from the guarded
// writer's StoryboardGenerationEvidence history. It is never a response-level
// or current-cache claim and never rewrites the stored attempt record.
type DebugCache = { policy: string; operationId: string; key: string; disposition?: string; acceptance: string }
type DebugLog = { id: number; timestamp: string; step: string; itemId: string
  data: { taskType: string; success: boolean; params?: { cache?: DebugCache } }; operationAcceptance?: unknown }
const debugApp = (reviewReuse?: Parameters<typeof createDebugRoutes>[3]) =>
  new Hono().onError(errorHandler).route("/api", createDebugRoutes(root, promptsDir, configPath, reviewReuse))
const debugLogs = async (query = "?limit=200", app = debugApp()) => {
  const response = await app.request(`/api/books/book/debug/llm-logs${query}`)
  expect(response.status).toBe(200)
  return await response.json() as { logs: DebugLog[]; total: number; currentStoryboardReviewReuse?: unknown }
}
/** Every persisted table the read could touch, byte for byte. */
const bookRows = () => {
  const db = openBookDb(path.join(root, "book", "book.db"))
  try {
    return {
      log: db.all("SELECT id, timestamp, step, item_id, data FROM llm_log ORDER BY id DESC") as Array<{ id: number; timestamp: string; step: string; item_id: string; data: string }>,
      nodes: db.all("SELECT node, item_id, version, data FROM node_data ORDER BY node, item_id, version"),
      current: db.all("SELECT * FROM node_current ORDER BY node, item_id"),
    }
  } finally { db.close() }
}
const operationOf = (log: DebugLog) => log.data.params?.cache?.operationId
/** The failed attempt may be revoked before its review logs; use the newest real row. */
const newestOperation = () => {
  const operationId = (JSON.parse(bookRows().log[0].data) as DebugLog["data"]).params?.cache?.operationId
  expect(operationId).toEqual(expect.any(String))
  return operationId!
}
const committed = (operationId: string, renderingVersions: number[]) => ({ scope: "operation", operationId, pageId: "p1", renderingVersions })

it("AC-23/AC-28: debug logs project committed operation acceptance beside unchanged stored attempts, never a response or current-cache claim", async () => {
  twoReviewIterations()
  await run()
  const ordinaryProof = StoryboardGenerationEvidence.parse(evidence()), ordinaryVersion = output()!.version
  renderClass = "fresh"; reviews = [rejectedRevision, approval]
  await fresh()
  const freshProof = StoryboardGenerationEvidence.parse(evidence()), freshVersion = output()!.version
  // A real failed fresh operation: provider calls made, publication refused.
  let reviewsSeen = 0
  onRequest = async kind => { if (kind === "review" && ++reviewsSeen === 1) lifecycle.revoke!() }
  await expect(fresh()).rejects.toThrow()
  onRequest = async () => {}
  const failedOperation = newestOperation()
  // A later accepted output change must not erase the earlier operation's history.
  renderClass = "later"
  await fresh()
  const laterProof = StoryboardGenerationEvidence.parse(evidence()), laterVersion = output()!.version
  expect(new Set([ordinaryProof.operationId, freshProof.operationId, failedOperation, laterProof.operationId]).size).toBe(4)
  expect(laterVersion).toBeGreaterThan(freshVersion)

  const before = bookRows()
  const body = await debugLogs()
  expect(body.total).toBe(before.log.length)
  // The stored record, its order, keys, retry history, usage and dispositions are returned unchanged.
  expect(body.logs.map(({ operationAcceptance: _projection, ...row }) => row)).toEqual(before.log.map(row =>
    ({ id: row.id, timestamp: row.timestamp, step: row.step, itemId: row.item_id, data: JSON.parse(row.data) })))
  const byOperation = (operationId: string | undefined) => body.logs.filter(log => operationOf(log) === operationId)
  for (const [proof, version] of [[ordinaryProof, ordinaryVersion], [freshProof, freshVersion], [laterProof, laterVersion]] as const) {
    const rows = byOperation(proof.operationId)
    expect(rows.length).toBeGreaterThan(0)
    for (const row of rows) expect(row.operationAcceptance).toEqual(committed(proof.operationId!, [version]))
  }
  const failedRows = byOperation(failedOperation)
  expect(failedRows.length).toBeGreaterThan(0)
  for (const row of failedRows) expect(row).not.toHaveProperty("operationAcceptance")
  for (const row of body.logs.filter(log => operationOf(log) === undefined)) expect(row).not.toHaveProperty("operationAcceptance")

  // The structurally rejected revision belongs to an accepted operation but was
  // itself discarded: its record still says pending and the overlay supersedes it.
  const [rejected, approved] = byOperation(freshProof.operationId).filter(log => log.data.taskType === "visual-review").reverse()
  const overlay = accepted()
  expect(overlay[rejected.data.params!.cache!.key]).toEqual({ version: 1, operationId: freshProof.operationId, state: "superseded" })
  expect(rejected.data.params!.cache).toMatchObject({ policy: "fresh", disposition: "staged-write", acceptance: "pending-publication" })
  expect(approved.data.params!.cache!.acceptance).toBe("pending-publication")
  expect(rejected.operationAcceptance).toEqual(approved.operationAcceptance)
  // Ordinary raw-cache history stays distinguishable.
  expect(byOperation(ordinaryProof.operationId).filter(log => log.data.taskType === "visual-review")
    .map(log => [log.data.params!.cache!.disposition, log.data.params!.cache!.acceptance])).toContainEqual(["raw-write", "file-cache"])

  // Read-only and idempotent.
  expect(await debugLogs()).toEqual(body)
  expect(bookRows()).toEqual(before)

  // Filters, totals and pagination are computed exactly as before; the
  // current-process envelope is untouched.
  const reviewReuse = { scope: "current-process" as const, capability: { reusable: false as const, reason: "custom-application-code-without-identity" as const } }
  const reviewRowsDesc = before.log.filter(row => row.step === "visual-review" && row.item_id === "p1")
  const page = await debugLogs("?step=visual-review&itemId=p1&limit=2&offset=1", debugApp(reviewReuse))
  expect(page.total).toBe(reviewRowsDesc.length)
  expect(page.logs.map(log => log.id)).toEqual(reviewRowsDesc.slice(1, 3).map(row => row.id))
  expect(page.logs).toEqual(body.logs.filter(log => page.logs.some(row => row.id === log.id)))
  expect(page.currentStoryboardReviewReuse).toEqual(reviewReuse)
  expect(bookRows()).toEqual(before)

  // Historical: invalidating the selected receipt later does not rewrite the
  // fact that this operation's output was committed.
  read(storage => storage.putNodeData("storyboard-generation-evidence", JSON.stringify(["p1", freshVersion]), null))
  for (const row of (await debugLogs()).logs.filter(log => operationOf(log) === freshProof.operationId)) {
    expect(row.operationAcceptance).toEqual(committed(freshProof.operationId!, [freshVersion]))
  }
})

it("AC-23: missing, malformed, mis-keyed or other-page evidence for a failed operation projects no acceptance", async () => {
  await run()
  onRequest = async kind => { if (kind === "review") lifecycle.revoke!() }
  await expect(fresh()).rejects.toThrow()
  const failedOperation = newestOperation()
  const version = output()!.version
  const projectedFor = async (operationId: string) => (await debugLogs()).logs.filter(log => operationOf(log) === operationId)
  expect((await projectedFor(failedOperation)).every(log => !("operationAcceptance" in log))).toBe(true)
  // Metadata that merely names the failed operation is not committed evidence.
  const valid = { version: 1, pageId: "p1", renderingVersion: version, operationId: failedOperation, freshSections: [] }
  read(storage => {
    storage.putNodeData("storyboard-generation-evidence", JSON.stringify(["p1", version + 50]), { version: 1, pageId: "p1", operationId: failedOperation })
    // Correctly keyed but schema-invalid: only canonical validation rejects these.
    const { freshSections: _omitted, ...withoutSections } = { ...valid, renderingVersion: version + 80 }
    storage.putNodeData("storyboard-generation-evidence", JSON.stringify(["p1", version + 80]), withoutSections)
    storage.putNodeData("storyboard-generation-evidence", JSON.stringify(["p1", version + 90]), { ...valid, version: 2, renderingVersion: version + 90 })
    storage.putNodeData("storyboard-generation-evidence", JSON.stringify(["p1", version + 60]), { ...valid, operationId: "not-a-uuid" })
    storage.putNodeData("storyboard-generation-evidence", JSON.stringify(["p1", version + 70]), valid)
    storage.putNodeData("storyboard-generation-evidence", "p1", valid)
    storage.putNodeData("storyboard-generation-evidence", JSON.stringify(["p9", version]), { ...valid, pageId: "p9" })
  })
  const rows = await projectedFor(failedOperation)
  expect(rows.length).toBeGreaterThan(0)
  for (const row of rows) expect(row).not.toHaveProperty("operationAcceptance")

})
