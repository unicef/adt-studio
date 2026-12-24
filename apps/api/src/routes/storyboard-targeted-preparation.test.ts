import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { Hono } from "hono"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { createBookStorage, writeSectioningLifecycle } from "@adt/storage"
import { PageSectioningOutput, StoryboardProtectionSnapshot, type StoryboardConsent } from "@adt/types"
import { createBookRoutes } from "./books.js"
import { createStageRoutes } from "./stages.js"
import { createStageRunner } from "../services/stage-runner.js"
import { createStageService } from "../services/stage-service.js"
import { createBookEventBus } from "../services/book-event-bus.js"
import { createPageErrorDecisions } from "../services/page-error-decisions.js"
import { errorHandler } from "../middleware/error-handler.js"

let root: string, configPath: string, prompts: string, app: Hono
let storage: ReturnType<typeof createBookStorage>
const label = "book", owner = "p1_sec001"
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "targeted-preparation-"))
  configPath = path.join(root, "config.yaml")
  fs.writeFileSync(configPath, "structure_types: {}\nrole_types: {}\n")
  storage = createBookStorage(label, root)
  for (const n of [1, 2]) {
    const pageId = `p${n}`
    storage.putExtractedPage({ pageId, pageNumber: n, text: "Words", positionedText: { drawItems: [], pageWidth: 10, pageHeight: 20, renderWidth: 10, renderHeight: 20 }, images: [], pageImage: { pageId, imageId: `${pageId}_page`,
      buffer: Buffer.from("pixels"), hash: "fixture", width: 10, height: 20, format: "png" } })
    storage.putNodeData("page-sectioning", pageId, PageSectioningOutput.parse({ reasoning: "fixture", sections: [{
      sectionId: `${pageId}_sec001`, pageNumber: n, sectionType: "text", isPruned: false, backgroundColor: "white", textColor: "black",
      nodes: [{ nodeId: `${pageId}_text`, role: "text", text: "Words", isPruned: false }],
    }] }))
    storage.putNodeData("web-rendering", pageId, { source: "manual", sections: [{ sectionId: `${pageId}_sec001`, sectionIndex: 0,
      sectionType: "text", reasoning: "retained", html: `<section data-section-id="${pageId}_sec001">Retained</section>` }] })
  }
  writeSectioningLifecycle(path.join(root, label), "page", true)
  prompts = path.join(root, "prompts")
  fs.mkdirSync(prompts)
  fs.writeFileSync(path.join(prompts, "web_generation_html.liquid"), '{% assign target = "held_detail" %}{% include target %} {{ section_id }}')
  fs.writeFileSync(path.join(prompts, "held_detail.liquid"), "Held initial body")
  const bus = createBookEventBus(), decisions = createPageErrorDecisions(bus)
  const service = createStageService(createStageRunner(), bus, decisions)
  app = new Hono().onError(errorHandler)
    .route("/", createBookRoutes(root, undefined, configPath, undefined, undefined, prompts))
    .route("/", createStageRoutes(service, bus, decisions, root, prompts, "", configPath))
})
afterEach(() => { vi.restoreAllMocks(); storage.close(); fs.rmSync(root, { recursive: true, force: true }) })
const status = () => app.request(`/books/${label}/step-status?storyboardProtection=true`)
async function observed() {
  const response = await status()
  expect(response.status).toBe(200)
  const body = await response.json() as { storyboardProtection: unknown }
  return StoryboardProtectionSnapshot.parse(body.storyboardProtection)
}
function consent(snapshot: ReturnType<typeof StoryboardProtectionSnapshot.parse>): StoryboardConsent {
  return { action: "section", inputReceipt: snapshot.inputReceipt, pages: snapshot.pages.filter(page => page.pageId === "p1"), sectionIds: [owner] }
}
const prepare = (intent: unknown, signal?: AbortSignal) => app.request(`/books/${label}/storyboard-protection`, {
  method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ intent }), signal,
})

it.each(["section-rerender", "activity-regenerate"] as const)("observes only on explicit status request and prepares the exact real %s closure without a provider", async kind => {
  const read = vi.spyOn(fs, "readFileSync"), fetch = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("No provider in preparation"))
  const plain = await app.request(`/books/${label}/step-status`)
  expect(plain.status).toBe(200)
  expect((await plain.json() as { storyboardProtection: unknown }).storyboardProtection).toBeNull()
  expect(read.mock.calls.filter(([file]) => String(file).startsWith(prompts))).toHaveLength(0)
  const snapshot = await observed()
  expect(snapshot.pages.map(page => page.pageId)).toEqual(["p1", "p2"])
  expect(read.mock.calls.some(([file]) => String(file).startsWith(prompts))).toBe(true)
  // The requested owner is valid even when an unrelated neighbor is unreadable.
  storage.putNodeData("page-sectioning", "p2", null)
  const scoped = await observed(), before = storage.getAllNodeVersions("web-rendering", "p1")
  const response = await prepare({ kind: "targeted", request: { pageId: "p1", origin: { kind, scope: "section" }, sectionIds: [owner] }, priorConsent: consent(scoped) })
  expect(response.status, await response.clone().text()).toBe(200)
  const prepared = StoryboardProtectionSnapshot.parse(await response.json())
  expect(prepared.inputReceipt).toBe(scoped.inputReceipt)
  expect(prepared.pages).toEqual(scoped.pages)
  expect(prepared.contextClosures?.map(closure => closure.pageId)).toEqual(["p1"])
  expect(storage.getAllNodeVersions("web-rendering", "p1")).toEqual(before)
  expect(fetch).not.toHaveBeenCalled()
})


it("prepares the real stage intent with original replacement evidence and no provider or output writes", async () => {
  const fetch = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("No provider in preparation"))
  const snapshot = await observed(), before = ["p1", "p2"].map(id => storage.getAllNodeVersions("web-rendering", id))
  const response = await prepare({ kind: "stage", priorConsent: { action: "stage", inputReceipt: snapshot.inputReceipt, pages: snapshot.pages, sectionIds: [] } })
  expect(response.status, await response.clone().text()).toBe(200)
  const prepared = StoryboardProtectionSnapshot.parse(await response.json())
  expect(prepared.inputReceipt).toBe(snapshot.inputReceipt)
  expect(prepared.pages).toEqual(snapshot.pages)
  expect(prepared.contextClosures?.map(closure => closure.pageId)).toEqual(["p1", "p2"])
  expect(["p1", "p2"].map(id => storage.getAllNodeVersions("web-rendering", id))).toEqual(before)
  expect(fetch).not.toHaveBeenCalled()
})

it.each(["malformed", "foreign-origin", "wrong-scope", "stale-evidence"])("refuses %s preparation without a provider or output changes", async kind => {
  const fetch = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("No provider in preparation"))
  const snapshot = await observed(), before = storage.getAllNodeVersions("web-rendering", "p1")
  const request = { pageId: "p1", origin: { kind: kind === "foreign-origin" ? "assistant" : "section-rerender", scope: kind === "wrong-scope" ? "page" : "section" }, sectionIds: [owner] }
  if (kind === "stale-evidence") storage.putNodeData("page-sectioning", "p1", { ...PageSectioningOutput.parse(storage.getLatestNodeData("page-sectioning", "p1")!.data), reasoning: "changed after observation" })
  const response = await prepare(kind === "malformed" ? { kind: "targeted" } : { kind: "targeted", request, priorConsent: consent(snapshot) })
  expect(response.status).toBe(kind === "malformed" || kind === "foreign-origin" ? 400 : 409)
  expect(await response.json()).not.toHaveProperty("contextClosures")
  expect(storage.getAllNodeVersions("web-rendering", "p1")).toEqual(before)
  expect(fetch).not.toHaveBeenCalled()
})

it("propagates request cancellation during real source capture without returning preparation evidence", async () => {
  const snapshot = await observed(), before = storage.getAllNodeVersions("web-rendering", "p1")
  const controller = new AbortController(), reason = new Error("Preparation cancelled")
  const originalRead = fs.readFileSync
  let cancelled = false
  vi.spyOn(fs, "readFileSync").mockImplementation((...args) => {
    const result = originalRead(...args)
    if (!cancelled && String(args[0]) === path.join(prompts, "held_detail.liquid")) {
      cancelled = true
      queueMicrotask(() => controller.abort(reason))
    }
    return result
  })
  const response = await prepare({ kind: "targeted", request: { pageId: "p1", origin: { kind: "section-rerender", scope: "section" }, sectionIds: [owner] }, priorConsent: consent(snapshot) }, controller.signal)
  expect(cancelled).toBe(true)
  expect(response.status).not.toBe(200)
  expect(await response.json()).not.toHaveProperty("contextClosures")
  expect(storage.getAllNodeVersions("web-rendering", "p1")).toEqual(before)
})

it("refuses a requested missing dynamic dependency without returning partial closure authority", async () => {
  const fetch = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("Preparation must not call a provider"))
  fs.writeFileSync(path.join(prompts, "web_generation_html.liquid"), '{% assign target = "missing_detail" %}{% include target %}')
  const current = await observed(), before = storage.getAllNodeVersions("web-rendering", "p1")
  const response = await prepare({ kind: "targeted", request: { pageId: "p1", origin: { kind: "section-rerender", scope: "section" }, sectionIds: [owner] }, priorConsent: consent(current) })
  expect(response.status).toBe(409)
  const body = await response.json() as { code: string; contextClosures?: unknown }
  expect(body.code).toBe("STORYBOARD_PAGE_INPUT_MISSING")
  expect(body.contextClosures).toBeUndefined()
  expect(fetch).not.toHaveBeenCalled()
  expect(storage.getAllNodeVersions("web-rendering", "p1")).toEqual(before)
})
