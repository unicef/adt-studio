import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { createBookStorage } from "@adt/storage"
import { StoryboardDesignResponse, type StoryboardDesign } from "@adt/types"
import { errorHandler } from "../middleware/error-handler.js"
import { createStoryboardDesignRoutes } from "./storyboard-design.js"

const { createModel } = vi.hoisted(() => ({ createModel: vi.fn() }))
vi.mock("@adt/llm", async () => ({ ...await vi.importActual<typeof import("@adt/llm")>("@adt/llm"), createLLMModel: createModel }))

const DESIGN: StoryboardDesign = {
  schemaVersion: 3,
  fingerprint: "design-a",
  sectioningVersions: { pg001: 1 },
  provenance: { modelId: "openai:gpt-test", foundationPromptName: "f", planPromptName: "p", componentsPromptName: "c", contractVersion: 3 },
  sources: [{ pageId: "pg001", pageNumber: 1, imageHash: "h" }],
  coverage: { totalPages: 40, sampledPageIds: ["pg001"], referencePageIds: [], patternCount: 3, coveredPatternCount: 2, omittedPatterns: ["quote||"], plannedComponents: 3, failedComponents: ["timeline"] },
  styleGuide: "Warm pages.",
  tokens: [{ name: "surface", classes: "bg-white", description: "Pages" }],
  components: [
    {
      key: "callout", tag: "adt-c-callout", category: "callout", description: "Tip", sectionTypes: ["text_only"], roles: [], hostClasses: "block my-6",
      template: '<aside data-part="frame"><slot name="body"></slot></aside>',
      slots: [{ name: "body", description: "Text", required: true }], variants: [],
      example: '<adt-c-callout><p slot="body" data-id="TEXT_ID">Words</p></adt-c-callout>',
    },
    {
      key: "broken", tag: "adt-c-broken", category: "layout", description: "Bad example", sectionTypes: [], roles: ["quote"], hostClasses: "block",
      template: '<div><slot name="body"></slot></div>',
      slots: [{ name: "body", description: "Text", required: true }], variants: [],
      example: "<adt-c-broken>loose text</adt-c-broken>",
    },
  ],
}

const PART = JSON.stringify({ adtPart: 1, sourceLabel: "raven", title: null, range: { startPage: 1, endPage: 2 }, pageCount: 4, fingerprint: {}, identityHash: "a", semanticsHash: "b", createdAt: "2026-06-22T00:00:00.000Z", partLabelSuggestion: "part" })

let root: string
let configPath: string

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "storyboard-design-route-"))
  configPath = path.join(root, "config.yaml")
  fs.writeFileSync(configPath, "role_types: {}\nstructure_types: {}\ndefault_render_strategy: llm\nrender_strategies:\n  llm:\n    render_type: llm\n  fixed:\n    render_type: fixed_layout\n  columns:\n    render_type: template\n")
  createModel.mockClear()
})

afterEach(() => fs.rmSync(root, { recursive: true, force: true }))

function seed(label: string, stored?: unknown, overrides = "", sections = 0) {
  const storage = createBookStorage(label, root)
  try {
    if (sections > 0) {
      storage.putExtractedPage({ pageId: "pg001", pageNumber: 1, text: "Text", positionedText: { drawItems: [], pageWidth: 10, pageHeight: 10, renderWidth: 10, renderHeight: 10 }, images: [], pageImage: { pageId: "pg001", imageId: "pg001_page", buffer: Buffer.from("image"), format: "png", hash: "h", width: 8, height: 8 } })
      storage.putNodeData("page-sectioning", "pg001", { reasoning: "", sections: Array.from({ length: sections }, (_, index) => ({ sectionId: `pg001_sec${index}`, sectionType: "text_only", backgroundColor: "#fff", textColor: "#000", pageNumber: 1, isPruned: false, nodes: [{ nodeId: `pg001_t${index}`, isPruned: false, role: "section_text", text: "Text" }] })) })
    }
    if (stored) storage.putNodeData("storyboard-design", "book", stored)
  } finally {
    storage.close()
  }
  fs.writeFileSync(path.join(root, label, "config.yaml"), overrides || "{}\n")
}

function request(label: string) {
  const app = createStoryboardDesignRoutes(root, path.resolve("prompts"), configPath)
  app.onError(errorHandler)
  return app.request(`/books/${label}/storyboard-design`)
}

async function body(label: string) {
  const response = await request(label)
  expect(response.status).toBe(200)
  return StoryboardDesignResponse.parse(await response.json())
}

describe("GET /books/:label/storyboard-design", () => {
  it("AC-9: returns the stored design with expanded previews and does no other work", async () => {
    seed("book", DESIGN)
    const result = await body("book")
    expect(result).toMatchObject({ availability: "available", isPart: false, version: 1, design: DESIGN })
    expect(Object.keys(result.previews)).toEqual(["callout"])
    expect(result.previews.callout).toContain('<aside data-part="frame"><p data-id="TEXT_ID">Words</p></aside>')
    expect(createModel).not.toHaveBeenCalled()
    const storage = createBookStorage("book", root)
    try {
      expect(storage.getAllNodeVersions("storyboard-design", "book")).toHaveLength(1)
    } finally {
      storage.close()
    }
  })

  it.each([
    ["available", ""],
    ["turned-off", "storyboard_components: false\n"],
    ["fixed-layout", "default_render_strategy: fixed\n"],
    ["not-applicable", "default_render_strategy: columns\n"],
  ])("AC-9: a book without a design is an explicit empty state (%s)", async (availability, overrides) => {
    seed("book", undefined, overrides)
    expect(await body("book")).toEqual({ availability, isPart: false, version: null, design: null, previews: {} })
  })

  it("AC-12: a book with too few sections says so, but its parts do not decide", async () => {
    seed("book", undefined, "", 7)
    expect((await body("book")).availability).toBe("too-few-sections")
    fs.writeFileSync(path.join(root, "book", "part.json"), PART)
    expect(await body("book")).toMatchObject({ isPart: true, availability: "available" })
    seed("larger", undefined, "", 8)
    expect((await body("larger")).availability).toBe("available")
  })

  it("AC-11: a design without components is returned as stored", async () => {
    const tokensOnly = { ...DESIGN, components: [], coverage: { ...DESIGN.coverage, plannedComponents: 0, failedComponents: [], componentsSkipped: "too-few-sections" } }
    seed("book", tokensOnly)
    expect(await body("book")).toMatchObject({ design: tokensOnly, previews: {} })
  })

  it("AC-11: a design written under an older contract is reported as absent", async () => {
    seed("book", { ...DESIGN, schemaVersion: 2 })
    expect(await body("book")).toMatchObject({ version: null, design: null })
  })

  it("AC-12: says when the book is a part", async () => {
    seed("book", DESIGN)
    fs.writeFileSync(path.join(root, "book", "part.json"), PART)
    expect((await body("book")).isPart).toBe(true)
  })

  it("rejects an invalid label and an unknown book", async () => {
    expect((await request("-bad")).status).toBe(400)
    expect((await request("missing")).status).toBe(404)
  })
})