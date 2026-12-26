// SPEC-0002 intentional ADT-bundle import boundary (spec lines 675-691, 856).
// A bundle is imported through the real `/books/import-adt` route and the
// real ADT seeder; Storyboard runs go through the mounted stage route with the
// real admission, protection snapshot and consent checks. The only substitute
// is the structured-text provider adapter, registered through the real
// provider registry exactly as storyboard-stage-consent.test.ts does.
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { createHash } from "node:crypto"
import { z } from "zod"
import { Hono } from "hono"
import { strToU8, zipSync } from "fflate"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { createBookStorage, openBookDb, writeSectioningLifecycle } from "@adt/storage"
import { classifyStoryboardRendering } from "@adt/pipeline"
import { StoryboardProtectionSnapshot, type StoryboardConsent } from "@adt/types"
import { canonicalJson } from "@adt/types/fingerprint"
import type { StructuredTextRequest } from "@adt/llm"
import { createBookRoutes } from "./books.js"
import { createStageRoutes } from "./stages.js"
import { createStageRunner } from "../services/stage-runner.js"
import { createStageService } from "../services/stage-service.js"
import { createBookEventBus } from "../services/book-event-bus.js"
import { createPageErrorDecisions } from "../services/page-error-decisions.js"
import { errorHandler } from "../middleware/error-handler.js"

const provider = vi.hoisted(() => ({ calls: [] as string[], withImage: [] as boolean[] }))
vi.mock("@adt/llm", async original => {
  const real = await original<typeof import("@adt/llm")>()
  return { ...real, createLLMModel: (options: Parameters<typeof real.createLLMModel>[0]) => real.createLLMModel({ ...options,
    registry: real.createProviderRegistry().register({
      manifest: { id: "ollama", displayName: "fixture", modalities: ["structured-text"], credentialFields: [], defaultModels: { "structured-text": "fixture" }, capabilities: { "structured-text": { strategies: ["native-schema"], recursiveSchemas: true, imageInput: true, temperature: false } } },
      credentialSchema: z.object({}), cacheFingerprint: () => ({ adapterVersion: "1", configurableOrigin: true }),
      createStructuredTextBackend: () => ({ generateStructured: async <T>(request: StructuredTextRequest) => {
        const sent = JSON.stringify([request.system, request.messages])
        const id = /PAGE=(pg\d+|p\d+)_sec001/.exec(sent)?.[1]
        if (!id) throw new Error(`Unexpected request ${sent}`)
        provider.calls.push(id)
        provider.withImage.push(sent.includes('"type":"image"'))
        // The real render validator requires the page's source text and section type verbatim.
        const text = ({ p1: "Words", pg001: "Imported first", pg002: "Imported second" } as Record<string, string>)[id]
        const type = id.startsWith("pg") ? "content" : "text_only"
        return { object: { reasoning: "fixture", content: `<div id="content"><section data-section-type="${type}" data-section-id="${id}_sec001" class="fixture-regenerated"><p data-id="${id}_t001">${text}</p></section></div>` } as T, usage: { inputTokens: 1, outputTokens: 1 } }
      } }),
    }).freeze(),
  }) }
})

const json = (value: unknown) => strToU8(JSON.stringify(value))
const sha256 = (value: unknown) => createHash("sha256").update(canonicalJson(value)).digest("hex")
const imported = "imported-book"
const pageHtml = (n: string, text: string) => `<!doctype html><html><body><main id="content">
    <section data-section-id="pg${n}_sec001" data-section-type="content">
      <p data-id="pg${n}_t001">${text}</p>
    </section>
  </main></body></html>`

/** A two-page current Studio export; incoming HTML claims nothing about origin. */
function twoPageBundle(): Buffer {
  const sourceTexts = { pg001_t001: "Imported first", pg002_t001: "Imported second" }
  const one = pageHtml("001", "Imported first"), two = pageHtml("002", "Imported second")
  return Buffer.from(zipSync({
    "manifest.json": json({
      formatVersion: 1,
      editingContract: {
        version: 2,
        pageOrder: [{ sectionId: "pg001_sec001", href: "index.html" }, { sectionId: "pg002_sec001", href: "pg002_sec001.html" }],
        pageDataIds: { "index.html": ["pg001_t001"], "pg002_sec001.html": ["pg002_t001"] },
        activities: [],
        nonActivities: [],
      },
      book: { label: imported, title: "Imported Book" },
      languages: { source: "en", output: ["en"] },
      baselines: { glossary: null, tocGeneration: null, textCatalogTranslations: {} },
      textCatalog: { version: 1, idFingerprint: sha256(Object.keys(sourceTexts)) },
      translatableText: { idFingerprint: sha256(Object.keys(sourceTexts)) },
      frozen: {
        sourceTextsFingerprint: sha256(sourceTexts),
        pageHtmlFingerprints: {
          "index.html": createHash("sha256").update(one).digest("hex"),
          "pg002_sec001.html": createHash("sha256").update(two).digest("hex"),
        },
      },
    }),
    "assets/config.json": json({ title: "Imported Book", languages: { available: ["en"], default: "en" }, features: {} }),
    "content/pages.json": json([
      { section_id: "pg001_sec001", href: "index.html", page_number: 1 },
      { section_id: "pg002_sec001", href: "pg002_sec001.html", page_number: 2 },
    ]),
    "content/toc.json": json([]),
    "content/i18n/en/texts.json": json(sourceTexts),
    "index.html": strToU8(one),
    "pg002_sec001.html": strToU8(two),
  }))
}

let root: string, prompts: string, config: string, app: Hono
let service: ReturnType<typeof createStageService>
const store = (label: string) => createBookStorage(label, root)
const read = <T>(label: string, f: (s: ReturnType<typeof store>) => T) => { const s = store(label); try { return f(s) } finally { s.close() } }
const history = (label: string, step: string, id: string) => read(label, s => s.getAllNodeVersions(step as Parameters<typeof s.getAllNodeVersions>[0], id))
const rendering = (label: string, id: string) => read(label, s => s.getLatestNodeData("web-rendering", id)?.data as Record<string, unknown> | undefined)
const post = (label: string, route: string, body: unknown) => app.request(`/books/${label}/${route}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
async function observed(label: string) {
  const r = await app.request(`/books/${label}/step-status?storyboardProtection=true`)
  expect(r.status, await r.clone().text()).toBe(200)
  return StoryboardProtectionSnapshot.parse((await r.json() as { storyboardProtection: unknown }).storyboardProtection)
}
function consent(snapshot: ReturnType<typeof StoryboardProtectionSnapshot.parse>, ids: string[]): StoryboardConsent {
  return { action: "stage", inputReceipt: snapshot.inputReceipt, configurationReceipt: snapshot.configurationReceipt, pages: snapshot.pages.filter(p => ids.includes(p.pageId)), sectionIds: [], contextClosures: snapshot.contextClosures }
}
async function prepared(label: string, original: StoryboardConsent) {
  const response = await post(label, "storyboard-protection", { intent: { kind: "stage", priorConsent: original } })
  expect(response.status, await response.clone().text()).toBe(200)
  const snapshot = StoryboardProtectionSnapshot.parse(await response.json())
  return { ...original, contextClosures: snapshot.contextClosures }
}
async function settle(label: string) {
  await vi.waitFor(() => expect(["running", "cancelling"]).not.toContain(service.getStatus(label).active?.status), { timeout: 10000 })
  return service.getStatus(label).active
}
async function importBundle() {
  const form = new FormData()
  form.append("zip", new Blob([twoPageBundle()], { type: "application/zip" }), "imported.zip")
  form.append("mode", "new-project")
  const response = await app.request("/books/import-adt", { method: "POST", body: form })
  expect(response.status, await response.clone().text()).toBe(201)
  expect(await response.json()).toMatchObject({ label: imported, sourceKind: "imported-adt", workingSource: "imported-adt" })
}
const allHistory = (label: string) => ["pg001", "pg002"].map(id => ({
  rendering: history(label, "web-rendering", id),
  sectioning: history(label, "page-sectioning", id),
}))

beforeEach(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "imported-storyboard-")); prompts = path.join(root, "prompts"); fs.mkdirSync(prompts)
  config = path.join(root, "config.yaml")
  fs.writeFileSync(config, "default_model: ollama:fixture\nstructure_types: {}\nrole_types: {}\nconcurrency: 1\nrender_strategies:\n  default:\n    render_type: llm\n    config:\n      prompt: web_generation_html\n      max_retries: 0\n")
  // Like the shipped prompts, the fixture consumes the page image when present.
  fs.writeFileSync(path.join(prompts, "web_generation_html.liquid"),
    '{% chat role: "system" %}Render PAGE={{ section_id }}{% endchat %}{% chat role: "user" %}{% image page_image_base64 %}Render the page.{% endchat %}')
  const bus = createBookEventBus(), decisions = createPageErrorDecisions(bus)
  service = createStageService(createStageRunner(), bus, decisions)
  app = new Hono().onError(errorHandler)
    .route("/", createBookRoutes(root, undefined, config, undefined, undefined, prompts))
    .route("/", createStageRoutes(service, bus, decisions, root, prompts, "", config))
  provider.calls = []; provider.withImage = []
  await importBundle()
})
afterEach(async () => {
  for (const label of [imported, "pdf-book"]) { service.cancelStageRun(label); await settle(label) }
  vi.restoreAllMocks(); fs.rmSync(root, { recursive: true, force: true })
})

describe("intentional ADT-bundle import Storyboard boundary", () => {
  it("seeds imported renderings with canonical imported protection, unknown origin and intact structure", async () => {
    for (const [id, text] of [["pg001", "Imported first"], ["pg002", "Imported second"]] as const) {
      const data = rendering(imported, id)!
      expect(data.imported).toBe(true)
      expect(data.source).toBeUndefined()
      expect(data.mergeState).toBeUndefined()
      expect(data.renderTreeVersion).toBeUndefined()
      expect(classifyStoryboardRendering(data, `${id}-item`)).toBe("unknown")
      const sections = data.sections as Array<{ html: string; sectionType: string }>
      expect(sections).toHaveLength(1)
      expect(sections[0].html).toContain(text)
      // One seeded version: no generated revert baseline is fabricated.
      expect(history(imported, "web-rendering", id)).toHaveLength(1)
      expect(history(imported, "page-sectioning", id)).toHaveLength(1)
      const sectioning = read(imported, s => s.getLatestNodeData("page-sectioning", id)?.data) as { sections: Array<{ sectionId: string }> }
      expect(sectioning.sections.map(s => s.sectionId)).toEqual([`${id}_sec001`])
    }
    const snapshot = await observed(imported)
    for (const id of ["pg001", "pg002"]) expect(snapshot.pages.find(p => p.pageId === id)).toMatchObject({ classification: "unknown", exists: true })
    expect(snapshot.workCount).toBe(0)
  })

  it("an ordinary whole-stage Storyboard run keeps imported pages with zero provider or render writes", async () => {
    const before = allHistory(imported)
    const response = await post(imported, "stages/run", { fromStage: "storyboard", toStage: "storyboard" })
    expect(response.status, await response.clone().text()).toBe(200)
    expect(await settle(imported)).toBeNull()
    expect(provider.calls).toEqual([])
    expect(allHistory(imported)).toEqual(before)
  })

  it("selected original consent replaces only the chosen imported page and preserves its imported neighbour", async () => {
    const before = allHistory(imported)
    const confirmed = await prepared(imported, consent(await observed(imported), ["pg001"]))
    expect(confirmed.pages.map(p => p.pageId)).toEqual(["pg001"])
    expect(provider.calls).toEqual([])
    const response = await post(imported, "stages/run", { fromStage: "storyboard", toStage: "storyboard", storyboardConsent: confirmed })
    expect(response.status, await response.clone().text()).toBe(200)
    expect(await settle(imported)).toBeNull()
    expect(provider.calls).toEqual(["pg001"])
    // No page image exists for an import; none is synthesized for the provider.
    expect(provider.withImage).toEqual([false])
    const after = allHistory(imported)
    expect(after[0].rendering).toHaveLength(before[0].rendering.length + 1)
    expect(JSON.stringify(after[0].rendering.at(-1)?.data)).toContain("fixture-regenerated")
    expect(after[0].rendering.slice(0, -1)).toEqual(before[0].rendering)
    expect(after[1]).toEqual(before[1])
    expect(rendering(imported, "pg002")?.imported).toBe(true)
  })

  it("a protected replacement request without consent refuses with no writes or provider call", async () => {
    const before = allHistory(imported)
    const response = await post(imported, "stages/run", { fromStage: "storyboard", toStage: "storyboard", restorePageIds: ["pg001"] })
    expect(response.status).toBe(409)
    expect(await response.text()).not.toContain("Extract, Sectioning, and Storyboard regeneration")
    await settle(imported)
    expect(provider.calls).toEqual([])
    expect(allHistory(imported)).toEqual(before)
  })

  it.each(["extract", "sectioning"] as const)("%s stays locked for an imported project and the refusal no longer lists Storyboard", async stage => {
    const before = allHistory(imported)
    const response = await post(imported, "stages/run", { fromStage: stage, toStage: stage })
    expect(response.status).toBe(409)
    const message = await response.text()
    expect(message).toContain("not available while imported HTML is the source")
    expect(message).not.toContain("Storyboard regeneration")
    expect(provider.calls).toEqual([])
    expect(allHistory(imported)).toEqual(before)
  })

  it("a normal non-imported book with the same unknown rendering keeps the same ordinary Storyboard semantics", async () => {
    seedPdfBook()
    const before = history("pdf-book", "web-rendering", "p1")
    const ordinary = await post("pdf-book", "stages/run", { fromStage: "storyboard", toStage: "storyboard" })
    expect(ordinary.status, await ordinary.clone().text()).toBe(200)
    expect(await settle("pdf-book")).toBeNull()
    expect(provider.calls).toEqual([])
    expect(history("pdf-book", "web-rendering", "p1")).toEqual(before)
    const confirmed = await prepared("pdf-book", consent(await observed("pdf-book"), ["p1"]))
    const selected = await post("pdf-book", "stages/run", { fromStage: "storyboard", toStage: "storyboard", storyboardConsent: confirmed })
    expect(selected.status, await selected.clone().text()).toBe(200)
    expect(await settle("pdf-book")).toBeNull()
    expect(provider.calls).toEqual(["p1"])
    // Detector control: a real page image reaches the provider as an image part.
    expect(provider.withImage).toEqual([true])
    expect(history("pdf-book", "web-rendering", "p1")).toHaveLength(before.length + 1)
  })

  it("a normal non-imported book whose page image is missing still fails before the provider with no writes", async () => {
    seedPdfBook()
    // A PDF project that lost its page-image row: absence is tolerated only
    // for an intentional ADT import, never for an ordinary PDF book.
    const db = openBookDb(path.join(root, "pdf-book", "pdf-book.db"))
    try { db.run("DELETE FROM images WHERE image_id = ?", ["p1_page"]) } finally { db.close() }
    const before = history("pdf-book", "web-rendering", "p1")
    const confirmed = await prepared("pdf-book", consent(await observed("pdf-book"), ["p1"]))
    const selected = await post("pdf-book", "stages/run", { fromStage: "storyboard", toStage: "storyboard", storyboardConsent: confirmed })
    expect(selected.status, await selected.clone().text()).toBe(200)
    const finished = await settle("pdf-book")
    expect(finished?.status).toBe("failed")
    expect(finished?.error).toContain("PIPELINE_PAGES_FAILED: p1")
    expect(provider.calls).toEqual([])
    expect(history("pdf-book", "web-rendering", "p1")).toEqual(before)
  })
})

function seedPdfBook() {
  const s = store("pdf-book")
  try {
    s.putExtractedPage({ pageId: "p1", pageNumber: 1, text: "Words", positionedText: { drawItems: [], pageWidth: 10, pageHeight: 20, renderWidth: 10, renderHeight: 20 }, images: [], pageImage: { pageId: "p1", imageId: "p1_page", buffer: Buffer.from("pixels"), hash: "fixture", width: 10, height: 20, format: "png" } })
    s.putNodeData("page-sectioning", "p1", { reasoning: "source", sections: [{ sectionId: "p1_sec001", sectionType: "text_only", pageNumber: 1, isPruned: false, backgroundColor: "white", textColor: "black", nodes: [{ nodeId: "p1_t001", role: "text", text: "Words", isPruned: false }] }] })
    s.putNodeData("image-filtering", "p1", { images: [] })
    s.putNodeData("web-rendering", "p1", { sections: [{ sectionId: "p1_sec001", sectionIndex: 0, sectionType: "text_only", reasoning: "retained", html: '<section data-section-id="p1_sec001">Retained</section>' }] })
  } finally { s.close() }
  writeSectioningLifecycle(path.join(root, "pdf-book"), "page", true)
}
