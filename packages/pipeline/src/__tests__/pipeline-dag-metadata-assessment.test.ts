import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, expect, it, vi } from "vitest"
import { createBookStorage } from "@adt/storage"
import { SourceAssessment } from "@adt/types"

// The step's provider call, answered with the book's language.
vi.mock("../metadata-extraction.js", async (original) => ({
  ...await original<typeof import("../metadata-extraction.js")>(),
  extractMetadata: async () => ({ title: "Raven", authors: [], publisher: null, language_code: "en", cover_page_number: 1, reasoning: "stub" }),
}))
import { runFullPipeline } from "../pipeline-dag.js"

const root = path.resolve(import.meta.dirname, "../../../..")
const dirs: string[] = []
afterEach(() => { vi.restoreAllMocks(); for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true }) })

it("AC-40 (SPEC-0021): the metadata step appends a settings-change version (the CLI run)", async () => {
  const booksRoot = fs.mkdtempSync(path.join(os.tmpdir(), "adt-dag-metadata-"))
  dirs.push(booksRoot)
  vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("Unexpected provider request"))
  const abort = new AbortController()

  // The run is stopped once the step has completed, before any provider is called.
  await runFullPipeline({
    label: "book", booksRoot, pdfPath: path.join(root, "tests/fixtures/raven.pdf"), startPage: 1, endPage: 1,
    configPath: path.join(root, "config.yaml"), promptsDir: path.join(root, "prompts"), templatesDir: path.join(root, "templates"),
    signal: abort.signal,
  }, { emit(event) { if (event.type === "step-complete" && event.step === "metadata") abort.abort() } })

  const storage = createBookStorage("book", booksRoot)
  try {
    expect(storage.getLatestNodeData("metadata", "book")?.data).toMatchObject({ language_code: "en" })
    const versions = storage.getAllNodeVersions("source-assessment", "book").map((row) => SourceAssessment.parse(row.data))
    // Extract ran before the book's language was known; the metadata step then recorded it.
    expect(versions.map((version) => [version.trigger, version.settings.editingLanguage])).toEqual([["extract", null], ["settings-change", "en"]])
    expect(versions[1].assessedExtraction).toBe(versions[0].assessedExtraction)
    expect(versions[1].pages).toEqual(versions[0].pages)
  } finally { storage.close() }
}, 120_000)
