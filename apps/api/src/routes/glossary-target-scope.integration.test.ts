import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { Hono } from "hono"
import { createBookStorage } from "@adt/storage"
import { generateGlossaryItem } from "@adt/pipeline"
import type { GlossaryOutput } from "@adt/types"
import { createGlossaryRoutes } from "./glossary.js"
import { errorHandler } from "../middleware/error-handler.js"

// #1205 B2 requested scope for ONE route: POST /books/:label/glossary/generate-one.
// Real Hono, SQLite storage and the real generateGlossaryItem run; the
// pipeline function is only wrapped to record its input, and the model seam
// (createLLMModel) returns a fixed answer, so no provider is called.
vi.mock("@adt/pipeline", async (importOriginal) => {
  const original = await importOriginal<typeof import("@adt/pipeline")>()
  return { ...original, generateGlossaryItem: vi.fn(original.generateGlossaryItem) }
})
vi.mock("@adt/llm", async (importOriginal) => {
  const original = await importOriginal<typeof import("@adt/llm")>()
  return { ...original, createLLMModel: () => ({ generateObject: generateObjectMock }) }
})
type ModelRequest = {
  prompt: string
  context: { word: string; context: string; candidate_variations: string[] }
}
const { generateObjectMock } = vi.hoisted(() => ({
  generateObjectMock: vi.fn<(request: ModelRequest) => Promise<unknown>>(),
}))

const label = "glossary-target-scope"
const NEIGHBOR_NODES: Array<[string, string]> = [
  ["glossary", "book"],
  ["text-catalog", "book"],
  ["page-sectioning", "pg001"],
  ["image-captioning", "pg001"],
  ["metadata", "book"],
]
let root: string
let app: Hono

type Storage = ReturnType<typeof createBookStorage>
function useStorage<T>(fn: (s: Storage) => T): T {
  const s = createBookStorage(label, root)
  try { return fn(s) } finally { s.close() }
}

const glossaryV1: GlossaryOutput = {
  items: [
    { id: "gl001", source: "manual", word: "Forest", definition: "Manual forest", variations: ["forests"], emojis: ["🌲"] },
    { id: "gl002", source: "ai", word: "River", definition: "AI river v1", variations: [], emojis: [] },
    // Legacy entry without provenance (unknown source).
    { id: "gl003", word: "Meadow", definition: "Unknown meadow", variations: [], emojis: [] },
  ],
  pageCount: 1,
  generatedAt: "2026-01-01T00:00:00.000Z",
}
const glossaryV2: GlossaryOutput = {
  ...glossaryV1,
  items: [glossaryV1.items[0], { ...glossaryV1.items[1], definition: "AI river v2" }, glossaryV1.items[2]],
}

function nodeSnapshot() {
  return useStorage((s) => Object.fromEntries(
    NEIGHBOR_NODES.map(([node, itemId]) => [`${node}/${itemId}`, s.getAllNodeVersions(node, itemId)]),
  ))
}

function generateOne(body: unknown) {
  return app.request(`/books/${label}/glossary/generate-one`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  })
}

beforeEach(() => {
  vi.mocked(generateGlossaryItem).mockClear()
  generateObjectMock.mockReset().mockResolvedValue({
    object: {
      reasoning: "fixture",
      items: [{ word: "Plant", definition: "Generated plant draft", variations: ["Plants", "flora"], emojis: ["🌱"] }],
    },
  })
  root = fs.mkdtempSync(path.join(os.tmpdir(), "adt-glossary-target-scope-"))
  const configPath = path.join(root, "config.yaml")
  // loadBookConfig requires role_types and structure_types.
  fs.writeFileSync(configPath, "role_types: { section_text: Text }\nstructure_types: { paragraph: Paragraph }\nediting_language: en\n")
  const promptsDir = path.join(root, "prompts")
  fs.mkdirSync(promptsDir)
  // The route captures its term prompt at admission (SPEC-0011 C3), before the model seam.
  fs.writeFileSync(path.join(promptsDir, "glossary_one.liquid"), `{% chat role: "user" %}{{ word }}{% endchat %}`)
  useStorage((s) => {
    s.putNodeData("metadata", "book", { title: "Fixture", authors: [], publisher: null, language_code: "en", cover_page_number: 1, reasoning: "fixture" })
    s.putExtractedPage({
      pageId: "pg001", pageNumber: 1, text: "Plants need sunlight. The river floods the meadow.",
      positionedText: { drawItems: [], pageWidth: 1, pageHeight: 1, renderWidth: 1, renderHeight: 1 },
      pageImage: { pageId: "pg001", imageId: "pg001_page", buffer: Buffer.from("fixture"), format: "png", hash: "hash-pg001", width: 100, height: 100 },
      images: [],
    })
    s.putNodeData("page-sectioning", "pg001", { reasoning: "fixture", sections: [] })
    s.putNodeData("image-captioning", "pg001", { captions: [] })
    s.putNodeData("text-catalog", "book", { entries: [{ id: "gl001", text: "Forest" }], generatedAt: "fixture" })
    s.putNodeData("glossary", "book", glossaryV1)
    s.putNodeData("glossary", "book", glossaryV2)
  })
  app = new Hono()
  app.onError(errorHandler)
  app.route("/", createGlossaryRoutes(root, promptsDir, configPath))
})

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true })
})

describe("POST /books/:label/glossary/generate-one — requested scope (#1205 B2)", () => {
  it("generates one draft for exactly the requested term and saves nothing", async () => {
    const before = nodeSnapshot()
    // Non-vacuity: every seeded neighbor has persisted versions to compare.
    for (const [key, rows] of Object.entries(before)) expect(rows.length, key).toBeGreaterThan(0)

    const res = await generateOne({ word: "Plant", context: "Plants need sunlight.", candidateVariations: ["Plants"] })

    expect(res.status).toBe(200)
    // One generator call carrying the requested values (subset match: config
    // and the model handle are passed too).
    expect(vi.mocked(generateGlossaryItem)).toHaveBeenCalledTimes(1)
    expect(vi.mocked(generateGlossaryItem).mock.calls[0][0]).toMatchObject({
      word: "Plant", context: "Plants need sunlight.", candidateVariations: ["Plants"],
    })
    // generateGlossaryItem issues one generateObject per term (no loop or
    // batching; retries live inside the real LLM client, outside this seam).
    // The model receives only the requested term, not existing entries.
    expect(generateObjectMock).toHaveBeenCalledTimes(1)
    const request = generateObjectMock.mock.calls[0][0]
    expect(request.prompt).toBe("glossary_one")
    expect(request.context).toMatchObject({
      word: "Plant", context: "Plants need sunlight.", candidate_variations: ["Plants"],
    })
    const serialized = JSON.stringify(request)
    for (const neighbor of ["Forest", "River", "Meadow", "Manual forest", "AI river", "Unknown meadow", "floods"]) {
      expect(serialized).not.toContain(neighbor)
    }
    // Exactly one draft; variations limited to the requested candidates.
    expect(await res.json()).toEqual({ definition: "Generated plant draft", variations: ["Plants"], emojis: ["🌱"] })
    // Draft only, no implicit Save: glossary (manual, AI and unknown entries,
    // full history), catalog and unrelated source nodes keep content and versions.
    expect(nodeSnapshot()).toEqual(before)
    expect(useStorage((s) => s.getLatestNodeData("glossary", "book"))).toMatchObject({ version: 2, data: glossaryV2 })
  })
})
