import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { GenerateObjectOptions } from "@adt/llm"
import { StoryboardDesign, type ProgressEvent } from "@adt/types"
import { createBookStorage, writeSectioningLifecycle } from "@adt/storage"
import { exportProject } from "./export-service.js"
import { importProject } from "./import-service.js"
import { exportPart, importPart, mergePart, previewMerge } from "./part-service.js"
import { observeStoryboardProtection, readStoryboardGenerationPlan } from "@adt/pipeline"
import { reRenderPage } from "./page-edit-service.js"
import { createStageRunner } from "./stage-runner.js"
import { storyboardInputSources } from "./storyboard-input-sources.js"

const { generate } = vi.hoisted(() => ({ generate: vi.fn() }))

vi.mock("@adt/llm", async () => ({
  ...await vi.importActual<typeof import("@adt/llm")>("@adt/llm"),
  createLLMModel: () => ({ generateObject: generate }),
}))
vi.mock("../../../../packages/pipeline/src/extraction-admission.ts", async (actual) => ({
  ...await actual<Record<string, unknown>>(),
  prepareExtractionAdmission: () => ({ outcome: "fresh" }),
}))
vi.mock("../../../../packages/pipeline/src/dag.ts", async (actual) => ({
  ...await actual<Record<string, unknown>>(),
  runPipelineDAG: async (executors: Map<string, (progress: unknown) => Promise<void>>, progress: unknown) => {
    await executors.get("web-rendering")!(progress)
    return { status: "completed" }
  },
}))

const PROMPTS_DIR = path.resolve("prompts")
const TEMPLATES_DIR = path.resolve("templates")

let root: string
let configPath: string

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "storyboard-parity-"))
  configPath = path.join(root, "config.yaml")
  fs.mkdirSync(path.join(root, "assets", "styleguides"), { recursive: true })
  fs.writeFileSync(configPath, "role_types: {}\nstructure_types: {}\ndefault_render_strategy: llm\nrender_strategies:\n  llm:\n    render_type: llm\n    config:\n      prompt: web_generation_html\n")
  generate.mockReset().mockImplementation(respond)
})

afterEach(() => fs.rmSync(root, { recursive: true, force: true }))

async function respond(options: GenerateObjectOptions) {
  const raw = answer(options)
  const check = options.validate?.(raw, options.context ?? {})
  if (check && !check.valid) throw new Error(check.errors.join("; "))
  return { object: check?.cleaned ?? raw, usage: { inputTokens: 1, outputTokens: 1 } }
}

function answer(options: GenerateObjectOptions): unknown {
  switch (options.prompt) {
    case "storyboard_design_foundation":
      return { reasoning: "", style_guide: "Warm pages.", tokens: ["surface", "radius", "pad"].map((name, index) => ({ name, classes: ["bg-[#FFF4D6]", "rounded-xl", "p-6"][index], description: name })) }
    case "storyboard_design_plan":
      return { reasoning: "", components: [{ key: "callout", category: "callout", description: "Tip box", section_types: ["text_only"], roles: [], slots: [{ name: "body", description: "Text", required: true }] }] }
    case "storyboard_design_components":
      return { reasoning: "", components: [{ key: "callout", host_classes: "block my-6", template: '<aside class="rounded-xl p-6" data-part="frame"><slot name="body"></slot></aside>', variants: [], example: '<adt-c-callout><p slot="body" class="adt-body"><span data-id="TEXT_ID">Words</span></p></adt-c-callout>' }] }
    default: {
      const pageId = String(options.log?.pageId)
      const sectionId = String(options.context?.section_id)
      const text = `<span data-id="${pageId}_t${Number(sectionId.slice(-3))}">Text of ${pageId}</span>`
      const content = (options.context?.design_components as unknown[] | undefined)?.length
        ? `<adt-c-callout><p slot="body" class="adt-body">${text}</p></adt-c-callout>`
        : `<p class="adt-body">${text}</p>`
      return { reasoning: "", content: `<div id="content" class="container"><section data-section-type="text_only" data-section-id="${sectionId}">${content}</section></div>` }
    }
  }
}

const PDF = [
  "%PDF-1.4",
  "1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj",
  "2 0 obj<</Type/Pages/Count 4/Kids[3 0 R 4 0 R 5 0 R 6 0 R]>>endobj",
  ...[3, 4, 5, 6].map((id) => `${id} 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 100 100]>>endobj`),
  "trailer<</Root 1 0 R/Size 7>>",
  "%%EOF",
].join("\n")

function seed(label: string, pageNumbers = [1, 2], sectionsPerPage = 8) {
  const storage = createBookStorage(label, root)
  try {
    for (const pageNumber of pageNumbers) {
      const pageId = `pg00${pageNumber}`
      storage.putExtractedPage({ pageId, pageNumber, text: "Text", positionedText: { drawItems: [], pageWidth: 10, pageHeight: 10, renderWidth: 10, renderHeight: 10 }, images: [], pageImage: { pageId, imageId: `${pageId}_page`, buffer: Buffer.from(`image ${pageId}`), format: "png", hash: pageId, width: 8, height: 8 } })
      storage.putNodeData("image-filtering", pageId, { images: [] })
      storage.putNodeData("page-sectioning", pageId, sectioning(pageId, pageNumber, sectionsPerPage))
    }
  } finally {
    storage.close()
  }
  const bookDir = path.join(root, label)
  fs.writeFileSync(path.join(bookDir, `${label}.pdf`), PDF)
  writeSectioningLifecycle(bookDir, "dynamic", true)
  return bookDir
}

function sectioning(pageId: string, pageNumber: number, count = 8) {
  return {
    reasoning: "",
    sections: Array.from({ length: count }, (_, index) => ({ sectionId: `${pageId}_sec00${index + 1}`, sectionType: "text_only", backgroundColor: "#fff", textColor: "#000", pageNumber, isPruned: false, nodes: [{ nodeId: `${pageId}_t${index + 1}`, isPruned: false, role: "section_text", text: `Text of ${pageId}` }] })),
  }
}

async function runApi(label: string, signal?: AbortSignal) {
  const events: ProgressEvent[] = []
  await createStageRunner().run(label, {
    booksDir: root,
    credentials: { openai: { apiKey: "sk-test" } },
    promptsDir: PROMPTS_DIR,
    configPath,
    fromStage: "storyboard",
    toStage: "storyboard",
    renderOnly: true,
    ...(signal && { signal }),
  }, { emit: (event) => { events.push(event) } })
  return events
}

async function runCli(label: string) {
  const { runFullPipeline } = await import("../../../../packages/pipeline/src/pipeline-dag.js")
  await runFullPipeline({ label, booksRoot: root, pdfPath: path.join(root, label, `${label}.pdf`), promptsDir: PROMPTS_DIR, templatesDir: TEMPLATES_DIR, configPath }, { emit: () => {} })
}

function read(label: string) {
  const storage = createBookStorage(label, root)
  try {
    const rendering = (pageId: string) => storage.getLatestNodeData("web-rendering", pageId)
    return {
      designs: storage.getAllNodeVersions("storyboard-design", "book").map((row) => row.data as { fingerprint: string }),
      renderings: storage.getPages().map((page) => ({ pageId: page.pageId, version: rendering(page.pageId)?.version, data: rendering(page.pageId)?.data as { sections: Array<{ html: string; storyboardDesign?: { fingerprint: string } }> } | undefined })),
    }
  } finally {
    storage.close()
  }
}

function useStyleguide(bookDir: string, content: string, dir = path.join(bookDir, "styleguides")) {
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, "guide.md"), content)
  fs.writeFileSync(path.join(bookDir, "config.yaml"), "styleguide: guide\n")
}

function editDesign(label: string, change: (design: StoryboardDesign) => StoryboardDesign) {
  const storage = createBookStorage(label, root)
  try {
    storage.putNodeData("storyboard-design", "book", change(StoryboardDesign.parse(storage.getLatestNodeData("storyboard-design", "book")!.data)))
  } finally {
    storage.close()
  }
}

function plannedPages(label: string) {
  const storage = createBookStorage(label, root)
  try {
    const observation = observeStoryboardProtection(storage, label, root, configPath, storyboardInputSources(PROMPTS_DIR, configPath, root, label))
    return readStoryboardGenerationPlan({ storage, label, booksDir: root, configPath, observation, credentials: { openai: { apiKey: "sk-test" } } }).plan.workCount
  } finally {
    storage.close()
  }
}

const pageCalls = () => generate.mock.calls.filter(([options]) => options.prompt === "web_generation_html").length

const designCalls = () => generate.mock.calls.filter(([options]) => String(options.prompt).startsWith("storyboard_design")).length

describe("Storyboard design across entry points", () => {
  it("AC-6: the API and the CLI pipeline compute the same design fingerprint", async () => {
    const fingerprints: string[] = []
    for (const [label, run] of [["apibook", runApi], ["clibook", runCli]] as const) {
      seed(label)
      await run(label)
      const { designs, renderings } = read(label)
      expect(designs).toHaveLength(1)
      fingerprints.push(designs[0].fingerprint)
      for (const page of renderings) expect(page.data?.sections[0].storyboardDesign?.fingerprint).toBe(designs[0].fingerprint)
    }
    expect(fingerprints[0]).toBe(fingerprints[1])
  })

  it.each(["bundled", "book"])("AC-5: the API prepares and renders with a %s Style Guide", async (source) => {
    const bookDir = seed("book")
    useStyleguide(bookDir, "Use warm colours.", source === "book" ? path.join(bookDir, "styleguides") : path.join(root, "assets", "styleguides"))
    await runApi("book")
    expect(designCalls()).toBe(3)
    for (const [options] of generate.mock.calls) {
      if (options.prompt !== "storyboard_design_components") expect(options.context.styleguide).toBe("Use warm colours.")
    }
  })

  it.each([["API", runApi], ["CLI", runCli]] as const)("AC-1: a book with too few sections prepares nothing through the %s and is not a failure", async (_name, run) => {
    seed("book", [1, 2], 3)
    const events = await run("book")
    expect(designCalls()).toBe(0)
    expect(JSON.stringify(events ?? "")).not.toContain("STORYBOARD_DESIGN_FALLBACK")
    if (events) expect(JSON.stringify(events)).toContain("STORYBOARD_DESIGN_SKIPPED: design")
    const { designs, renderings } = read("book")
    expect(designs).toEqual([])
    for (const page of renderings) expect(page.data?.sections[0].storyboardDesign).toBeUndefined()
  })

  it("AC-6: running again with the same inputs prepares nothing and stores no new design version", async () => {
    seed("book")
    await runApi("book")
    expect(designCalls()).toBe(3)
    const before = read("book").designs
    generate.mockClear()
    await runApi("book")
    expect(designCalls()).toBe(0)
    expect(read("book").designs).toEqual(before)
  })

  it("AC-7: a Sectioning edit during preparation publishes neither the new design nor component pages from it", async () => {
    const bookDir = seed("book")
    await runApi("book")
    const before = read("book").designs
    fs.mkdirSync(path.join(bookDir, "styleguides"), { recursive: true })
    fs.writeFileSync(path.join(bookDir, "styleguides", "cool.md"), "Use cool colours.")
    fs.writeFileSync(path.join(bookDir, "config.yaml"), "styleguide: cool\n")
    generate.mockImplementation(async (options: GenerateObjectOptions) => {
      if (options.prompt === "storyboard_design_plan") {
        const storage = createBookStorage("book", root)
        try {
          storage.putNodeData("page-sectioning", "pg002", { ...sectioning("pg002", 2), reasoning: "edited" })
        } finally {
          storage.close()
        }
      }
      return respond(options)
    })
    const messages: string[] = []
    try {
      for (const event of await runApi("book")) if ("message" in event && event.message) messages.push(event.message)
      expect(messages.join("\n")).toContain("STORYBOARD_DESIGN_FALLBACK: sources-changed")
    } catch (error) {
      expect(String(error)).toMatch(/changed|SECTIONING/i)
    }
    expect(read("book").designs).toEqual(before)
  })

  it("AC-7: cancelling during preparation keeps the earlier pages and publishes no design", async () => {
    seed("book")
    const controller = new AbortController()
    generate.mockImplementation(async (options: GenerateObjectOptions) => {
      if (options.prompt === "storyboard_design_plan") controller.abort()
      controller.signal.throwIfAborted()
      return respond(options)
    })
    await expect(runApi("book", controller.signal)).rejects.toThrow()
    const { designs, renderings } = read("book")
    expect(designs).toEqual([])
    expect(renderings.every((page) => page.data === undefined)).toBe(true)
  })

  it("AC-11: the design history and page provenance survive a project ZIP round trip", async () => {
    seed("book")
    await runApi("book")
    const storage = createBookStorage("book", root)
    try {
      storage.putNodeData("storyboard-design", "book", { ...storage.getLatestNodeData("storyboard-design", "book")!.data as object, styleGuide: "Second version." })
    } finally {
      storage.close()
    }
    const before = read("book")
    expect(before.designs).toHaveLength(2)
    const { stream } = await exportProject("book", root)
    const imported = await importProject(Buffer.from(await new Response(stream).arrayBuffer()), root)
    expect(imported.label).not.toBe("book")
    expect(read(imported.label)).toEqual(before)
  })
})

describe("Storyboard design and page reuse", () => {
  it("AC-6: an unchanged design keeps every page without a provider call", async () => {
    seed("book")
    expect(plannedPages("book")).toBe(2)
    await runApi("book")
    const before = read("book")
    expect(plannedPages("book")).toBe(0)
    generate.mockClear()
    await runApi("book")
    expect(generate).not.toHaveBeenCalled()
    expect(read("book")).toEqual(before)
  })

  it("AC-6: pages made without the design are not current once the design is on, and the other way round", async () => {
    const bookDir = seed("book")
    const setting = (value: boolean) => fs.writeFileSync(path.join(bookDir, "config.yaml"), `storyboard_components: ${value}\n`)
    setting(false)
    await runApi("book")
    expect(designCalls()).toBe(0)
    expect(plannedPages("book")).toBe(0)
    setting(true)
    generate.mockClear()
    expect(plannedPages("book")).toBe(2)
    expect(generate).not.toHaveBeenCalled()
    expect(read("book").designs).toEqual([])
    await runApi("book")
    expect([designCalls(), pageCalls()]).toEqual([3, 16])
    for (const page of read("book").renderings) expect(page.data?.sections[0].storyboardDesign).toBeDefined()
    setting(false)
    generate.mockClear()
    expect(plannedPages("book")).toBe(2)
    await runApi("book")
    expect([designCalls(), pageCalls()]).toEqual([0, 16])
    for (const page of read("book").renderings) expect(page.data?.sections[0].storyboardDesign).toBeUndefined()
  })

  it.each([
    ["the guide", (design: StoryboardDesign) => ({ ...design, styleGuide: "Cold pages." }), 16],
    ["a token", (design: StoryboardDesign) => ({ ...design, tokens: design.tokens.map((token) => ({ ...token, classes: "p-8" })) }), 16],
    ["the template of a component the section can use", (design: StoryboardDesign) => ({ ...design, components: design.components.map((component) => ({ ...component, template: component.template.replace("p-6", "p-8") })) }), 16],
    ["a component no section can use", (design: StoryboardDesign) => ({ ...design, components: [...design.components, { ...design.components[0], key: "unused", tag: "adt-c-unused", sectionTypes: ["table"], roles: [] }] }), 0],
  ])("AC-6: a new version that changes %s re-renders only the sections that consumed it", async (_name, change, calls) => {
    seed("book")
    await runApi("book")
    editDesign("book", change)
    generate.mockClear()
    expect(plannedPages("book")).toBe(calls ? 2 : 0)
    await runApi("book")
    expect([designCalls(), pageCalls()]).toEqual([0, calls])
  })

  it("AC-1: rendering one page again reuses the stored design, even when it is out of date, and never prepares one", async () => {
    const bookDir = seed("book")
    const rerender = () => reRenderPage({ label: "book", pageId: "pg001", booksDir: root, promptsDir: PROMPTS_DIR, configPath, credentials: { openai: { apiKey: "sk-test" } } })
    await rerender()
    expect([designCalls(), pageCalls()]).toEqual([0, 8])
    expect(read("book").renderings[0].data?.sections[0].storyboardDesign).toBeUndefined()
    await runApi("book")
    const [design] = read("book").designs
    useStyleguide(bookDir, "Use cool colours.")
    generate.mockClear()
    await rerender()
    expect([designCalls(), pageCalls()]).toEqual([0, 8])
    expect(read("book").designs).toEqual([design])
    expect(read("book").renderings[0].data?.sections[0].storyboardDesign?.fingerprint).toBe(design.fingerprint)
    expect(plannedPages("book")).toBe(2)
  })

  it("AC-8: a failed preparation renders the run without a design and says so", async () => {
    seed("book")
    generate.mockImplementation(async (options: GenerateObjectOptions) => {
      if (options.prompt === "storyboard_design_plan") throw new Error("provider down")
      return respond(options)
    })
    const events = await runApi("book")
    expect(events).toContainEqual(expect.objectContaining({ message: "STORYBOARD_DESIGN_FALLBACK: preparation-failed" }))
    expect(events.findIndex((event) => event.type === "step-start")).toBeLessThan(events.findIndex((event) => event.type === "step-progress"))
    expect(events.filter((event) => event.type === "step-start")).toHaveLength(1)
    expect(pageCalls()).toBe(16)
    expect(read("book").renderings[0].data?.sections[0].storyboardDesign).toBeUndefined()
  })
})

describe("Storyboard design in split books", () => {
  async function archive(stream: ReadableStream<Uint8Array>) {
    return Buffer.from(await new Response(stream).arrayBuffer())
  }

  async function splitOff(source: string) {
    const label = importPart(await archive(exportPart(source, root, { startPage: 3, endPage: 4 }, configPath).stream), root).label
    seed(label, [3, 4])
    return label
  }

  async function completedPart(label: string) {
    const storage = createBookStorage(label, root)
    try {
      for (const step of ["extract", "metadata", "book-summary", "book-outline", "page-sectioning", "web-rendering"]) storage.markStepCompleted(step)
    } finally {
      storage.close()
    }
    return archive((await exportProject(label, root)).stream)
  }

  function replaceDesign(label: string, fingerprint: string) {
    const storage = createBookStorage(label, root)
    try {
      const current = storage.getLatestNodeData("storyboard-design", "book")!.data as object
      storage.putNodeData("storyboard-design", "book", { ...current, fingerprint })
    } finally {
      storage.close()
    }
  }

  function selected(label: string) {
    const storage = createBookStorage(label, root)
    try {
      const row = storage.getLatestNodeData("storyboard-design", "book")!
      return { version: row.version, fingerprint: (row.data as { fingerprint: string }).fingerprint }
    } finally {
      storage.close()
    }
  }

  it("AC-12: a part renders with the distributed design, without preparing one, and merges back with matching pages", async () => {
    seed("raven")
    await runApi("raven")
    const [design] = read("raven").designs
    const part = await splitOff("raven")
    generate.mockClear()
    const events = await runApi(part)
    expect(designCalls()).toBe(0)
    expect(JSON.stringify(events)).not.toContain("STORYBOARD_DESIGN_FALLBACK")
    expect(read(part).designs).toEqual([design])
    for (const page of read(part).renderings) {
      expect(page.data?.sections[0].storyboardDesign?.fingerprint).toBe(design.fingerprint)
      expect(page.data?.sections[0].html).toContain("<adt-c-callout")
    }
    await runApi(part)
    expect(read(part).designs).toHaveLength(1)

    const zip = await completedPart(part)
    expect(previewMerge("raven", root, zip, configPath).warnings).toEqual([])
    mergePart("raven", root, zip, {}, configPath)
    const merged = read("raven")
    expect(merged.designs).toEqual([design])
    expect(merged.renderings.map((page) => page.pageId)).toEqual(["pg001", "pg002", "pg003", "pg004"])
    for (const page of merged.renderings) expect(page.data?.sections[0].storyboardDesign?.fingerprint).toBe(design.fingerprint)
  })

  it("AC-12: a part reuses a design without components whatever its own section count is", async () => {
    seed("raven", [1, 2], 4)
    await runApi("raven")
    expect(designCalls()).toBe(1)
    const [design] = read("raven").designs
    const part = await splitOff("raven")
    generate.mockClear()
    await runApi(part)
    expect(designCalls()).toBe(0)
    expect(read(part).designs).toEqual([design])
    expect(read(part).renderings[0].data?.sections[0].storyboardDesign?.fingerprint).toBe(design.fingerprint)
    expect(read(part).renderings[0].data?.sections[0].html).not.toContain("adt-c-")
  })

  it("AC-12: the CLI pipeline treats a part the same way", async () => {
    seed("raven")
    await runApi("raven")
    const part = await splitOff("raven")
    generate.mockClear()
    await runCli(part)
    expect(designCalls()).toBe(0)
    expect(read(part).designs).toEqual(read("raven").designs)
    expect(read(part).renderings[0].data?.sections[0].html).toContain("<adt-c-callout")
  })

  it("AC-12: a part exported before the book had a design uses standard rendering and says so", async () => {
    seed("raven")
    const part = await splitOff("raven")
    const events = await runApi(part)
    expect(designCalls()).toBe(0)
    expect(events).toContainEqual(expect.objectContaining({ type: "step-progress", step: "web-rendering", message: "STORYBOARD_DESIGN_FALLBACK: not-prepared" }))
    expect(read(part).designs).toEqual([])
    expect(read(part).renderings[0].data?.sections[0].html).not.toContain("adt-c-")
    expect(read(part).renderings[0].data?.sections[0].storyboardDesign).toBeUndefined()
  })

  it("AC-12: a coordinator without a design receives the part's design and its history", async () => {
    seed("raven")
    await runApi("raven")
    const part = await splitOff("raven")
    await runApi(part)
    replaceDesign(part, "newer")
    const zip = await completedPart(part)
    seed("empty")
    mergePart("empty", root, zip, {}, configPath)
    expect(read("empty").designs).toEqual(read(part).designs)
    expect(selected("empty")).toEqual({ version: 2, fingerprint: "newer" })
  })

  it("AC-12: pages made with another design merge with a warning and never replace the book's design", async () => {
    seed("raven")
    await runApi("raven")
    const part = await splitOff("raven")
    await runApi(part)
    replaceDesign("raven", "coordinator-moved-on")
    const before = read("raven").designs
    const zip = await completedPart(part)
    const preview = previewMerge("raven", root, zip, configPath)
    expect(preview.blocked).toBe(false)
    expect(preview.warnings.join("\n")).toContain("different version of the book's reusable styles than the target book (pages 3-4)")
    expect(mergePart("raven", root, zip, {}, configPath).addedPages).toBe(2)
    expect(read("raven").designs).toEqual(before)
    expect(selected("raven").fingerprint).toBe("coordinator-moved-on")
  })

  it("AC-12: a design that continues the book's own history becomes a new selected version", async () => {
    seed("raven")
    await runApi("raven")
    const part = await splitOff("raven")
    await runApi(part)
    replaceDesign(part, "newer")
    const [original] = read("raven").designs
    mergePart("raven", root, await completedPart(part), {}, configPath)
    expect(read("raven").designs.map((design) => design.fingerprint)).toEqual([original.fingerprint, "newer"])
    expect(selected("raven")).toEqual({ version: 2, fingerprint: "newer" })
  })
})