import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, expect, it } from "vitest"
import { Hono } from "hono"
import { createBookStorage, writeSectioningLifecycle } from "@adt/storage"
import type { StoryboardProtectionSnapshot } from "@adt/types"
import { loadBookConfig, readStoryboardProtection } from "@adt/pipeline"
import { createBookRoutes } from "./books.js"
import { errorHandler } from "../middleware/error-handler.js"
let root: string, config: string, prompts: string, app: Hono
const target = { default_render_strategy: "fixed", render_strategies: { fixed: { render_type: "fixed_layout" } } }
const request = (route: string, body: unknown, method = "POST") => app.request(`/books/book/${route}`, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "storyboard-settings-")); config = path.join(root, "global.yaml"); prompts = path.join(root, "prompts")
  fs.mkdirSync(prompts); fs.writeFileSync(config, "structure_types: {}\nrole_types: {}\npage_sectioning:\n  mode: page\n")
  const s = createBookStorage("book", root)
  s.putExtractedPage({ pageId: "p1", pageNumber: 7, text: "source", images: [], pageImage: { imageId: "p1_page", buffer: Buffer.from("fixture"), hash: "fixture", width: 1, height: 1, format: "png" } })
  s.putNodeData("page-sectioning", "p1", { reasoning: "", sections: [{ sectionId: "p1_sec001", sectionType: "text", pageNumber: 7, isPruned: false, nodes: [], backgroundColor: "white", textColor: "black" }] })
  s.putNodeData("web-rendering", "p1", { source: "manual", sections: [{ sectionId: "p1_sec001", sectionIndex: 0, sectionType: "text", html: "<p>Saved edits</p>", reasoning: "" }] })
  s.close(); writeSectioningLifecycle(path.join(root, "book"), "page", true)
  app = new Hono().onError(errorHandler).route("/", createBookRoutes(root, undefined, config, undefined, undefined, prompts))
})
afterEach(() => fs.rmSync(root, { recursive: true, force: true }))
async function preview() {
  const response = await request("storyboard-protection", { config: target })
  expect(response.status).toBe(200)
  const snapshot = await response.json() as StoryboardProtectionSnapshot
  expect(snapshot.layoutSwitch).toBe(true)
  return { snapshot, consent: { action: "layout-switch", inputReceipt: snapshot.inputReceipt, configurationReceipt: snapshot.configurationReceipt, pages: snapshot.pages, sectionIds: [] } }
}
it("SB-AC-10.5: prospective read is inert; confirmed Save issues an execution receipt without replacing output", async () => {
  const before = createBookStorage("book", root); const history = before.getAllNodeVersions("web-rendering", "p1"); before.close()
  const { snapshot, consent } = await preview()
  expect(fs.existsSync(path.join(root, "book", "config.yaml"))).toBe(false)
  // Prompt edits are part of this acknowledged Save, after explicit confirmation.
  fs.writeFileSync(path.join(prompts, "render.liquid"), "edited prompt")
  const saved = await request("config", { config: target, includeEffectiveConfig: true, storyboardConsent: consent }, "PUT")
  expect(saved.status).toBe(200)
  const receipt = await saved.json()
  expect(receipt.storyboardProtection.configurationReceipt).toBe(snapshot.configurationReceipt)
  expect(receipt.storyboardProtection.inputReceipt).not.toBe(snapshot.inputReceipt)
  expect(receipt.storyboardProtection.pages[0].contentReceipt).toBe(snapshot.pages[0].contentReceipt)
  const after = createBookStorage("book", root); expect(after.getAllNodeVersions("web-rendering", "p1")).toEqual(history); after.close()
})
it("SB-AC-5; SB-AC-10.5: refuses changed page or prospective settings before saving configuration", async () => {
  const { consent } = await preview()
  const different = await request("config", { config: { ...target, start_page: 8 }, includeEffectiveConfig: true, storyboardConsent: consent }, "PUT")
  expect(different.status).toBe(409)
  const s = createBookStorage("book", root); s.putNodeData("editable-activity", "p1", { activities: {} }); s.close()
  const stale = await request("config", { config: target, includeEffectiveConfig: true, storyboardConsent: consent }, "PUT")
  expect(stale.status).toBe(409)
  expect(fs.existsSync(path.join(root, "book", "config.yaml"))).toBe(false)
})

it.each([false, true])("SB-AC-10.5: prospective task pins and acknowledged Save match runtime in both provider directions (OpenAI global=%s)", async openAIGlobal => {
  const openAI = "openai:gpt-6.1-sol", local = "ollama:tinyllama"
  fs.appendFileSync(config, `default_model: ${openAIGlobal ? openAI : local}\nvisual_review:\n  model: ${openAI}\n`)
  const overrides = { ...target, default_model: openAIGlobal ? local : openAI }
  const response = await request("storyboard-protection", { config: overrides })
  expect(response.status).toBe(200)
  const snapshot = await response.json() as StoryboardProtectionSnapshot
  const consent = { action: "layout-switch", inputReceipt: snapshot.inputReceipt, configurationReceipt: snapshot.configurationReceipt, pages: snapshot.pages, sectionIds: [] }
  const saved = await request("config", { config: overrides, includeEffectiveConfig: true, storyboardConsent: consent }, "PUT")
  expect(saved.status).toBe(200)
  const receipt = await saved.json()
  const runtime = loadBookConfig("book", root, config)
  expect(runtime.visual_review?.model).toBe(openAIGlobal ? undefined : openAI)
  expect(receipt.activeConfig.merged).toEqual(runtime)
  const storage = createBookStorage("book", root)
  try {
    const execution = readStoryboardProtection(storage, "book", root, config, prompts)
    expect(snapshot.configurationReceipt).toBe(execution.configurationReceipt)
    expect(receipt.storyboardProtection).toEqual({ ...execution, workPageIds: ["p1"] })
    expect(storage.getAllNodeVersions("web-rendering", "p1")).toHaveLength(1)
  } finally { storage.close() }
})
