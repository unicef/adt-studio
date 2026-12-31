import { storyboardInputSources } from "./storyboard-input-sources.js"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { Hono } from "hono"
import { createBookStorage, writeSectioningLifecycle } from "@adt/storage"
import { LEGACY_PROMPT_PRECEDENCE, readStoryboardProtection, runFullPipeline, storyboardSectionOutputSignature } from "@adt/pipeline"
import { captureTaskPromptInput } from "@adt/llm"
import { DEFAULT_BASE_PROMPT_MODEL_ID, DEFAULT_LLM_MODEL_ID } from "@adt/types"
import { createStageRunner } from "./stage-runner.js"
import { reRenderPages } from "./page-edit-service.js"
import { createBookEventBus } from "./book-event-bus.js"
import { createPageErrorDecisions } from "./page-error-decisions.js"
import { createStageService } from "./stage-service.js"
import { createStageRoutes } from "../routes/stages.js"
import { createPageRoutes } from "../routes/pages.js"
import { errorHandler } from "../middleware/error-handler.js"

const render = vi.hoisted(() => vi.fn<typeof import("@adt/pipeline").renderPage>(async () => ({ sections: [] })))
// The ordinary reuse wrapper calls the renderer internally; route both
// entrypoints to the same controlled renderer.
vi.mock("@adt/pipeline", async (original) => ({ ...await original<typeof import("@adt/pipeline")>(), renderPage: render,
  renderOrdinaryStoryboardPage: async (_accepted: unknown, ...args: Parameters<typeof import("@adt/pipeline").renderPage>) =>
    ({ rendering: await render(...args), reused: false, retainedSectionIds: [] }) }))
let root: string
let dir: string
let configPath: string
const label = "book"
const section = { sectionId: "p2_sec009", sectionType: "text", backgroundColor: "white", textColor: "black", pageNumber: 2, isPruned: false }
// Each section consumes one text leaf, so it is a renderable recipe owner.
const output = (n = 1) => ({ reasoning: "retained", sections: Array.from({ length: n }, (_, index) => ({ ...section, sectionId: `p2_sec00${index + 1}`,
  nodes: [{ nodeId: `p2_sec00${index + 1}_t1`, role: "text", text: "text", isPruned: false }] })) })
function store() { return createBookStorage(label, root) }
function history() { const s = store(); try { return s.getPages().map((p) => s.getAllNodeVersions("web-rendering", p.pageId)) } finally { s.close() } }
const options = () => ({ booksDir: root, promptsDir: root, configPath, fromStage: "storyboard", toStage: "storyboard", credentials: {} })
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "sectioning-runners-"))
  dir = path.join(root, label)
  configPath = path.join(root, "global.yaml")
  fs.writeFileSync(configPath, 'structure_types: {}\nrole_types: {}\ndefault_model: "ollama:llama3"\nconcurrency: 1\npage_sectioning:\n  mode: page\n')
  // The selected Storyboard prompt is captured at admission.
  fs.writeFileSync(path.join(root, "web_generation_html.liquid"), '{% chat role: "user" %}fixture render{% endchat %}')
  const s = store()
  for (const n of [2, 7]) {
    s.putExtractedPage({ pageId: `p${n}`, pageNumber: n, text: "text", pageImage: { imageId: `p${n}_page`, buffer: Buffer.from("image"), hash: "test", width: 4, height: 6, format: "png" }, images: [] })
    const tree = output(n === 7 ? 2 : 1)
    for (const section of tree.sections) {
      section.sectionId = section.sectionId.replace("p2_", `p${n}_`)
      for (const node of section.nodes) node.nodeId = node.nodeId.replace("p2_", `p${n}_`)
    }
    s.putNodeData("page-sectioning", `p${n}`, tree)
    s.putNodeData("web-rendering", `p${n}`, rendered({ sectioning: tree }, "Current output"))
  }
  s.close()
  writeSectioningLifecycle(dir, "page", true)
  render.mockReset()
  render.mockResolvedValue({ sections: [] })
})
afterEach(() => fs.rmSync(root, { recursive: true, force: true }))

function rendered(input: Pick<Parameters<typeof import("@adt/pipeline").renderPage>[0], "sectioning">, content = "Fresh output") {
  return { source: "ai" as const, sections: input.sectioning.sections.map((section, sectionIndex) => ({ sectionId: section.sectionId, sectionIndex, sectionType: section.sectionType, reasoning: "fixture", html: `<section data-section-id="${section.sectionId}">${content}</section>` })) }
}
function app() { return new Hono().onError(errorHandler).route("/", createPageRoutes(root, root, undefined, configPath)) }

describe("revised saved-content and per-page publication boundaries", () => {
  it.each(["first generation", "same-layout rerun"])("RAC-9: an early page is available through the real page API during a slow second page: %s", async (kind) => {
    if (kind === "first generation") { const s = store(); for (const id of ["p2", "p7"]) s.putNodeData("web-rendering", id, null); s.close() }
    const before = history()
    // No render strategy is selected, so each fresh section carries the hard-default record captured at
    // admission: `web_generation_html` under the configured default model, computed independently here.
    expect(DEFAULT_LLM_MODEL_ID).not.toBe("ollama:llama3")
    const record = captureTaskPromptInput({
      name: "web_generation_html", task: "web-rendering", model: { effective: "ollama:llama3", source: { kind: "default" } },
      basePromptModelId: DEFAULT_BASE_PROMPT_MODEL_ID, roots: { book: path.join(dir, "prompts"), prompts: root }, precedence: LEGACY_PROMPT_PRECEDENCE,
    }).input
    const expected = rendered({ sectioning: output(1) })
    const published = { ...expected, sections: expected.sections.map((entry) => ({ ...entry, promptInputs: { render: record, output: storyboardSectionOutputSignature(entry) } })) }
    let finish!: () => void
    render.mockImplementation(async (input) => {
      if (input.pageId === "p7") await new Promise<void>((resolve) => { finish = resolve })
      return rendered(input)
    })
    const running = createStageRunner().run(label, options(), { emit() {} })
    try {
      await vi.waitFor(() => expect(finish).toBeDefined())
      const response = await app().request(`/books/${label}/pages`)
      expect(response.status).toBe(200)
      const pages = await response.json()
      expect(pages.find((p: { pageId: string }) => p.pageId === "p2")).toMatchObject({ hasRendering: true })
      const row = store(); try { expect(row.getLatestNodeData("web-rendering", "p2")?.data).toEqual(published) } finally { row.close() }
      // p2 is published as one new version; the held p7 has published nothing yet.
      const during = history()
      expect(during[0]).toHaveLength(before[0].length + 1)
      expect(during[0].slice(0, before[0].length)).toEqual(before[0])
      expect(during[1]).toEqual(before[1])
    } finally { finish?.(); await running }
    expect(render).toHaveBeenCalledTimes(2)
  })

  it.each(["failure", "skip", "cancel"])("RAC-10: a later %s retains both the successfully published page and the failed page's old output", async (outcome) => {
    const before = history()
    const controller = new AbortController()
    render.mockImplementation(async (input) => {
      if (input.pageId === "p7") { if (outcome === "cancel") controller.abort(); throw new Error("second page unavailable") }
      return rendered(input)
    })
    const running = createStageRunner().run(label, { ...options(), signal: controller.signal,
      ...(outcome === "skip" ? { pageErrorPolicy: "ask" as const, requestPageDecision: async () => "skip" as const } : {}),
    }, { emit() {} })
    if (outcome === "skip") await running
    else await expect(running).rejects.toThrow()
    expect(history()[0]).toHaveLength(before[0].length + 1)
    expect(history()[1]).toEqual(before[1])
  })

  it("manual counts do not block immediate or batched targeted HTTP rendering of another page", async () => {
    // Rendered bytes follow the consumed text, so a changed source yields a genuinely new version.
    render.mockImplementation(async (input) => rendered(input, `Fresh ${input.sectioning.sections[0].nodes[0].text}`))
    const before = history()[1]
    const edit = (text: string) => { const s = store(); try { const tree = output(1); tree.sections[0].nodes[0].text = text; s.putNodeData("page-sectioning", "p2", tree) } finally { s.close() } }
    const request = async (suffix: string, body: object) => {
      const response = await app().request(`/books/${label}/pages/${suffix}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
      expect(response.status, await response.clone().text()).toBe(200)
    }
    // The seeded p2 output has no generation evidence, so the first immediate request renders it.
    await request("p2/re-render", {})
    expect(render).toHaveBeenCalledTimes(1)
    const accepted = history()[0]
    // Unchanged inputs: immediate, batched and service requests are current and do no work.
    await request("p2/re-render", {})
    await request("re-render", { pageIds: ["p2"] })
    await reRenderPages([{ ...options(), label, pageId: "p2" }])
    expect(render).toHaveBeenCalledTimes(1)
    expect(history()[0]).toEqual(accepted)
    // A changed consumed source renders through the batched route, then through the service.
    edit("batched edit")
    await request("re-render", { pageIds: ["p2"] })
    expect(render).toHaveBeenCalledTimes(2)
    expect(history()[0]).toHaveLength(accepted.length + 1)
    edit("service edit")
    await reRenderPages([{ ...options(), label, pageId: "p2" }])
    expect(render).toHaveBeenCalledTimes(3)
    expect(history()[0]).toHaveLength(accepted.length + 2)
    expect(JSON.stringify(history()[0].at(-1)?.data)).toContain("Fresh service edit")
    expect(history()[1]).toEqual(before)
  })

  it("a targeted layout switch refuses a subset before provider calls", async () => {
    fs.appendFileSync(configPath, '\ndefault_render_strategy: fixed\nrender_strategies:\n  fixed:\n    render_type: fixed_layout\n')
    const before = history(), s = store()
    const snapshot = readStoryboardProtection(s, label, root, configPath, storyboardInputSources(root, configPath, root, label))
    s.close()
    expect(snapshot.layoutSwitch).toBe(true)
    const consent = { action: "layout-switch" as const, inputReceipt: snapshot.inputReceipt, pages: snapshot.pages, sectionIds: [] }
    await expect(reRenderPages([{ ...options(), label, pageId: "p2", consent }])).rejects.toThrow("STORYBOARD_PUBLICATION_INCOMPLETE")
    expect(history()).toEqual(before)
    expect(render).not.toHaveBeenCalled()
  })

  it("returns the actual committed version after restoring an older output", async () => {
    const s = store()
    s.putNodeData("web-rendering", "p2", { sections: [] })
    s.putNodeData("web-rendering", "p2", { sections: [] })
    s.setCurrentNodeVersion("web-rendering", "p2", 1)
    s.close()
    render.mockImplementation(async (input) => rendered(input))
    const [result] = await reRenderPages([{ ...options(), label, pageId: "p2" }])
    expect(result.version).toBe(4)
    const check = store(); try { expect(check.getLatestNodeData("web-rendering", "p2")?.version).toBe(result.version) } finally { check.close() }
  })

  it("blocks unsafe existing-book CLI/DAG fallback before source replacement", async () => {
    fs.writeFileSync(path.join(dir, `${label}.pdf`), "original PDF")
    const incoming = path.join(root, "incoming.pdf"); fs.copyFileSync(path.resolve("tests/fixtures/raven.pdf"), incoming)
    const before = history()
    await expect(runFullPipeline({ label, booksRoot: root, pdfPath: incoming, promptsDir: root, templatesDir: root, configPath })).rejects.toThrow(/EXTRACTION_LEGACY/)
    expect(fs.readFileSync(path.join(dir, `${label}.pdf`), "utf8")).toBe("original PDF")
    expect(history()).toEqual(before)
  })
})
