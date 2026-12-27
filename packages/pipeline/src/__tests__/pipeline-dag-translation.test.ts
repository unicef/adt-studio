import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { createBookStorage } from "@adt/storage"
import type { ProgressEvent, TextCatalogOutput } from "@adt/types"
import type { GenerateObjectOptions } from "@adt/llm"

const { generateObject } = vi.hoisted(() => ({ generateObject: vi.fn() }))
// Exercise the actual fresh-run Translate executor, DAG progress and storage.
// Extraction admission is isolated; this does not claim existing-book CLI resume.
vi.mock("../extraction-admission.js", async original => ({ ...await original<typeof import("../extraction-admission.js")>(), prepareExtractionAdmission: () => ({ outcome: "fresh" }) }))
vi.mock("@adt/llm", async original => ({ ...await original<typeof import("@adt/llm")>(), createLLMModel: () => ({ generateObject }) }))
vi.mock("../dag.js", async original => {
  const actual = await original<typeof import("../dag.js")>()
  return { ...actual, runPipelineDAG: (executors: Parameters<typeof actual.runPipelineDAG>[0], progress: Parameters<typeof actual.runPipelineDAG>[1], _stages: unknown, signal?: AbortSignal) =>
    actual.runPipelineDAG(new Map([["catalog-translation", executors.get("catalog-translation")!]]), progress, ["translate"], signal) }
})
import { runFullPipeline } from "../pipeline-dag.js"

let root: string, active: number, peak: number, releaseAll: boolean
const pending: Array<() => void> = []
const events: ProgressEvent[] = []
const book = () => createBookStorage("book", root)
const run = (signal?: AbortSignal, concurrency = 2) => runFullPipeline({ label: "book", booksRoot: root, pdfPath: path.join(root, "stub.pdf"), configPath: path.join(root, "config.yaml"), promptsDir: path.resolve("prompts"), templatesDir: path.resolve("templates"), signal, concurrency }, { emit: event => events.push(event) })
const progress = () => events.filter(event => event.type === "step-progress" && event.step === "catalog-translation")
function release() { releaseAll = true; pending.forEach(resolve => resolve()) }
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "dag-translation-"))
  fs.writeFileSync(path.join(root, "config.yaml"), "default_model: ollama:fixture\nrole_types: {}\nstructure_types: {}\noutput_languages: [fr, es]\nconcurrency: 7\n")
  fs.writeFileSync(path.join(root, "stub.pdf"), "extraction isolated")
  const db = book()
  db.putNodeData("metadata", "book", { language_code: "en" })
  db.putExtractedPage({ pageId: "pg001", pageNumber: 1, text: "source", images: [], pageImage: { imageId: "pg001_page", buffer: Buffer.from("fixture"), hash: "fixture", format: "png", width: 1, height: 1 } })
  db.putNodeData("page-sectioning", "pg001", { source: "ai", reasoning: "", sections: [{ sectionId: "pg001_sec001", sectionType: "text_only", pageNumber: 1, isPruned: false, backgroundColor: "white", textColor: "black", nodes: [] }] })
  db.putNodeData("web-rendering", "pg001", { sections: [{ sectionIndex: 0, sectionId: "pg001_sec001", sectionType: "text_only", reasoning: "", html: Array.from({ length: 120 }, (_, i) => `<p data-id="t${i}">Text ${i}</p>`).join("") }] })
  db.close()
  active = 0; peak = 0; releaseAll = false; pending.length = 0; events.length = 0
  generateObject.mockReset().mockImplementation(async (request: GenerateObjectOptions) => {
    peak = Math.max(peak, ++active)
    await new Promise<void>(resolve => { pending.push(resolve); if (releaseAll) resolve() })
    active--
    return { object: { translations: (request.context!.texts as Array<{ text: string }>).map(entry => `Translated ${entry.text}`) } }
  })
})
afterEach(() => fs.rmSync(root, { recursive: true, force: true }))

it.each([
  { concurrency: 1, languages: "[fr, es]" },
  { concurrency: 2, languages: "[fr, es]" },
  { concurrency: 2, languages: "[fr, fr, es, es]" },
])("#1201: CLI shares --concurrency=$concurrency with configured languages $languages and emits live progress", async ({ concurrency, languages }) => {
  const configPath = path.join(root, "config.yaml")
  fs.writeFileSync(configPath, fs.readFileSync(configPath, "utf8").replace("[fr, es]", languages))
  const running = run(undefined, concurrency)
  try {
    await vi.waitFor(() => expect(generateObject).toHaveBeenCalledTimes(concurrency))
    expect(progress()).toEqual([expect.objectContaining({ message: "0/6", page: 0, totalPages: 6 })])
    pending[0]()
    await vi.waitFor(() => expect(progress()).toHaveLength(2))
    expect(progress()[1]).toMatchObject({ message: "1/6", page: 1, totalPages: 6 })
    expect(events.some(event => event.type === "step-complete" && event.step === "catalog-translation")).toBe(false)
  } finally { release(); await running }
  expect((await running).steps.statuses.get("catalog-translation")).toBe("complete")
  expect(peak).toBe(concurrency)
  expect(generateObject).toHaveBeenCalledTimes(6)
  const db = book()
  try {
    for (const language of ["fr", "es"]) {
      expect(db.getAllNodeVersions("text-catalog-translation", language)).toHaveLength(1)
      expect((db.getLatestNodeData("text-catalog-translation", language)!.data as TextCatalogOutput).entries.map(entry => entry.id)).toEqual(Array.from({ length: 120 }, (_, i) => `t${i}`))
    }
  } finally { db.close() }
})

it("#1201: CLI cancellation drains active batches without publishing either language or launching queued calls", async () => {
  const abort = new AbortController()
  const running = run(abort.signal)
  try {
    await vi.waitFor(() => expect(generateObject).toHaveBeenCalledTimes(2))
    abort.abort()
  } finally { release(); await running }
  expect((await running).steps.statuses.get("catalog-translation")).toBe("failed")
  expect(generateObject).toHaveBeenCalledTimes(2)
  expect(active).toBe(0)
  expect(progress()).toHaveLength(1)
  const db = book()
  try { for (const language of ["fr", "es"]) expect(db.getAllNodeVersions("text-catalog-translation", language)).toEqual([]) }
  finally { db.close() }
})
