import { describe, it, expect, beforeEach, afterEach, vi } from "vitest"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { openBookDb, createBookStorage, writeSectioningLifecycle } from "@adt/storage"
import { unzipSync, zipSync } from "fflate"
import { SCHEMA_VERSION } from "@adt/types"
import { getSourceGenerationUpdates, keepSourceGeneration } from "@adt/pipeline"
import type { StageName } from "@adt/types"
import type {
  StageService,
  StageRunJob,
  StageRunOptions,
} from "../services/stage-service.js"
import { createBookEventBus } from "../services/book-event-bus.js"
import { createPageErrorDecisions } from "../services/page-error-decisions.js"
import { createBookRoutes } from "./books.js"
import { createDebugRoutes } from "./debug.js"
import { createStageRoutes } from "./stages.js"
import { ADT_IMPORT_IN_PROGRESS_MARKER } from "../services/adt-import/marker.js"
import { getBook } from "../services/book-service.js"
import { errorHandler } from "../middleware/error-handler.js"
import { bookWriterMiddleware } from "../middleware/book-writer.js"
import { Hono } from "hono"
// The PDFs are built by the pdf package's test fixture: a locked PDF cannot be told from its bytes.
import { createEncryptedPdf, createPlainPdf } from "../../../../packages/pdf/src/__tests__/source-document-pdf.fixture.js"

const mockEventBus = createBookEventBus()
const mockDecisions = createPageErrorDecisions(mockEventBus)

let tmpDir: string
let globalConfigPath: string

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "adt-books-route-"))
  // Isolated global config: routes must never fall back to the repo's live
  // config.yaml, which the Studio rewrites when users change settings.
  globalConfigPath = path.join(tmpDir, "global-config.yaml")
  fs.writeFileSync(globalConfigPath, "structure_types: {}\nrole_types: {}\n")
})

afterEach(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true })
  fs.rmSync(`${tmpDir}-web-assets`, { recursive: true, force: true })
}, 60_000)

function createTestBook(label: string): void {
  const bookDir = path.join(tmpDir, label)
  fs.mkdirSync(bookDir, { recursive: true })
  fs.mkdirSync(path.join(bookDir, "images"), { recursive: true })
  const db = openBookDb(path.join(bookDir, `${label}.db`))
  db.run(
    "INSERT INTO node_data (node, item_id, version, data) VALUES (?, ?, ?, ?)",
    [
      "metadata",
      "book",
      1,
      JSON.stringify({
        title: "Test Book",
        authors: ["Author"],
        publisher: null,
        language_code: "en",
        cover_page_number: 1,
        reasoning: "test",
      }),
    ]
  )
  db.close()
  fs.writeFileSync(path.join(bookDir, `${label}.pdf`), "fake pdf")
}

function createLegacySchemaBook(label: string): void {
  const bookDir = path.join(tmpDir, label)
  fs.mkdirSync(bookDir, { recursive: true })
  const db = openBookDb(path.join(bookDir, `${label}.db`))
  db.run("UPDATE schema_version SET version = ? WHERE id = 1", [
    1,
  ])
  db.close()
  fs.writeFileSync(path.join(bookDir, `${label}.pdf`), "fake pdf")
}

describe("GET /books", () => {
  it("returns empty array when no books", async () => {
    const app = createBookRoutes(tmpDir)
    const res = await app.request("/books")
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual([])
  })

  it("returns list of books", async () => {
    createTestBook("my-book")
    const app = createBookRoutes(tmpDir)
    const res = await app.request("/books")
    expect(res.status).toBe(200)
    const books = await res.json()
    expect(books).toHaveLength(1)
    expect(books[0].label).toBe("my-book")
    expect(books[0].title).toBe("Test Book")
  })

  it("includes legacy schema books as needs rebuild instead of failing", async () => {
    createLegacySchemaBook("old-book")
    const app = createBookRoutes(tmpDir)
    const res = await app.request("/books")
    expect(res.status).toBe(200)
    const books = await res.json()
    expect(books).toHaveLength(1)
    expect(books[0].label).toBe("old-book")
    expect(books[0].needsRebuild).toBe(true)
  })
})

describe("GET /books/:label", () => {
  it("returns book detail", async () => {
    createTestBook("detail")
    const app = createBookRoutes(tmpDir)
    const res = await app.request("/books/detail")
    expect(res.status).toBe(200)
    const book = await res.json()
    expect(book.label).toBe("detail")
    expect(book.metadata).toBeTruthy()
  })

  it("returns 404 for missing book", async () => {
    const app = createBookRoutes(tmpDir)
    const res = await app.request("/books/missing")
    expect(res.status).toBe(404)
  })

  it("returns 400 for invalid label", async () => {
    const app = createBookRoutes(tmpDir)
    const res = await app.request("/books/-bad")
    expect(res.status).toBe(400)
  })

  it("returns legacy schema books as needs rebuild", async () => {
    createLegacySchemaBook("old-book")
    const app = createBookRoutes(tmpDir)
    const res = await app.request("/books/old-book")
    expect(res.status).toBe(200)
    const book = await res.json()
    expect(book.needsRebuild).toBe(true)
    expect(book.rebuildReason).toContain("older storage schema")
  })
})

describe("GET /books/:label/source-pdf/info", () => {
  const app = () => new Hono().onError(errorHandler).route("/", createBookRoutes(tmpDir))

  it("returns the page count", async () => {
    createTestBook("plain")
    fs.writeFileSync(path.join(tmpDir, "plain", "plain.pdf"), createPlainPdf())
    const res = await app().request("/books/plain/source-pdf/info")
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ pageCount: 2 })
  })

  it("AC-10: answers 409 with the code for a PDF that needs a password, not 500", async () => {
    createTestBook("locked")
    fs.writeFileSync(path.join(tmpDir, "locked", "locked.pdf"), createEncryptedPdf({ userPassword: "secret" }))
    const res = await app().request("/books/locked/source-pdf/info")
    expect(res.status).toBe(409)
    expect(await res.json()).toMatchObject({ code: "EXTRACTION_PASSWORD_REQUIRED" })
  })

  it("still answers 500 for a file that is not a PDF", async () => {
    createTestBook("broken")
    const res = await app().request("/books/broken/source-pdf/info")
    expect(res.status).toBe(500)
  })
})

describe("POST /books", () => {
  it("creates a book with PDF upload", async () => {
    const app = createBookRoutes(tmpDir)
    const formData = new FormData()
    formData.append("label", "new-book")
    formData.append(
      "pdf",
      new Blob(["%PDF-1.0 fake"], { type: "application/pdf" }),
      "test.pdf"
    )

    const res = await app.request("/books", {
      method: "POST",
      body: formData,
    })
    expect(res.status).toBe(201)
    const book = await res.json()
    expect(book.label).toBe("new-book")
    expect(book.hasSourcePdf).toBe(true)

    expect(
      fs.existsSync(path.join(tmpDir, "new-book", "new-book.pdf"))
    ).toBe(true)
  })

  it("still creates the book when the setup recommendation can't be attached, with a warning", async () => {
    const app = createBookRoutes(tmpDir)
    const formData = new FormData()
    formData.append("label", "auto-book")
    formData.append("pdf", new Blob(["%PDF-1.0 fake"], { type: "application/pdf" }), "test.pdf")
    formData.append("setupRecommendationId", "expired-or-unknown")

    const res = await app.request("/books", { method: "POST", body: formData })
    expect(res.status).toBe(201)
    const book = await res.json()
    expect(book.label).toBe("auto-book")
    expect(book.setupRecommendationWarning).toMatchObject({ reason: "expired", message: expect.stringMatching(/expired/) })
    expect(fs.existsSync(path.join(tmpDir, "auto-book", "setup-recommendation.json"))).toBe(false)
  })

  it("creates a book with config overrides", async () => {
    const app = createBookRoutes(tmpDir)
    const formData = new FormData()
    formData.append("label", "configured")
    formData.append(
      "pdf",
      new Blob(["%PDF-1.0"], { type: "application/pdf" }),
      "test.pdf"
    )
    formData.append(
      "config",
      JSON.stringify({ concurrency: 4 })
    )

    const res = await app.request("/books", {
      method: "POST",
      body: formData,
    })
    expect(res.status).toBe(201)
    expect(
      fs.existsSync(path.join(tmpDir, "configured", "config.yaml"))
    ).toBe(true)
  })

  it("returns 400 when label is missing", async () => {
    const app = createBookRoutes(tmpDir)
    const formData = new FormData()
    formData.append(
      "pdf",
      new Blob(["fake"], { type: "application/pdf" }),
      "test.pdf"
    )

    const res = await app.request("/books", {
      method: "POST",
      body: formData,
    })
    expect(res.status).toBe(400)
  })

  it("returns 400 when pdf is missing", async () => {
    const app = createBookRoutes(tmpDir)
    const formData = new FormData()
    formData.append("label", "no-pdf")

    const res = await app.request("/books", {
      method: "POST",
      body: formData,
    })
    expect(res.status).toBe(400)
  })

  it("returns 409 for duplicate label", async () => {
    createTestBook("duplicate")
    const app = createBookRoutes(tmpDir)
    const formData = new FormData()
    formData.append("label", "duplicate")
    formData.append(
      "pdf",
      new Blob(["fake"], { type: "application/pdf" }),
      "test.pdf"
    )

    const res = await app.request("/books", {
      method: "POST",
      body: formData,
    })
    expect(res.status).toBe(409)
  })
})

describe("DELETE /books/:label", () => {
  it("deletes a book", async () => {
    createTestBook("to-delete")
    const app = createBookRoutes(tmpDir)
    const res = await app.request("/books/to-delete", { method: "DELETE" })
    expect(res.status).toBe(200)
    expect(fs.existsSync(path.join(tmpDir, "to-delete"))).toBe(false)
  })

  it("returns 404 for missing book", async () => {
    const app = createBookRoutes(tmpDir)
    const res = await app.request("/books/ghost", { method: "DELETE" })
    expect(res.status).toBe(404)
  })
})

describe("GET /books/:label/config", () => {
  it("AC-3: opening a book under Sol preserves saved selections, IDs, edits, versions and completions", async () => {
    const label = "sol-upgrade"
    createTestBook(label)
    fs.writeFileSync(globalConfigPath, 'structure_types: {}\nrole_types: {}\ndefault_model: "openai:gpt-6.1-sol"\n')
    const configPath = path.join(tmpDir, label, "config.yaml")
    const savedConfig = 'default_model: "openai:gpt-5.4"\npage_sectioning:\n  model: "anthropic:claude-sonnet-4-6"\nagents:\n  model: "openai:gpt-5.5"\n'
    fs.writeFileSync(configPath, savedConfig)
    const seed = createBookStorage(label, tmpDir)
    seed.putNodeData("page-sectioning", "pg001", { sections: [{ section_id: "pg001_s001", text: "Original" }] })
    seed.putNodeData("page-sectioning", "pg001", { sections: [{ section_id: "pg001_s001", text: "User edit" }] })
    seed.putNodeData("web-rendering", "pg001", { html: '<p data-id="pg001_s001">User edit</p>' })
    seed.markStepCompleted("page-sectioning")
    seed.markStepCompleted("web-rendering")
    const snapshot = { versions: seed.getAllNodeVersions("page-sectioning", "pg001"), rendering: seed.getLatestNodeData("web-rendering", "pg001"), runs: seed.getStepRuns(), fingerprint: seed.getNodeVersionFingerprint() }
    seed.close()
    const routes = createBookRoutes(tmpDir, undefined, globalConfigPath)
    expect((await routes.request(`/books/${label}`)).status).toBe(200)
    const readConfig = await routes.request(`/books/${label}/config`)
    expect(readConfig.status).toBe(200)
    expect((await readConfig.json()).config).toMatchObject({ default_model: "openai:gpt-5.4", page_sectioning: { model: "anthropic:claude-sonnet-4-6" }, agents: { model: "openai:gpt-5.5" } })
    const reloaded = createBookStorage(label, tmpDir)
    try {
      expect({ versions: reloaded.getAllNodeVersions("page-sectioning", "pg001"), rendering: reloaded.getLatestNodeData("web-rendering", "pg001"), runs: reloaded.getStepRuns(), fingerprint: reloaded.getNodeVersionFingerprint() }).toEqual(snapshot)
      expect(fs.readFileSync(configPath, "utf8")).toBe(savedConfig)
    } finally { reloaded.close() }
  })

  it("returns empty config when no overrides exist", async () => {
    createTestBook("config-test")
    const app = createBookRoutes(tmpDir)
    const res = await app.request("/books/config-test/config")
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body).toEqual({ config: {} })
  })

  it("returns config overrides when they exist", async () => {
    createTestBook("config-has")
    fs.writeFileSync(
      path.join(tmpDir, "config-has", "config.yaml"),
      "concurrency: 4\n"
    )
    const app = createBookRoutes(tmpDir)
    const res = await app.request("/books/config-has/config")
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.config).toEqual({ concurrency: 4 })
  })

  it("returns 404 for missing book", async () => {
    const app = createBookRoutes(tmpDir)
    const res = await app.request("/books/ghost/config")
    expect(res.status).toBe(404)
  })

  it("returns 400 for invalid label", async () => {
    const app = createBookRoutes(tmpDir)
    const res = await app.request("/books/-bad/config")
    expect(res.status).toBe(400)
  })
})

describe("PUT /books/:label/config", () => {
  it("acknowledges effective settings before the next save, including inherited clears and map deletions", async () => {
    createTestBook("receipt")
    fs.writeFileSync(globalConfigPath, "toc_generation:\n  model: openai:gpt-4o-mini\n  max_retries: 3\nsection_types:\n  keep: Keep\n  remove: Remove\nstructure_types: {}\nrole_types: {}\n")
    const app = createBookRoutes(tmpDir, undefined, globalConfigPath).route("/", createDebugRoutes(tmpDir, tmpDir, globalConfigPath))
    const save = (config: Record<string, unknown>) => app.request("/books/receipt/config", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ config, includeEffectiveConfig: true }) })
    const first = await save({ toc_generation: { max_retries: 4 }, section_types: { remove: null, added: "New" } })
    expect(first.status).toBe(200)
    const receipt = await first.json()
    expect(receipt.config).toEqual({ toc_generation: { max_retries: 4 }, section_types: { remove: null, added: "New" } })
    expect(receipt.activeConfig.merged.toc_generation).toMatchObject({ model: "openai:gpt-4o-mini", max_retries: 4 })
    expect(receipt.activeConfig.merged.section_types).toEqual({ keep: "Keep", added: "New" })
    expect(receipt.activeConfig.hasBookOverride).toBe(true)
    const second = await save({ ...receipt.config, toc_generation: { ...receipt.activeConfig.merged.toc_generation, model: "openai:gpt-4o" } })
    expect(second.status).toBe(200)
    expect((await second.json()).activeConfig.merged.toc_generation).toMatchObject({ model: "openai:gpt-4o", max_retries: 4 })
    const before = fs.readFileSync(path.join(tmpDir, "receipt/config.yaml"), "utf8")
    const invalid = await save({ toc_generation: { max_retries: -1 } })
    expect(invalid.status).toBe(400)
    expect(fs.readFileSync(path.join(tmpDir, "receipt/config.yaml"), "utf8")).toBe(before)
    const cleared = await save({})
    expect(cleared.status).toBe(200)
    expect((await cleared.json()).activeConfig).toMatchObject({ hasBookOverride: false, merged: { toc_generation: { max_retries: 3 } } })
    expect((await (await app.request("/books/receipt/debug/config")).json()).hasBookOverride).toBe(false)
    expect((await (await app.request("/books/receipt/config")).json()).config).toEqual({})
  })

  it("returns an effective config that follows the book's default LLM for shipped task pins", async () => {
    createTestBook("pins")
    fs.writeFileSync(globalConfigPath, 'structure_types: {}\nrole_types: {}\ndefault_model: "anthropic:claude-sonnet-4-5"\npage_sectioning:\n  model: "openai:gpt-6.1-sol"\n  reasoning_effort: medium\n')
    const app = createBookRoutes(tmpDir, undefined, globalConfigPath)
    const save = async (config: Record<string, unknown>) => (await app.request("/books/pins/config", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ config, includeEffectiveConfig: true }) })).json()
    const onClaude = await save({ concurrency: 4 })
    expect(onClaude.activeConfig.merged.page_sectioning.model).toBeUndefined()
    expect(onClaude.activeConfig.merged.page_sectioning.reasoning_effort).toBeUndefined()
    const onOpenAi = await save({ default_model: "openai:gpt-6-luna" })
    expect(onOpenAi.activeConfig.merged.page_sectioning).toMatchObject({ model: "openai:gpt-6.1-sol", reasoning_effort: "medium" })
  })

  it("writes config overrides and returns them", async () => {
    createTestBook("put-config")
    const app = createBookRoutes(tmpDir)
    const res = await app.request("/books/put-config/config", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ config: { concurrency: 8 } }),
    })
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.config).toEqual({ concurrency: 8 })

    expect(
      fs.existsSync(path.join(tmpDir, "put-config", "config.yaml"))
    ).toBe(true)
  })

  it("validates and normalizes book-level model overrides", async () => {
    createTestBook("model-overrides")
    const app = createBookRoutes(tmpDir)
    const res = await app.request("/books/model-overrides/config", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        config: {
          default_model: " Anthropic:Claude-Sonnet-4-6 ",
          default_image_generation_model: " OpenAI:DALL-E-3 ",
          default_speech_generation_model: " TTS-1-HD ",
        },
      }),
    })

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      config: {
        default_model: "anthropic:Claude-Sonnet-4-6",
        default_image_generation_model: "openai:DALL-E-3",
        default_speech_generation_model: "tts-1-hd",
      },
    })
  })

  it("rejects invalid book-level model overrides", async () => {
    createTestBook("invalid-model-overrides")
    const app = createBookRoutes(tmpDir)
    const res = await app.request("/books/invalid-model-overrides/config", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        config: {
          default_model: "../invalid",
          default_image_generation_model: "gpt-image-2",
          default_speech_generation_model: "../invalid",
        },
      }),
    })

    expect(res.status).toBe(400)
  })

  it("persists image meaningfulness settings", async () => {
    createTestBook("meaningful-config")
    const app = createBookRoutes(tmpDir)
    const res = await app.request("/books/meaningful-config/config", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        config: {
          image_filters: {
            min_side: 100,
            max_side: 5000,
            min_stddev: 2,
            meaningfulness: false,
          },
          image_meaningfulness: {
            prompt: "image_meaningfulness",
            model: "openai:gpt-5.4",
          },
        },
      }),
    })
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.config.image_filters).toEqual({
      min_side: 100,
      max_side: 5000,
      min_stddev: 2,
      meaningfulness: false,
    })
    expect(body.config.image_meaningfulness).toEqual({
      prompt: "image_meaningfulness",
      model: "openai:gpt-5.4",
    })
  })

  it("removes config file when empty overrides", async () => {
    createTestBook("clear-config")
    fs.writeFileSync(
      path.join(tmpDir, "clear-config", "config.yaml"),
      "concurrency: 4\n"
    )
    const app = createBookRoutes(tmpDir)
    const res = await app.request("/books/clear-config/config", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ config: {} }),
    })
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.config).toEqual({})
  })

  it("returns 404 for missing book", async () => {
    const app = createBookRoutes(tmpDir)
    const res = await app.request("/books/ghost/config", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ config: { concurrency: 2 } }),
    })
    expect(res.status).toBe(404)
  })

  it("returns 400 for invalid label", async () => {
    const app = createBookRoutes(tmpDir)
    const res = await app.request("/books/-bad/config", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ config: {} }),
    })
    expect(res.status).toBe(400)
  })

  it("returns 400 when config is missing from body", async () => {
    createTestBook("no-body")
    const app = createBookRoutes(tmpDir)
    const res = await app.request("/books/no-body/config", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    })
    expect(res.status).toBe(400)
  })
})

describe("PUT /books/:label/metadata", () => {
  function seedDownstream(label: string, languageCode?: string): void {
    const storage = createBookStorage(label, tmpDir)
    try {
      if (languageCode) {
        storage.putNodeData("metadata", "book", {
          title: "Test Book",
          authors: ["Author"],
          publisher: null,
          language_code: languageCode,
          cover_page_number: 1,
          reasoning: "test",
        })
      }
      // A language change keeps saved work; source generators need review.
      storage.putNodeData("page-sectioning", "pg001", { sections: [] })
      storage.putNodeData("easy-read", "book", { blocks: [] })
      storage.putNodeData("quiz-generation", "book", { quizzes: [] })
      // book-summary (Extract stage) is written in the book's language and only
      // changes only when explicitly regenerated.
      storage.putNodeData("book-summary", "book", { summary: "x" })
      storage.markStepCompleted("page-sectioning")
      storage.markStepCompleted("translation")
      storage.markStepCompleted("easy-read")
      storage.markStepCompleted("quiz-generation")
      storage.markStepCompleted("book-summary")
      storage.markStepCompleted("package-web")
    } finally {
      storage.close()
    }
  }

  function readMetadata(label: string) {
    const storage = createBookStorage(label, tmpDir)
    try {
      return storage.getLatestNodeData("metadata", "book")
    } finally {
      storage.close()
    }
  }

  function readState(label: string) {
    const storage = createBookStorage(label, tmpDir)
    try {
      const steps = new Map(storage.getStepRuns().map((r) => [r.step, r.status]))
      return {
        steps,
        easyRead: storage.getLatestNodeData("easy-read", "book"),
        quiz: storage.getLatestNodeData("quiz-generation", "book"),
        sectioning: storage.getLatestNodeData("page-sectioning", "pg001"),
        bookSummary: storage.getLatestNodeData("book-summary", "book"),
      }
    } finally {
      storage.close()
    }
  }

  it("updates bibliographic fields without cascading to LLM stages", async () => {
    createTestBook("meta-biblio")
    seedDownstream("meta-biblio")
    const app = createBookRoutes(tmpDir, undefined, globalConfigPath)
    const res = await app.request("/books/meta-biblio/metadata", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "Edited Title",
        authors: ["New Author"],
        publisher: "New Publisher",
        language_code: "en",
      }),
    })
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.languageChanged).toBe(false)
    expect(body.version).toBe(2)

    const stored = readMetadata("meta-biblio")
    expect(stored?.data).toMatchObject({
      title: "Edited Title",
      authors: ["New Author"],
      publisher: "New Publisher",
    })

    const state = readState("meta-biblio")
    // Bibliographic edits only refresh packaging.
    expect(state.steps.has("package-web")).toBe(false)
    expect(state.steps.get("easy-read")).toBe("done")
    expect(state.steps.get("translation")).toBe("done")
    expect(state.easyRead).not.toBeNull()
    expect(state.quiz).not.toBeNull()
  })

  it("marks retained generators for review after a base-language change without resetting catalog attempts", async () => {
    createTestBook("meta-lang") // seeded language "en"
    seedDownstream("meta-lang")
    const app = createBookRoutes(tmpDir, undefined, globalConfigPath)
    const res = await app.request("/books/meta-lang/metadata", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "Test Book",
        authors: ["Author"],
        publisher: null,
        language_code: "fr",
      }),
    })
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.languageChanged).toBe(true)
    // Describes the change; saving must not trigger summary regeneration.
    expect(body.baseLanguageChanged).toBe(true)

    const stored = readMetadata("meta-lang")
    expect((stored?.data as { language_code: string }).language_code).toBe("fr")

    const state = readState("meta-lang")
    // All saved output survives; generator warnings are separate metadata.
    expect(state.easyRead).toMatchObject({ version: 1, data: { blocks: [] } })
    expect(state.quiz).toMatchObject({ version: 1, data: { quizzes: [] } })
    expect(state.steps.get("easy-read")).toBe("done")
    expect(state.steps.has("quiz-generation")).toBe(false)
    // ...but the book summary is NOT cleared here — it stays visible and is
    // refreshed only on an explicit run, so Extract is not reset.
    expect(state.bookSummary).not.toBeNull()
    expect(state.steps.get("book-summary")).toBe("done")
    // ...and Sectioning (page structure + in-place translation) survives.
    expect(state.sectioning).not.toBeNull()
    expect(state.steps.get("page-sectioning")).toBe("done")
    expect(state.steps.get("translation")).toBe("done")
  })

  it("keeps the book summary on a locale-only refinement (es -> es-UY)", async () => {
    createTestBook("meta-locale")
    seedDownstream("meta-locale", "es") // start from base Spanish
    const app = createBookRoutes(tmpDir, undefined, globalConfigPath)
    const res = await app.request("/books/meta-locale/metadata", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "Test Book",
        authors: ["Author"],
        publisher: null,
        language_code: "es-uy",
      }),
    })
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.languageChanged).toBe(true)
    // Same base language; summary regeneration remains an explicit action.
    expect(body.baseLanguageChanged).toBe(false)

    const stored = readMetadata("meta-locale")
    // Normalized to BCP-47 dash form with uppercase region.
    expect((stored?.data as { language_code: string }).language_code).toBe("es-UY")

    const state = readState("meta-locale")
    // Retained outputs can be reviewed against the changed locale.
    expect(state.easyRead).toMatchObject({ version: 1, data: { blocks: [] } })
    expect(state.steps.get("easy-read")).toBe("done")
    // ...but the book summary stays — same base language (Spanish).
    expect(state.bookSummary).not.toBeNull()
    expect(state.steps.get("book-summary")).toBe("done")
    expect(state.sectioning).not.toBeNull()
  })

  it("retains current generators, manual captions and translated image bytes through a language change", async () => {
    createTestBook("meta-retained")
    const storage = createBookStorage("meta-retained", tmpDir)
    storage.putExtractedPage({ pageId: "pg001", pageNumber: 1, text: "Text", pageImage: {
      imageId: "pg001_page", buffer: Buffer.from("page"), format: "png", hash: "page", width: 1, height: 1,
    }, images: [] })
    const generators = ["quiz-generation", "glossary", "toc-generation"] as const
    for (const node of generators) storage.putNodeData(node, "book", { retained: "authored" })
    storage.putNodeData("image-captioning", "pg001", { captions: [{ imageId: "pg001_im001", caption: "Hand edited", source: "manual", reasoning: "" }] })
    storage.markStepCompleted("image-captioning")
    const imageId = storage.putTranslatedImage({ sourceImageId: "pg001_im001", pageId: "pg001", languageCode: "fr", buffer: Buffer.from("retained-image"), width: 1, height: 1 })
    const image = storage.getImageMeta(imageId)!
    const manifest = storage.getLatestNodeData("image-translation", imageId)
    const caption = storage.getLatestNodeData("image-captioning", "pg001")
    storage.close()

    const app = createBookRoutes(tmpDir, undefined, globalConfigPath)
    const response = await app.request("/books/meta-retained/metadata", {
      method: "PUT", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: "Test Book", authors: ["Author"], publisher: null, language_code: "de" }),
    })
    expect(response.status).toBe(200)
    // Reopen real SQLite; saved content and physical images remain usable,
    // without appending null versions or resetting catalog attempt history.
    const reopened = createBookStorage("meta-retained", tmpDir)
    try {
      for (const node of generators) {
        expect(reopened.getLatestNodeData(node, "book")).toMatchObject({ version: 1, data: { retained: "authored" } })
        expect(reopened.getAllNodeVersions(node, "book")).toHaveLength(1)
      }
      expect(getSourceGenerationUpdates(reopened)).toEqual([...generators])
      expect(reopened.getLatestNodeData("image-captioning", "pg001")).toEqual(caption)
      expect(reopened.getStepRuns().find(run => run.step === "image-captioning")?.status).toBe("done")
      expect(reopened.getImageMeta(imageId)).toEqual(image)
      expect(reopened.getLatestNodeData("image-translation", imageId)).toEqual(manifest)
      expect(fs.readFileSync(path.join(reopened.bookDir, image.relativePath))).toEqual(Buffer.from("retained-image"))
      keepSourceGeneration(reopened, "glossary")
      expect(getSourceGenerationUpdates(reopened)).not.toContain("glossary")
      expect(reopened.getAllNodeVersions("glossary", "book")).toHaveLength(1)
    } finally { reopened.close() }
  })

  it.each(["global", "book"])("does not warn when the %s editing-language override keeps actual inputs unchanged", async (scope) => {
    createTestBook("meta-override")
    seedDownstream("meta-override")
    const overridePath = scope === "global" ? globalConfigPath : path.join(tmpDir, "meta-override", "config.yaml")
    fs.writeFileSync(overridePath, "structure_types: {}\nrole_types: {}\nediting_language: fr\n")
    const app = createBookRoutes(tmpDir, undefined, globalConfigPath)
    const response = await app.request("/books/meta-override/metadata", {
      method: "PUT", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: "Test Book", authors: ["Author"], publisher: null, language_code: "de" }),
    })
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ languageChanged: true, baseLanguageChanged: true })
    const storage = createBookStorage("meta-override", tmpDir)
    try {
      expect(getSourceGenerationUpdates(storage)).toEqual([])
      expect(storage.getStepRuns().find(run => run.step === "quiz-generation")?.status).toBe("done")
      expect(storage.getLatestNodeData("quiz-generation", "book")?.version).toBe(1)
      expect(storage.getStepRuns().find(run => run.step === "package-web")).toBeUndefined()
    } finally { storage.close() }
  })

  it("keeps generator attempts when clearing English metadata still resolves to default English", async () => {
    createTestBook("meta-default")
    seedDownstream("meta-default")
    const response = await createBookRoutes(tmpDir, undefined, globalConfigPath).request("/books/meta-default/metadata", {
      method: "PUT", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: "Test Book", authors: ["Author"], publisher: null, language_code: null }),
    })
    expect(response.status).toBe(200)
    const storage = createBookStorage("meta-default", tmpDir)
    try {
      expect(getSourceGenerationUpdates(storage)).toEqual([])
      expect(storage.getStepRuns().find(run => run.step === "quiz-generation")?.status).toBe("done")
    } finally { storage.close() }
  })

  it("preserves cover_page_number and reasoning when the client omits them", async () => {
    createTestBook("meta-preserve")
    const app = createBookRoutes(tmpDir, undefined, globalConfigPath)
    const res = await app.request("/books/meta-preserve/metadata", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "Only Title Changed",
        authors: ["Author"],
        publisher: null,
        language_code: "en",
      }),
    })
    expect(res.status).toBe(200)

    const stored = readMetadata("meta-preserve")
    expect(stored?.data).toMatchObject({
      title: "Only Title Changed",
      cover_page_number: 1,
      reasoning: "test",
    })
  })

  it("returns 404 when the book has no metadata to edit", async () => {
    const storage = createBookStorage("meta-empty", tmpDir)
    storage.close()
    const app = createBookRoutes(tmpDir, undefined, globalConfigPath)
    const res = await app.request("/books/meta-empty/metadata", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: "x", authors: [], publisher: null, language_code: "en" }),
    })
    expect(res.status).toBe(404)
  })

  it("returns 400 for invalid label", async () => {
    const app = createBookRoutes(tmpDir, undefined, globalConfigPath)
    const res = await app.request("/books/-bad/metadata", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: "x", authors: [], publisher: null, language_code: "en" }),
    })
    expect(res.status).toBe(400)
  })
})

function addPagesAndRenderings(label: string, count: number): void {
  const storage = createBookStorage(label, tmpDir)
  try {
    for (let i = 1; i <= count; i++) {
      const pageId = `${label}_p${i}`
      storage.putExtractedPage({
        pageId,
        pageNumber: i,
        text: `Page ${i}`,
        pageImage: {
          imageId: `${pageId}_page`,
          buffer: Buffer.from("fake-png"),
          format: "png",
          hash: `hash${i}`,
          width: 800,
          height: 600,
        },
        images: [],
      })
      storage.putNodeData("page-sectioning", pageId, { reasoning: "fixture", sections: [{
        sectionId: `${pageId}_sec001`, sectionType: "text", pageNumber: i,
        backgroundColor: "white", textColor: "black", isPruned: false, nodes: [],
      }] })
      storage.putNodeData("web-rendering", pageId, {
        sections: [{ sectionId: `${pageId}_sec001`, sectionIndex: 0, sectionType: "text", reasoning: "fixture", html: `<section data-section-id="${pageId}_sec001"><p>Rendered page ${i}</p></section>` }],
      })
    }
  } finally {
    storage.close()
  }
}

function addExtractPages(label: string, count: number): void {
  const storage = createBookStorage(label, tmpDir)
  try {
    for (let i = 1; i <= count; i++) {
      const pageId = `${label}_p${i}`
      storage.putExtractedPage({
        pageId,
        pageNumber: i,
        text: `Page ${i}`,
        pageImage: {
          imageId: `${pageId}_page`,
          buffer: Buffer.from("fake-png"),
          format: "png",
          hash: `hash${i}`,
          width: 800,
          height: 600,
        },
        images: [],
      })
    }
  } finally {
    storage.close()
  }
}

function addExtractNodes(label: string, count: number, includeSummary = true): void {
  const storage = createBookStorage(label, tmpDir)
  try {
    for (let i = 1; i <= count; i++) {
      const pageId = `${label}_p${i}`
      storage.putNodeData("image-filtering", pageId, { images: [] })
    }
    if (includeSummary) {
      storage.putNodeData("book-summary", "book", { summary: "Test summary" })
    }
  } finally {
    storage.close()
  }
}

describe("POST /books/:label/stages/run", () => {
  it("starts without an API key when the default model's provider is keyless and preserves page sectioning data for storyboard reruns", async () => {
    const label = "render-only-route"
    createTestBook(label)
    fs.writeFileSync(
      path.join(tmpDir, label, "config.yaml"),
      'default_model: "ollama:llama3"\n',
    )
    const storage = createBookStorage(label, tmpDir)
    try {
      storage.putNodeData("page-sectioning", "pg001", {
        reasoning: "existing",
        sections: [],
      })
      storage.putNodeData("web-rendering", "pg001", {
        sections: [{ sectionIndex: 0, sectionType: "content", reasoning: "", html: "<p>x</p>" }],
      })
      storage.markStepCompleted("page-sectioning")
      storage.markStepCompleted("web-rendering")
    } finally {
      storage.close()
    }

    let receivedOptions: StageRunOptions | undefined
    const stageService: StageService = {
      getStatus: () => ({ active: null, queue: [] }),
      getQueuedStages: () => [],

      startStageRun: (_label, options) => {
        options.beforeRun?.()
        receivedOptions = options
        return { status: "started" as const, id: "run-1" }
      },
    }

    writeSectioningLifecycle(path.join(tmpDir, label), "dynamic", true)
    const app = createStageRoutes(stageService, mockEventBus, mockDecisions, tmpDir, "", "", globalConfigPath)
    const res = await app.request(`/books/${label}/stages/run`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        fromStage: "storyboard",
        toStage: "storyboard",
        renderOnly: true,
      }),
    })

    expect(res.status).toBe(200)
    expect(receivedOptions?.renderOnly).toBe(true)
    expect(receivedOptions?.credentials).toEqual({})

    const verifyStorage = createBookStorage(label, tmpDir)
    try {
      expect(verifyStorage.getLatestNodeData("page-sectioning", "pg001")).not.toBeNull()
      expect(verifyStorage.getLatestNodeData("web-rendering", "pg001")).not.toBeNull()
      const runs = new Map(verifyStorage.getStepRuns().map((r) => [r.step, r.status]))
      expect(runs.get("page-sectioning")).toBe("done")
      expect(runs.get("web-rendering")).toBe("done")
    } finally {
      verifyStorage.close()
    }
  })

  it("rejects a keyless run for a credentialed default model before clearing any data", async () => {
    const label = "missing-credential-run"
    createTestBook(label)
    fs.writeFileSync(
      path.join(tmpDir, label, "config.yaml"),
      'default_model: "openai:gpt-4o"\n',
    )
    const storage = createBookStorage(label, tmpDir)
    try {
      storage.putNodeData("web-rendering", "pg001", {
        sections: [{ sectionIndex: 0, sectionType: "content", reasoning: "", html: "<p>x</p>" }],
      })
      storage.markStepCompleted("web-rendering")
    } finally {
      storage.close()
    }

    const savedKey = process.env.OPENAI_API_KEY
    delete process.env.OPENAI_API_KEY
    try {
      let started = false
      const stageService: StageService = {
        getStatus: () => ({ active: null, queue: [] }),
        getQueuedStages: () => [],

        startStageRun: () => {
          started = true
          return { status: "started" as const, id: "run-reject" }
        },
      }

      const app = createStageRoutes(stageService, mockEventBus, mockDecisions, tmpDir, "", "", globalConfigPath)
      app.onError(errorHandler)
      const res = await app.request(`/books/${label}/stages/run`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fromStage: "storyboard", toStage: "storyboard" }),
      })

      expect(res.status).toBe(400)
      const body = await res.json()
      expect(body.code).toBe("missing-credential")
      expect(started).toBe(false)

      const verifyStorage = createBookStorage(label, tmpDir)
      try {
        expect(verifyStorage.getLatestNodeData("web-rendering", "pg001")).not.toBeNull()
        const runs = new Map(verifyStorage.getStepRuns().map((r) => [r.step, r.status]))
        expect(runs.get("web-rendering")).toBe("done")
      } finally {
        verifyStorage.close()
      }
    } finally {
      if (savedKey !== undefined) process.env.OPENAI_API_KEY = savedKey
    }
  })

  it("rejects a run whose per-step model override lacks credentials before clearing any data", async () => {
    const label = "override-credential-run"
    createTestBook(label)
    fs.writeFileSync(
      path.join(tmpDir, label, "config.yaml"),
      'default_model: "ollama:llama3"\ntranslation:\n  model: "openai:gpt-4o"\n',
    )
    const storage = createBookStorage(label, tmpDir)
    try {
      storage.putNodeData("page-sectioning", "pg001", {
        reasoning: "existing",
        sections: [],
      })
      storage.markStepCompleted("page-sectioning")
    } finally {
      storage.close()
    }

    const savedKey = process.env.OPENAI_API_KEY
    delete process.env.OPENAI_API_KEY
    try {
      let started = false
      const stageService: StageService = {
        getStatus: () => ({ active: null, queue: [] }),
        getQueuedStages: () => [],

        startStageRun: () => {
          started = true
          return { status: "started" as const, id: "run-override" }
        },
      }

      const app = createStageRoutes(stageService, mockEventBus, mockDecisions, tmpDir, "", "", globalConfigPath)
      app.onError(errorHandler)
      const res = await app.request(`/books/${label}/stages/run`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fromStage: "sectioning", toStage: "sectioning" }),
      })

      expect(res.status).toBe(400)
      const body = await res.json()
      expect(body.code).toBe("missing-credential")
      expect(body.error).toContain("translation.model")
      expect(started).toBe(false)

      const verifyStorage = createBookStorage(label, tmpDir)
      try {
        expect(verifyStorage.getLatestNodeData("page-sectioning", "pg001")).not.toBeNull()
      } finally {
        verifyStorage.close()
      }
    } finally {
      if (savedKey !== undefined) process.env.OPENAI_API_KEY = savedKey
    }
  })

  it("allows a speech-only rerun without the text default's credentials", async () => {
    const label = "speech-only-run"
    createTestBook(label)
    fs.writeFileSync(
      path.join(tmpDir, label, "config.yaml"),
      'default_model: "openai:gpt-4o"\n',
    )

    const savedKey = process.env.OPENAI_API_KEY
    delete process.env.OPENAI_API_KEY
    try {
      let receivedOptions: StageRunOptions | undefined
      const stageService: StageService = {
        getStatus: () => ({ active: null, queue: [] }),
        getQueuedStages: () => [],

        startStageRun: (_label, options) => {
          receivedOptions = options
          return { status: "started" as const, id: "run-speech" }
        },
      }

      const app = createStageRoutes(stageService, mockEventBus, mockDecisions, tmpDir, "", "", globalConfigPath)
      const res = await app.request(`/books/${label}/stages/run`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fromStage: "speech", toStage: "speech" }),
      })

      expect(res.status).toBe(200)
      expect(receivedOptions?.fromStage).toBe("speech")
    } finally {
      if (savedKey !== undefined) process.env.OPENAI_API_KEY = savedKey
    }
  })

  it("passes manifest-declared credentials through to the stage runner options", async () => {
    const label = "gemini-stage-run"
    createTestBook(label)

    let receivedOptions: StageRunOptions | undefined
    const stageService: StageService = {
      getStatus: () => ({ active: null, queue: [] }),
      getQueuedStages: () => [],
      addListener: () => () => {},
      startStageRun: (_label, options) => {
        options.beforeRun?.()
        receivedOptions = options
        return { status: "started" as const, id: "run-2" }
      },
    }

    const app = createStageRoutes(stageService, mockEventBus, mockDecisions, tmpDir, "", "", globalConfigPath)
    const res = await app.request(`/books/${label}/stages/run`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-OpenAI-Key": "sk-test",
        "X-Gemini-API-Key": "gm-test",
        "X-ADT-Provider-Ollama-Base-URL": "http://localhost:11434/v1",
      },
      body: JSON.stringify({
        fromStage: "translate",
        toStage: "speech",
      }),
    })

    expect(res.status).toBe(200)
    expect(receivedOptions?.credentials).toEqual({
      openai: { apiKey: "sk-test" },
      gemini: { apiKey: "gm-test" },
      ollama: { baseUrl: "http://localhost:11434/v1" },
    })
  })

  it("blocks imported source regeneration but allows downstream feature runs", async () => {
    const label = "imported-html-stage-run"
    createTestBook(label)
    fs.writeFileSync(
      path.join(tmpDir, label, ".adt-import-current.json"),
      JSON.stringify({ version: 1, revisionId: "test", importedAt: new Date().toISOString() }),
    )
    let started = false
    const stageService: StageService = {
      getStatus: () => ({ active: null, queue: [] }),
      getQueuedStages: () => [],
      startStageRun: () => {
        started = true
        return { status: "started" as const, id: "unexpected" }
      },
    }
    const app = createStageRoutes(stageService, mockEventBus, mockDecisions, tmpDir, "", "")

    const res = await app.request(`/books/${label}/stages/run`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-OpenAI-Key": "sk-test",
      },
      body: JSON.stringify({ fromStage: "sectioning", toStage: "storyboard" }),
    })

    expect(res.status).toBe(409)
    expect(await res.text()).toContain("imported HTML")
    expect(started).toBe(false)

    const storyboardRes = await app.request(`/books/${label}/stages/run`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-OpenAI-Key": "sk-test",
      },
      body: JSON.stringify({ fromStage: "storyboard", toStage: "storyboard" }),
    })
    expect(storyboardRes.status).toBe(409)
    expect(started).toBe(false)

    const packageRes = await app.request(`/books/${label}/stages/run`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-OpenAI-Key": "sk-test",
      },
      body: JSON.stringify({ fromStage: "speech", toStage: "package" }),
    })
    expect(packageRes.status).toBe(200)
    expect(started).toBe(true)
  })
})

describe("GET /books/:label/step-status", () => {
  const extractStageSteps = [
    "extract",
    "metadata",
    "book-summary",
    "book-outline",
    "image-filtering",
    "image-segmentation",
    "image-cropping",
    "image-meaningfulness",
  ] as const

  function markExtractStageComplete(label: string): void {
    const storage = createBookStorage(label, tmpDir)
    try {
      for (const step of extractStageSteps) {
        storage.markStepCompleted(step)
      }
    } finally {
      storage.close()
    }
  }

  function makeActiveRun(overrides?: Partial<StageRunJob>): StageRunJob {
    return {
      label: "mock-book",
      status: "running",
      fromStage: "extract",
      toStage: "extract",
      ...overrides,
    }
  }

  /** Minimal mock StageService — DB is the source of truth for step/stage state.
   *  Only queuedStages and active run error come from in-memory. */
  function mockStageService(options?: {
    queuedStages?: StageName[]
    active?: StageRunJob | null
  }): StageService {
    return {
      getStatus: () => ({ active: options?.active ?? null, queue: [] }),
      getQueuedStages: () => options?.queuedStages ?? [],

      startStageRun: () => ({ status: "started" as const, id: "mock" }),
    }
  }

  it("returns all stages/steps idle when DB is missing and no run state exists", async () => {
    const app = createStageRoutes(mockStageService(), mockEventBus, mockDecisions, tmpDir, "", "", globalConfigPath)
    const res = await app.request("/books/missing-db/step-status")
    expect(res.status).toBe(200)
    const body = await res.json()

    expect(body.stages.extract).toBe("idle")
    expect(body.stages.storyboard).toBe("idle")
    expect(body.stages.package).toBe("idle")
    expect(body.steps.extract).toBe("idle")
    expect(body.steps.metadata).toBe("idle")
    expect(body.steps["package-web"]).toBe("idle")
    expect(body.error).toBeNull()
    expect(body.stepErrors).toBeNull()
    expect(body.stepMessages).toBeNull()
    expect(body.stepWarnings).toBeNull()
  })

  it("returns queued stages from in-memory queue", async () => {
    const app = createStageRoutes(
      mockStageService({ queuedStages: ["extract", "storyboard"] }),
      mockEventBus,
      mockDecisions,
      tmpDir,
      "",
      "",
      globalConfigPath
    )
    const res = await app.request("/books/missing-db-queued/step-status")
    expect(res.status).toBe(200)
    const body = await res.json()

    expect(body.stages.extract).toBe("queued")
    expect(body.stages.storyboard).toBe("queued")
    expect(body.stages.quizzes).toBe("idle")
  })

  it("returns active run error in response", async () => {
    createTestBook("status-error")
    const app = createStageRoutes(
      mockStageService({
        active: makeActiveRun({ status: "failed", error: "pipeline failed" }),
      }),
      mockEventBus,
      mockDecisions,
      tmpDir,
      "",
      "",
      globalConfigPath
    )
    const res = await app.request("/books/status-error/step-status")
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.error).toBe("pipeline failed")
  })

  it("reports stale running steps from a failed active run as errors", async () => {
    createTestBook("failed-running-step")
    const storage = createBookStorage("failed-running-step", tmpDir)
    try {
      storage.markStepStarted("catalog-translation")
    } finally {
      storage.close()
    }

    const app = createStageRoutes(
      mockStageService({
        active: makeActiveRun({
          status: "failed",
          fromStage: "translate",
          toStage: "translate",
          error: "translation failed",
        }),
      }),
      mockEventBus,
      mockDecisions,
      tmpDir,
      "",
      "",
      globalConfigPath
    )

    const res = await app.request("/books/failed-running-step/step-status")
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.stages.translate).toBe("error")
    expect(body.steps["catalog-translation"]).toBe("error")
    expect(body.stepErrors["catalog-translation"]).toBe("translation failed")
  })

  it("does not mark extract complete when only some steps are done", async () => {
    createTestBook("extract-incomplete")
    const storage = createBookStorage("extract-incomplete", tmpDir)
    try {
      storage.markStepCompleted("extract")
      storage.markStepCompleted("metadata")
    } finally {
      storage.close()
    }
    const app = createStageRoutes(mockStageService(), mockEventBus, mockDecisions, tmpDir, "", "", globalConfigPath)

    const res = await app.request("/books/extract-incomplete/step-status")
    expect(res.status).toBe(200)
    const body = await res.json()
    // Extract stage should not be done — only 2 of its steps are complete
    expect(body.stages.extract).not.toBe("done")
    // Individual steps should be marked done
    expect(body.steps.extract).toBe("done")
    expect(body.steps.metadata).toBe("done")
  })

  it("marks extract complete when all extract steps are done", async () => {
    createTestBook("extract-complete")
    markExtractStageComplete("extract-complete")
    const app = createStageRoutes(mockStageService(), mockEventBus, mockDecisions, tmpDir, "", "", globalConfigPath)

    const res = await app.request("/books/extract-complete/step-status")
    expect(res.status).toBe(200)
    const body = await res.json()
    // All extract steps done → stage should be done
    expect(body.stages.extract).toBe("done")
  })

  it("keeps stage queued even when all stage steps are complete in DB", async () => {
    createTestBook("extract-complete-queued")
    markExtractStageComplete("extract-complete-queued")

    const app = createStageRoutes(
      mockStageService({ queuedStages: ["extract"] }),
      mockEventBus,
      mockDecisions,
      tmpDir,
      "",
      "",
      globalConfigPath
    )

    const res = await app.request("/books/extract-complete-queued/step-status")
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.stages.extract).toBe("queued")
  })

  it("shows stage error when a step has error status in DB", async () => {
    createTestBook("step-error-test")
    const storage = createBookStorage("step-error-test", tmpDir)
    try {
      storage.markStepCompleted("extract")
      storage.markStepCompleted("metadata")
      storage.recordStepError("image-filtering", "LLM rate limit exceeded")
    } finally {
      storage.close()
    }
    const app = createStageRoutes(mockStageService(), mockEventBus, mockDecisions, tmpDir, "", "", globalConfigPath)

    const res = await app.request("/books/step-error-test/step-status")
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.stages.extract).toBe("error")
    expect(body.steps["image-filtering"]).toBe("error")
    expect(body.stepErrors["image-filtering"]).toBe("LLM rate limit exceeded")
  })

  it("shows stage running when a step has running status in DB", async () => {
    createTestBook("step-running-test")
    const storage = createBookStorage("step-running-test", tmpDir)
    try {
      storage.markStepCompleted("extract")
      storage.markStepStarted("metadata")
    } finally {
      storage.close()
    }
    const app = createStageRoutes(mockStageService(), mockEventBus, mockDecisions, tmpDir, "", "", globalConfigPath)

    const res = await app.request("/books/step-running-test/step-status")
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.stages.extract).toBe("running")
    expect(body.steps.metadata).toBe("running")
  })

  it("returns step progress messages from DB", async () => {
    createTestBook("step-message-test")
    const storage = createBookStorage("step-message-test", tmpDir)
    try {
      storage.markStepStarted("tts")
      storage.updateStepMessage("tts", "4/12 audio entries")
    } finally {
      storage.close()
    }
    const app = createStageRoutes(mockStageService(), mockEventBus, mockDecisions, tmpDir, "", "", globalConfigPath)

    const res = await app.request("/books/step-message-test/step-status")
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.stages.speech).toBe("running")
    expect(body.steps.tts).toBe("running")
    expect(body.stepMessages.tts).toBe("4/12 audio entries")
  })

  it("AC-25: returns a done step's typed warnings and their source, and none for a running step", async () => {
    createTestBook("step-warning-test")
    const warning = { kind: "pages-unchanged", pages: [{ pageId: "pg002", error: "HTTP 500" }] } as const
    const storage = createBookStorage("step-warning-test", tmpDir)
    try {
      storage.markStepCompleted("image-segmentation", "Completed with 1 page(s) kept…", [warning])
      storage.markStepCompleted("image-filtering")
      storage.markStepStarted("image-cropping")
    } finally {
      storage.close()
    }
    const app = createStageRoutes(mockStageService(), mockEventBus, mockDecisions, tmpDir, "", "", globalConfigPath)

    const body = await (await app.request("/books/step-warning-test/step-status")).json()
    expect(body.stepWarnings).toEqual({ "image-segmentation": [warning] })
    expect(body.stepWarningSources).toEqual({ "image-segmentation": "recorded", "image-filtering": "recorded" })
    expect(body.stepWarningLegacyParts).toBeNull()
  })

  it("AC-27: a step completed by an older app reads as legacy, with only its skip message adapted", async () => {
    createTestBook("legacy-step-test")
    const storage = createBookStorage("legacy-step-test", tmpDir)
    storage.markStepCompleted("image-filtering")
    storage.markStepCompleted("glossary")
    storage.close()
    // develop's markStepCompleted (before SPEC-0021), as an older app runs it.
    const db = openBookDb(path.join(tmpDir, "legacy-step-test", "legacy-step-test.db"))
    try {
      db.run(
        `INSERT INTO step_runs (step, status, completed_at, message) VALUES (?, 'done', ?, ?)
         ON CONFLICT (step) DO UPDATE SET status='done', completed_at=excluded.completed_at, message=excluded.message`,
        ["image-filtering", "2026-11-20T00:00:00.000Z", "Completed — 2 page(s) skipped"],
      )
      db.run(
        `INSERT INTO step_runs (step, status, completed_at) VALUES (?, 'done', ?)
         ON CONFLICT (step) DO UPDATE SET status='done', completed_at=excluded.completed_at`,
        ["glossary", "2026-11-20T00:00:00.000Z"],
      )
    } finally {
      db.close()
    }
    const app = createStageRoutes(mockStageService(), mockEventBus, mockDecisions, tmpDir, "", "", globalConfigPath)

    const body = await (await app.request("/books/legacy-step-test/step-status")).json()
    expect(body.stepWarnings).toEqual({ "image-filtering": [{ kind: "pages-skipped", count: 2 }] })
    expect(body.stepWarningSources).toMatchObject({ "image-filtering": "legacy", glossary: "legacy" })
  })

  it("AC-39: a book in which v0.11.0 completed page-sectioning with unreadable input shows the typed warning", async () => {
    createTestBook("unreadable-upgrade")
    createBookStorage("unreadable-upgrade", tmpDir).close()
    const released = "SECTIONING_INPUT_UNREADABLE: pg004, pg007; total=2"
    // v0.11.0's markStepCompleted and markStepSkipped statements, as that app runs them.
    const db = openBookDb(path.join(tmpDir, "unreadable-upgrade", "unreadable-upgrade.db"))
    try {
      db.run(
        `INSERT INTO step_runs (step, status, completed_at, message) VALUES (?, 'done', ?, ?)
         ON CONFLICT (step) DO UPDATE SET status='done', completed_at=excluded.completed_at, message=excluded.message`,
        ["page-sectioning", "2026-11-29T00:00:00.000Z", released],
      )
      db.run(
        `INSERT INTO step_runs (step, status, completed_at, message) VALUES (?, 'skipped', ?, ?)
         ON CONFLICT (step) DO UPDATE SET status='skipped', completed_at=excluded.completed_at, message=excluded.message`,
        ["translation", "2026-11-29T00:00:00.000Z", released],
      )
    } finally {
      db.close()
    }
    const app = createStageRoutes(mockStageService(), mockEventBus, mockDecisions, tmpDir, "", "", globalConfigPath)

    const body = await (await app.request("/books/unreadable-upgrade/step-status")).json()
    expect(body.stepWarnings).toEqual({
      "page-sectioning": [{ kind: "sectioning-unreadable", pageIds: ["pg004", "pg007"], total: 2 }],
    })
    expect(body.stepWarningSources).toEqual({ "page-sectioning": "legacy" })
    // A skipped row adapts to nothing and keeps its text.
    expect(body.steps.translation).toBe("skipped")
    expect(body.stepMessages.translation).toBe(released)
  })

  it("AC-39: a skipped page-sectioning row from v0.11.0 has no warnings and keeps its message", async () => {
    createTestBook("unreadable-skipped")
    createBookStorage("unreadable-skipped", tmpDir).close()
    const released = "SECTIONING_INPUT_UNREADABLE: pg004, pg007; total=2"
    const db = openBookDb(path.join(tmpDir, "unreadable-skipped", "unreadable-skipped.db"))
    try {
      db.run(
        `INSERT INTO step_runs (step, status, completed_at, message) VALUES (?, 'skipped', ?, ?)
         ON CONFLICT (step) DO UPDATE SET status='skipped', completed_at=excluded.completed_at, message=excluded.message`,
        ["page-sectioning", "2026-11-29T00:00:00.000Z", released],
      )
    } finally {
      db.close()
    }
    const app = createStageRoutes(mockStageService(), mockEventBus, mockDecisions, tmpDir, "", "", globalConfigPath)

    const body = await (await app.request("/books/unreadable-skipped/step-status")).json()
    expect(body.steps["page-sectioning"]).toBe("skipped")
    expect(body.stepWarnings).toBeNull()
    expect(body.stepWarningSources).toBeNull()
    expect(body.stepMessages["page-sectioning"]).toBe(released)
  })

  it("AC-36: a step whose envelope counts legacy parts reads as mixed", async () => {
    createTestBook("mixed-step-test")
    const warning = { kind: "pages-unchanged", pages: [{ pageId: "pg002", error: "HTTP 500" }] } as const
    createBookStorage("mixed-step-test", tmpDir).close()
    const at = "2026-12-07T00:00:00.000Z"
    const db = openBookDb(path.join(tmpDir, "mixed-step-test", "mixed-step-test.db"))
    try {
      for (const [step, items] of [["image-cropping", [warning]], ["image-filtering", []]] as const) {
        db.run("INSERT INTO step_runs (step, status, completed_at, warnings) VALUES (?, 'done', ?, ?)", [
          step, at, JSON.stringify({ completedAt: at, items, legacyParts: 1 }),
        ])
      }
    } finally {
      db.close()
    }
    const app = createStageRoutes(mockStageService(), mockEventBus, mockDecisions, tmpDir, "", "", globalConfigPath)

    const body = await (await app.request("/books/mixed-step-test/step-status")).json()
    expect(body.stepWarnings).toEqual({ "image-cropping": [warning] })
    expect(body.stepWarningSources).toEqual({ "image-cropping": "mixed", "image-filtering": "mixed" })
    // The number of parts an older version completed, for the popover line.
    expect(body.stepWarningLegacyParts).toEqual({ "image-cropping": 1, "image-filtering": 1 })
  })

  it("shows active run range: running extract, queued storyboard", async () => {
    createTestBook("active-range")
    const storage = createBookStorage("active-range", tmpDir)
    try {
      storage.markStepStarted("extract")
    } finally {
      storage.close()
    }
    // Active run from extract→storyboard, extract step is running in DB
    const app = createStageRoutes(
      mockStageService({
        active: makeActiveRun({ fromStage: "extract", toStage: "storyboard" }),
      }),
      mockEventBus,
      mockDecisions,
      tmpDir,
      "",
      "",
      globalConfigPath
    )

    const res = await app.request("/books/active-range/step-status")
    expect(res.status).toBe(200)
    const body = await res.json()
    // Running DB state takes priority for extract
    expect(body.stages.extract).toBe("running")
    // Storyboard in active range with idle steps → queued
    expect(body.stages.storyboard).toBe("queued")
  })

  it("shows done for completed stage within active run range", async () => {
    createTestBook("active-range-done")
    markExtractStageComplete("active-range-done")
    // Active run from extract→storyboard, but extract is already done in DB
    const app = createStageRoutes(
      mockStageService({
        active: makeActiveRun({ fromStage: "extract", toStage: "storyboard" }),
      }),
      mockEventBus,
      mockDecisions,
      tmpDir,
      "",
      "",
      globalConfigPath
    )

    const res = await app.request("/books/active-range-done/step-status")
    expect(res.status).toBe(200)
    const body = await res.json()
    // Extract steps all done → "done" despite being in active run range
    expect(body.stages.extract).toBe("done")
    // Storyboard steps all idle + in active range → queued
    expect(body.stages.storyboard).toBe("queued")
  })

  it("returns null stepErrors when no errors exist", async () => {
    createTestBook("no-errors")
    markExtractStageComplete("no-errors")
    const app = createStageRoutes(mockStageService(), mockEventBus, mockDecisions, tmpDir, "", "", globalConfigPath)

    const res = await app.request("/books/no-errors/step-status")
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.stepErrors).toBeNull()
  })

  it("derives error from step errors when no active run error", async () => {
    createTestBook("derived-error")
    const storage = createBookStorage("derived-error", tmpDir)
    try {
      storage.recordStepError("metadata", "API key invalid")
    } finally {
      storage.close()
    }
    const app = createStageRoutes(mockStageService(), mockEventBus, mockDecisions, tmpDir, "", "", globalConfigPath)

    const res = await app.request("/books/derived-error/step-status")
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.error).toBe("API key invalid")
  })

  it("treats skipped steps as done for stage completion", async () => {
    createTestBook("skipped-steps")
    const storage = createBookStorage("skipped-steps", tmpDir)
    try {
      for (const step of extractStageSteps) {
        if (step === "image-segmentation" || step === "translation") {
          storage.markStepSkipped(step)
        } else {
          storage.markStepCompleted(step)
        }
      }
    } finally {
      storage.close()
    }
    const app = createStageRoutes(mockStageService(), mockEventBus, mockDecisions, tmpDir, "", "", globalConfigPath)

    const res = await app.request("/books/skipped-steps/step-status")
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.stages.extract).toBe("done")
  })

  it("does not claim preview completion from an empty adt directory", async () => {
    createTestBook("preview-done")
    fs.mkdirSync(path.join(tmpDir, "preview-done", "adt"), { recursive: true })

    const app = createStageRoutes(mockStageService(), mockEventBus, mockDecisions, tmpDir, "", "", globalConfigPath)
    const res = await app.request("/books/preview-done/step-status")
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.stages.preview).toBeUndefined()
  })

  it("returns 400 for invalid book labels", async () => {
    const app = createStageRoutes(mockStageService(), mockEventBus, mockDecisions, tmpDir, "", "", globalConfigPath)
    const res = await app.request("/books/-bad/step-status")
    expect(res.status).toBe(400)
  })
})

describe("GET /books/:label/export-project", () => {
  const webAssetsDir = path.resolve(process.cwd(), "assets", "adt")

  it("returns ZIP for valid book", async () => {
    createTestBook("export-book")
    addPagesAndRenderings("export-book", 2)
    const app = createBookRoutes(tmpDir, webAssetsDir)
    const res = await app.request("/books/export-book/export-project")
    expect(res.status).toBe(200)
    expect(res.headers.get("Content-Type")).toBe("application/zip")
    expect(res.headers.get("Content-Disposition")).toContain('filename="export-book-project.zip"')
    const buf = await res.arrayBuffer()
    expect(buf.byteLength).toBeGreaterThan(0)
  })

  it("exports even when storyboard not accepted", async () => {
    createTestBook("not-accepted-export")
    addPagesAndRenderings("not-accepted-export", 1)
    const app = createBookRoutes(tmpDir, webAssetsDir)
    const res = await app.request("/books/not-accepted-export/export-project")
    expect(res.status).toBe(200)
  })

  it("returns 404 for missing book", async () => {
    const app = createBookRoutes(tmpDir, webAssetsDir)
    const res = await app.request("/books/ghost/export-project")
    expect(res.status).toBe(404)
  })

  it("returns 500 when a generated ADT export is missing web assets", async () => {
    createTestBook("missing-assets-export")
    addPagesAndRenderings("missing-assets-export", 1)
    const app = createBookRoutes(tmpDir, path.join(tmpDir, "no-web-assets"))
    const res = await app.request("/books/missing-assets-export/prepare-export?format=adt", { method: "POST" })
    expect(res.status).toBe(500)
  })
})

describe("GET /books/:label/export-webpub", () => {
  const webAssetsDir = path.resolve(process.cwd(), "assets", "adt")

  function createBookWithTitle(label: string, title: string): void {
    const bookDir = path.join(tmpDir, label)
    fs.mkdirSync(bookDir, { recursive: true })
    fs.mkdirSync(path.join(bookDir, "images"), { recursive: true })
    const db = openBookDb(path.join(bookDir, `${label}.db`))
    db.run(
      "INSERT INTO node_data (node, item_id, version, data) VALUES (?, ?, ?, ?)",
      [
        "metadata",
        "book",
        1,
        JSON.stringify({
          title,
          authors: ["Author"],
          publisher: null,
          language_code: "en",
          cover_page_number: 1,
          reasoning: "test",
        }),
      ]
    )
    db.close()
  }

  it("returns ZIP with RFC 5987 Content-Disposition for ASCII titles", async () => {
    createBookWithTitle("webpub-ascii", "My Book")
    addPagesAndRenderings("webpub-ascii", 1)
    const app = createBookRoutes(tmpDir, webAssetsDir)
    // Prepare first (builds webpub directory)
    const prepRes = await app.request("/books/webpub-ascii/prepare-export?format=webpub", { method: "POST" })
    expect(prepRes.status).toBe(200)
    const res = await app.request("/books/webpub-ascii/export-webpub")
    expect(res.status).toBe(200)
    expect(res.headers.get("Content-Type")).toBe("application/zip")
    const disposition = res.headers.get("Content-Disposition") ?? ""
    expect(disposition).toContain('filename="webpub-ascii.webpub"')
    expect(disposition).toContain("filename*=UTF-8''")
  }, 15_000)

  it("uses safe label filename for non-ASCII titles", async () => {
    createBookWithTitle("sinhala-export", "\u0DC3\u0DD2\u0D82\u0DC4\u0DBD")
    addPagesAndRenderings("sinhala-export", 1)
    const app = createBookRoutes(tmpDir, webAssetsDir)
    // Prepare first (builds webpub directory)
    await app.request("/books/sinhala-export/prepare-export?format=webpub", { method: "POST" })
    const res = await app.request("/books/sinhala-export/export-webpub")
    expect(res.status).toBe(200)
    const disposition = res.headers.get("Content-Disposition") ?? ""
    // ASCII fallback uses the safe label
    expect(disposition).toContain('filename="sinhala-export.webpub"')
    // UTF-8 encoded filename contains the Sinhala title
    expect(disposition).toContain("filename*=UTF-8''")
    expect(disposition).toContain(encodeURIComponent("\u0DC3\u0DD2\u0D82\u0DC4\u0DBD"))
  }, 15_000)

  it("returns 404 for missing book", async () => {
    const app = createBookRoutes(tmpDir, webAssetsDir)
    const res = await app.request("/books/ghost/export-webpub")
    expect(res.status).toBe(404)
  })

  it("returns 500 when web assets directory is missing (prepare-export)", async () => {
    createBookWithTitle("missing-assets-wp", "Missing")
    addPagesAndRenderings("missing-assets-wp", 1)
    const app = createBookRoutes(tmpDir, path.join(tmpDir, "no-web-assets"))
    const res = await app.request("/books/missing-assets-wp/prepare-export?format=webpub", { method: "POST" })
    expect(res.status).toBe(500)
  })
})

function createProjectZip(label: string, options?: { omitPdf?: boolean; omitDb?: boolean; corruptDb?: boolean; extraFiles?: Record<string, Uint8Array> }): Buffer {
  const files: Record<string, Uint8Array> = {}

  if (!options?.omitDb) {
    if (options?.corruptDb) {
      files[`${label}.db`] = new TextEncoder().encode("not a database")
    } else {
      const tmpZipDir = fs.mkdtempSync(path.join(os.tmpdir(), "adt-zip-"))
      const dbPath = path.join(tmpZipDir, `${label}.db`)
      const db = openBookDb(dbPath)
      db.run(
        "INSERT INTO pages (page_id, page_number, text) VALUES (?, ?, ?)",
        [`${label}_p1`, 1, "Page 1"],
      )
      db.run(
        "INSERT INTO node_data (node, item_id, version, data) VALUES (?, ?, ?, ?)",
        ["metadata", "book", 1, JSON.stringify({
          title: "Test Import",
          authors: ["Author A"],
          publisher: "Pub",
          language_code: "en",
          cover_page_number: 1,
          reasoning: "test",
        })],
      )
      db.close()
      files[`${label}.db`] = new Uint8Array(fs.readFileSync(dbPath))
      fs.rmSync(tmpZipDir, { recursive: true, force: true })
    }
  }

  if (!options?.omitPdf) {
    files[`${label}.pdf`] = new TextEncoder().encode("%PDF-1.0 fake")
  }

  files["images/img1.png"] = new Uint8Array([0x89, 0x50, 0x4e, 0x47])
  Object.assign(files, options?.extraFiles)

  return Buffer.from(zipSync(files))
}

function createExportedAdtZip(options: {
  lineage?: {
    originProjectId: string
    sourceFingerprint: string | null
  }
  sectionId?: string
  unsupportedStructure?: boolean
  editingContractVersion?: number
  runtimeFeatures?: Record<string, boolean>
  omitToc?: boolean
  omitTranslation?: boolean
  omitEditingContract?: boolean
  omitManifest?: boolean
  sectionType?: string
  activityInventory?: Array<{ sectionId: string; href: string; type: string }>
  extraSectionHtml?: string
  agentGuideVersion?: number
  omitClaudeGuide?: boolean
} = {}): Buffer {
  const encode = (value: unknown) => new TextEncoder().encode(JSON.stringify(value))
  const fingerprint = "0".repeat(64)
  const sectionId = options.sectionId ?? "pg001_sec001"
  return Buffer.from(zipSync({
    ...(!options.omitManifest ? { "manifest.json": encode({
      formatVersion: 1,
      ...(!options.omitEditingContract ? { editingContract: {
        version: options.editingContractVersion ?? 1,
        pageOrder: [{ sectionId, href: "index.html" }],
        pageDataIds: {
          "index.html": ["pg001_im001", "pg001_n001"],
        },
        ...(options.activityInventory !== undefined
          ? { activities: options.activityInventory }
          : {}),
      } } : {}),
      book: { label: "exported-book", title: "Exported Book" },
      ...(options.lineage ? {
        lineage: {
          originProjectId: options.lineage.originProjectId,
          sourceKind: "pdf",
          sourceFingerprint: options.lineage.sourceFingerprint,
          publicationId: "acbba0ff-799d-4208-97a6-b107fc1c7991",
          exportedAt: "2026-08-06T12:00:00.000Z",
        },
      } : {}),
      languages: { source: "en", output: options.omitTranslation ? ["en"] : ["en", "es"] },
      baselines: {
        glossary: 1,
        tocGeneration: options.omitToc ? null : 1,
        textCatalogTranslations: options.omitTranslation ? {} : { es: 1 },
      },
      textCatalog: { version: 1, idFingerprint: fingerprint },
      translatableText: { idFingerprint: fingerprint },
    }) } : {}),
    "assets/config.json": encode({
      title: "Exported Book",
      bundleVersion: "1",
      languages: {
        available: options.omitTranslation ? ["en"] : ["en", "es"],
        default: "en",
      },
      features: { readAloud: true, ...options.runtimeFeatures },
    }),
    "assets/scorm.js": new TextEncoder().encode("void window.parent.API"),
    ...(options.agentGuideVersion !== undefined ? {
      "AGENTS.md": new TextEncoder().encode(
        `<!-- adt-studio-agent-guide: ${options.agentGuideVersion} -->\n# Existing guide`,
      ),
      ...(!options.omitClaudeGuide ? {
        "CLAUDE.md": new TextEncoder().encode(
          `<!-- adt-studio-agent-guide: ${options.agentGuideVersion} -->\n# Existing guide`,
        ),
      } : {}),
    } : {}),
    "content/pages.json": encode([
      { section_id: sectionId, href: "index.html", page_number: 1 },
    ]),
    "content/toc.json": encode(options.omitToc ? [] : [
      { section_id: sectionId, href: "index.html", title: "Start", chapter_id: "c1" },
    ]),
    "content/i18n/en/texts.json": encode({ pg001_n001: "Hello" }),
    "content/i18n/en/audios.json": encode({ pg001_n001: "hello.mp3" }),
    "content/i18n/en/audio/hello.mp3": new TextEncoder().encode("audio"),
    ...(!options.omitTranslation ? {
      "content/i18n/es/texts.json": encode({ pg001_n001: "Hola" }),
    } : {}),
    "images/pg001_im001.png": new Uint8Array([0x89, 0x50, 0x4e, 0x47]),
    "index.html": new TextEncoder().encode(
      options.unsupportedStructure
        ? `<!doctype html><article><p>Hello</p></article>`
        : `<!doctype html><main><div id="content"><section data-section-id="${sectionId}" data-section-type="${options.sectionType ?? "content"}"><img data-id="pg001_im001" src="images/pg001_im001.png" alt=""><p data-id="pg001_n001">Hello</p>${options.extraSectionHtml ?? ""}</section></div></main>`,
    ),
  }))
}

describe("POST /books/preview-import", () => {
  // F2: ADT bundle limits must never apply to a project backup.
  it("previews a project backup with an image over the ADT preview-image limit", async () => {
    const bigImage = new Uint8Array(11 * 1024 * 1024)
    const zip = createProjectZip("big-image", { extraFiles: { "images/big_scan.png": bigImage } })
    const app = createBookRoutes(tmpDir)
    const formData = new FormData()
    formData.append("zip", new Blob([zip], { type: "application/zip" }), "big-image.zip")
    const res = await app.request("/books/preview-import", { method: "POST", body: formData })
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ label: "big-image", imageCount: 2, validationError: null })
  })

  it("reads an ADT bundle with a stray Thumbs.db as an ADT bundle, not a backup", async () => {
    const files = unzipSync(new Uint8Array(createExportedAdtZip()))
    files["Thumbs.db"] = new Uint8Array([1, 2, 3])
    const app = createBookRoutes(tmpDir)
    const formData = new FormData()
    formData.append("zip", new Blob([Buffer.from(zipSync(files))], { type: "application/zip" }), "thumbs.zip")
    const res = await app.request("/books/preview-import", { method: "POST", body: formData })
    expect(await res.json()).toMatchObject({ isAdtBundle: true })
  })

  it("previews an ADT bundle with an oversized image by leaving that image out", async () => {
    const files = unzipSync(new Uint8Array(createExportedAdtZip()))
    files["images/huge_photo.png"] = new Uint8Array(11 * 1024 * 1024)
    const app = createBookRoutes(tmpDir)
    const formData = new FormData()
    formData.append("zip", new Blob([Buffer.from(zipSync(files))], { type: "application/zip" }), "huge.zip")
    const res = await app.request("/books/preview-import", { method: "POST", body: formData })
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ isAdtBundle: true })
  })

  it("returns preview for a valid project ZIP", async () => {
    const zip = createProjectZip("preview-test")
    const app = createBookRoutes(tmpDir)
    const formData = new FormData()
    formData.append("zip", new Blob([zip], { type: "application/zip" }), "preview-test.zip")
    const res = await app.request("/books/preview-import", { method: "POST", body: formData })
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.label).toBe("preview-test")
    expect(body.title).toBe("Test Import")
    expect(body.authors).toEqual(["Author A"])
    expect(body.pageCount).toBe(1)
    expect(body.hasSourcePdf).toBe(true)
    expect(body.imageCount).toBe(1)
    expect(body.validationError).toBeNull()
  })

  it("returns an exported ADT preview through the shared import endpoint", async () => {
    const app = createBookRoutes(tmpDir)
    const formData = new FormData()
    formData.append(
      "zip",
      new Blob([createExportedAdtZip()], { type: "application/zip" }),
      "exported-book.zip",
    )

    const res = await app.request("/books/preview-import", {
      method: "POST",
      body: formData,
    })

    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({
      isAdtBundle: true,
      label: "exported-book",
      title: "Exported Book",
      sourceLanguage: "en",
      outputLanguages: ["es"],
      pageCount: 1,
      tocEntryCount: 1,
      translationLanguageCount: 1,
      runtimeFeatures: { readAloud: true },
    })
  })

  it("asks for review when an external activity is not in the export inventory", async () => {
    const app = createBookRoutes(tmpDir)
    const formData = new FormData()
    formData.append(
      "zip",
      new Blob([createExportedAdtZip({
        editingContractVersion: 2,
        activityInventory: [],
        sectionType: "activity_custom_crossword",
        extraSectionHtml: '<button aria-label="Check crossword">Check</button>',
      })], { type: "application/zip" }),
      "external-activity.zip",
    )

    const res = await app.request("/books/preview-import", { method: "POST", body: formData })
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body).toMatchObject({
      activityReview: {
        needsReviewCount: 1,
        activityCount: 1,
        quizCount: 0,
        items: [expect.objectContaining({
          sectionId: "pg001_sec001",
          detectedType: "activity_custom_crossword",
          kind: "custom",
          status: "needs-review",
          reasons: expect.arrayContaining(["missing-declaration"]),
        })],
      },
    })
    expect(body.activityReview.items[0].previewHtml).toContain(
      "data:image/png;base64,iVBORw==",
    )
    // #1155: each failed check's rule id comes with its message.
    expect(body.activityReview.items[0].failedChecks).toHaveLength(body.activityReview.items[0].validationErrors.length)
    // The compact page list replaces the pretty-printed JSON (#1185), and the
    // assistant fixes the failed checks as well as classifying.
    expect(body.agentGuide.activityPrompt).toContain("<activity_pages>")
    expect(body.agentGuide.activityPrompt).not.toContain("<activity_review_candidates_json>")
    expect(body.agentGuide.activityPrompt).toContain("make the markup change each failed check describes")
    expect(body.agentGuide.activityPrompt).toContain("keep its type")
    expect(body.agentGuide.activityPrompt).toContain("pg001_sec001")
    expect(body.agentGuide.activityPrompt).toContain("data-adt-non-activity")
    // Classifying is a move between the two lists. Saying only "update" let an
    // agent add a section to nonActivities while leaving it in activities,
    // which the bundle reader then rejects as a conflicting classification.
    expect(body.agentGuide.activityPrompt).toContain("remove its entry from editingContract.activities")
    expect(body.agentGuide.activityPrompt).toContain("remove its entry from editingContract.nonActivities")
    expect(body.agentGuide.activityPrompt).toContain("no section id is listed in both")
  })

  it("puts the activity pages in the repair request when the archive also needs repair", async () => {
    const app = createBookRoutes(tmpDir)
    const files = unzipSync(createExportedAdtZip({
      editingContractVersion: 2,
      activityInventory: [],
      sectionType: "activity_custom_crossword",
      extraSectionHtml: '<button aria-label="Check crossword">Check</button>',
    }))
    files["notes/todo.txt"] = new TextEncoder().encode("left over")
    const formData = new FormData()
    formData.append("zip", new Blob([zipSync(files)], { type: "application/zip" }), "both.zip")

    const res = await app.request("/books/preview-import", { method: "POST", body: formData })
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.compatibility.supported).toBe(false)
    expect(body.activityReview.needsReviewCount).toBe(1)
    // The activity pages only surface once the files are fixed, so a repair
    // request without them costs the person a second round with the assistant.
    const request: string = body.agentGuide.repairPrompt
    expect(request).toContain("<problems>")
    expect(request).toContain("<activity_pages>")
    expect(request).toMatch(/^- index\.html \(section pg001_sec001\): suggested activity_custom_crossword; missing-declaration/m)
    // Each reason is explained once, not per page.
    expect(request).toContain("- missing-declaration: the page has an activity type but is not listed in editingContract.activities")
    expect(request).toContain("remove its entry from editingContract.nonActivities")
    expect(request).not.toContain("<activity_review_candidates_json>")
    expect(request).toMatch(/type you chose for each activity page/)
  })

  it("leaves activity pages out of the repair request when none need review", async () => {
    const app = createBookRoutes(tmpDir)
    const formData = new FormData()
    formData.append(
      "zip",
      new Blob([createExportedAdtZip({ unsupportedStructure: true })], { type: "application/zip" }),
      "unsupported-export.zip",
    )

    const res = await app.request("/books/preview-import", { method: "POST", body: formData })
    const body = await res.json()
    expect(body.activityReview.needsReviewCount).toBe(0)
    expect(body.agentGuide.repairPrompt).not.toContain("<activity_pages>")
  })

  it("reports unsupported exported HTML before import", async () => {
    const app = createBookRoutes(tmpDir)
    const formData = new FormData()
    formData.append(
      "zip",
      new Blob([createExportedAdtZip({ unsupportedStructure: true })], { type: "application/zip" }),
      "unsupported-export.zip",
    )

    const res = await app.request("/books/preview-import", { method: "POST", body: formData })
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body).toMatchObject({
      isAdtBundle: true,
      compatibility: {
        supported: false,
        issues: expect.arrayContaining([
          expect.objectContaining({ code: "missing-content-root", pageHref: "index.html" }),
          expect.objectContaining({ code: "missing-section", pageHref: "index.html" }),
        ]),
      },
      agentGuide: {
        status: "missing",
        currentVersion: 4,
        files: {
          agentsMd: { present: false, current: false },
          claudeMd: { present: false, current: false },
        },
      },
    })
    expect(body.agentGuide.currentGuide).toContain("<!-- adt-studio-agent-guide: 4 -->")
    // A readable numbered list, not raw validator JSON: people read this
    // request in the review before handing it to an assistant.
    expect(body.agentGuide.repairPrompt).toContain("<problems>")
    expect(body.agentGuide.repairPrompt).toMatch(/^ {3}problem: .*\(missing-content-root\)$/m)
    expect(body.agentGuide.repairPrompt).not.toContain('"code":')
    // Addressed to the AI assistant: it reports back, the person's steps stay in the UI.
    expect(body.agentGuide.repairPrompt).toContain("Reply with what you changed")
    expect(body.agentGuide.repairPrompt).not.toMatch(/choose (that|the) ZIP/i)
    // A new ZIP named after the upload, beside the bundle: never the input itself
    // or an archive left inside the bundle folder.
    expect(body.agentGuide.repairPrompt).toMatch(/Save the result as [^ ]+-fixed\.zip next to the unzipped bundle folder/)
    expect(body.agentGuide.repairPrompt).toContain("Do not overwrite the input ZIP")
    // Guards against a repair that creates new problems, like an added image without a data-id.
    expect(body.agentGuide.repairPrompt).toContain("Do not introduce new problems.")
    expect(body.agentGuide.repairPrompt).toContain("<img> without a new book-wide unique data-id")
    expect(body.agentGuide.repairPrompt).toContain("<current_adt_agent_guide>")
  })

  it("recognizes current and partially installed assistant guides", async () => {
    const preview = async (agentGuideVersion: number, omitClaudeGuide: boolean) => {
      const app = createBookRoutes(tmpDir)
      const formData = new FormData()
      formData.append(
        "zip",
        new Blob([createExportedAdtZip({
          unsupportedStructure: true,
          agentGuideVersion,
          omitClaudeGuide,
        })], { type: "application/zip" }),
        "guided-export.zip",
      )
      const response = await app.request("/books/preview-import", { method: "POST", body: formData })
      expect(response.status).toBe(200)
      return response.json()
    }

    const current = await preview(4, false)
    expect(current.agentGuide).toMatchObject({
      status: "current",
      files: {
        agentsMd: { version: 4, current: true },
        claudeMd: { version: 4, current: true },
      },
    })
    expect(current.agentGuide.repairPrompt).not.toContain(
      "<current_adt_agent_guide>",
    )

    const partial = await preview(4, true)
    expect(partial.agentGuide).toMatchObject({
      status: "partial",
      files: {
        agentsMd: { version: 4, current: true },
        claudeMd: { present: false, current: false },
      },
    })

    // Exports made before the shorter guide with the ARIA-reference rules
    // (version 3) get the current guide in their repair request.
    const outdated = await preview(3, false)
    expect(outdated.agentGuide).toMatchObject({
      status: "outdated",
      files: {
        agentsMd: { version: 3, current: false },
        claudeMd: { version: 3, current: false },
      },
    })
    expect(outdated.agentGuide.repairPrompt).toContain("<current_adt_agent_guide>")

    const newer = await preview(5, false)
    expect(newer.agentGuide).toMatchObject({
      status: "current",
      currentVersion: 4,
      files: {
        agentsMd: { version: 5, current: true },
        claudeMd: { version: 5, current: true },
      },
    })
  })

  it("reports a newer editing contract before import", async () => {
    const app = createBookRoutes(tmpDir)
    const formData = new FormData()
    formData.append(
      "zip",
      new Blob([createExportedAdtZip({ editingContractVersion: 3 })], { type: "application/zip" }),
      "future-export.zip",
    )

    const res = await app.request("/books/preview-import", { method: "POST", body: formData })
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({
      isAdtBundle: true,
      compatibility: {
        supported: false,
        issues: expect.arrayContaining([
          expect.objectContaining({
            code: "unsupported-editing-contract",
            pageHref: "manifest.json",
            detail: "3",
          }),
        ]),
      },
    })
  })

  // F26: the preview and the import agree on a bundle with no index.html.
  it("imports a bundle without index.html that the preview approved", async () => {
    const renamed: Record<string, Uint8Array> = {}
    for (const [name, bytes] of Object.entries(unzipSync(new Uint8Array(createExportedAdtZip())))) {
      const text = /\.(?:html|json)$/.test(name)
      renamed[name.replaceAll("index.html", "pg001_sec001.html")] = text
        ? new TextEncoder().encode(new TextDecoder().decode(bytes).replaceAll("index.html", "pg001_sec001.html"))
        : bytes
    }
    expect(renamed["index.html"]).toBeUndefined()
    const zip = Buffer.from(zipSync(renamed))
    const app = createBookRoutes(tmpDir)
    const send = (route: string, mode?: string) => {
      const formData = new FormData()
      formData.append("zip", new Blob([zip], { type: "application/zip" }), "no-entry.zip")
      if (mode) formData.append("mode", mode)
      return app.request(route, { method: "POST", body: formData })
    }
    const preview = await send("/books/preview-import")
    expect(await preview.json()).toMatchObject({ isAdtBundle: true, compatibility: { supported: true } })
    const imported = await send("/books/import-adt", "new-project")
    expect(imported.status).toBe(201)
  })

  it("recovers an older manifest without the Studio editing contract", async () => {
    const app = createBookRoutes(tmpDir)
    const formData = new FormData()
    formData.append(
      "zip",
      new Blob([createExportedAdtZip({ omitEditingContract: true })], { type: "application/zip" }),
      "legacy-export.zip",
    )

    const preview = await app.request("/books/preview-import", { method: "POST", body: formData })
    expect(preview.status).toBe(200)
    expect(await preview.json()).toMatchObject({
      isAdtBundle: true,
      legacyRecovery: true,
      compatibility: {
        supported: true,
        issues: [],
      },
    })

    const importForm = new FormData()
    importForm.append(
      "zip",
      new Blob([createExportedAdtZip({ omitEditingContract: true })], { type: "application/zip" }),
      "legacy-export.zip",
    )
    importForm.append("mode", "new-project")
    const imported = await app.request("/books/import-adt", { method: "POST", body: importForm })
    expect(imported.status).toBe(201)
    expect(await imported.json()).toMatchObject({
      label: "exported-book",
      sourceKind: "imported-adt",
      workingSource: "imported-adt",
      hasSourcePdf: false,
    })
  })

  it("recovers a recognized legacy Studio export without a manifest", async () => {
    const app = createBookRoutes(tmpDir)
    const formData = new FormData()
    formData.append(
      "zip",
      new Blob([createExportedAdtZip({ omitManifest: true })], { type: "application/zip" }),
      "legacy-export.zip",
    )

    const preview = await app.request("/books/preview-import", { method: "POST", body: formData })
    expect(preview.status).toBe(200)
    expect(await preview.json()).toMatchObject({
      isAdtBundle: true,
      legacyRecovery: true,
      label: "Exported-Book",
      title: "Exported Book",
      sourceLanguage: "en",
      outputLanguages: ["es"],
      compatibility: { supported: true, issues: [] },
    })
  })

  // A legacy export has no manifest.json: asking for one at the ZIP root made
  // assistants wonder whether to create it.
  it("doesn't ask for manifest.json in the repaired ZIP when the bundle has none", async () => {
    const app = createBookRoutes(tmpDir)
    const files = unzipSync(createExportedAdtZip({ omitManifest: true }))
    files["notes/todo.txt"] = new TextEncoder().encode("left over")
    const formData = new FormData()
    formData.append("zip", new Blob([zipSync(files)], { type: "application/zip" }), "legacy-export.zip")

    const body = await (await app.request("/books/preview-import", { method: "POST", body: formData })).json()
    expect(body.compatibility.supported).toBe(false)
    const request: string = body.agentGuide.repairPrompt
    expect(request).not.toContain("with manifest.json at the root of the ZIP")
    expect(request).toContain("with the bundle's contents at the root of the ZIP")
    expect(request).toContain("This bundle has no manifest.json: do not create one, and say so in your reply.")
  })

  it("keeps asking for manifest.json at the ZIP root when the bundle has one", async () => {
    const app = createBookRoutes(tmpDir)
    const formData = new FormData()
    formData.append(
      "zip",
      new Blob([createExportedAdtZip({ unsupportedStructure: true })], { type: "application/zip" }),
      "unsupported-export.zip",
    )
    const body = await (await app.request("/books/preview-import", { method: "POST", body: formData })).json()
    expect(body.agentGuide.repairPrompt).toContain("with manifest.json at the root of the ZIP")
    expect(body.agentGuide.repairPrompt).not.toContain("has no manifest.json")
  })

  it("does not misreport an incomplete legacy export as a missing project database", async () => {
    const encode = (value: unknown) => new TextEncoder().encode(JSON.stringify(value))
    const zip = Buffer.from(zipSync({
      "legacy/content/pages.json": encode([{ section_id: "pg001_sec001", href: "index.html" }]),
      "legacy/index.html": new TextEncoder().encode("<!doctype html>"),
    }))
    const app = createBookRoutes(tmpDir)
    const formData = new FormData()
    formData.append("zip", new Blob([zip], { type: "application/zip" }), "legacy.zip")

    const preview = await app.request("/books/preview-import", { method: "POST", body: formData })
    expect(preview.status).toBe(400)
    const message = await preview.text()
    expect(message).toContain("Legacy ADT export is missing assets/config.json")
    expect(message).not.toContain("expected a .db")
  })

  it("returns 400 for non-ZIP data", async () => {
    const app = createBookRoutes(tmpDir)
    const formData = new FormData()
    formData.append("zip", new Blob(["not a zip"], { type: "application/zip" }), "bad.zip")
    const res = await app.request("/books/preview-import", { method: "POST", body: formData })
    expect(res.status).toBe(400)
  })

  it("returns 400 when .db file is missing", async () => {
    const zip = createProjectZip("no-db", { omitDb: true })
    const app = createBookRoutes(tmpDir)
    const formData = new FormData()
    formData.append("zip", new Blob([zip], { type: "application/zip" }), "no-db.zip")
    const res = await app.request("/books/preview-import", { method: "POST", body: formData })
    expect(res.status).toBe(400)
    const text = await res.text()
    expect(text).toContain("Invalid project archive")
  })

  it("returns validationError for corrupt database", async () => {
    const zip = createProjectZip("corrupt-db", { corruptDb: true })
    const app = createBookRoutes(tmpDir)
    const formData = new FormData()
    formData.append("zip", new Blob([zip], { type: "application/zip" }), "corrupt-db.zip")
    const res = await app.request("/books/preview-import", { method: "POST", body: formData })
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.validationError).toBeTruthy()
  })

  it("returns 400 when zip field is missing", async () => {
    const app = createBookRoutes(tmpDir)
    const formData = new FormData()
    const res = await app.request("/books/preview-import", { method: "POST", body: formData })
    expect(res.status).toBe(400)
  })

  it("reports every problem in a broken manifest, not just the first", async () => {
    const files = unzipSync(new Uint8Array(createExportedAdtZip({
      activityInventory: [{ sectionId: "pg001_sec001", href: "index.html", type: "activity_open_ended_answer" }],
    })))
    const manifest = JSON.parse(new TextDecoder().decode(files["manifest.json"]))
    // Listed twice: once conflicting with activities, once as a duplicate.
    manifest.editingContract.nonActivities = [
      { sectionId: "pg001_sec001", href: "index.html" },
      { sectionId: "pg001_sec001", href: "index.html" },
    ]
    files["manifest.json"] = new TextEncoder().encode(JSON.stringify(manifest))
    const app = createBookRoutes(tmpDir)
    const formData = new FormData()
    formData.append("zip", new Blob([zipSync(files)], { type: "application/zip" }), "broken.zip")

    const res = await app.request("/books/preview-import", { method: "POST", body: formData })

    expect(res.status).toBe(400)
    const lines = (await res.json()).error.split("\n")
    expect(lines[0]).toBe("Archive file has an invalid shape: manifest.json has 2 problems")
    expect(lines.slice(1)).toEqual(expect.arrayContaining([
      expect.stringMatching(/^- manifest\.json at editingContract\.nonActivities\.0\.sectionId: Section cannot be both/),
      expect.stringMatching(/^- manifest\.json at editingContract\.nonActivities\.1\.sectionId: Duplicate non-activity section id/),
    ]))
  })

  it("names the book it could still read when an ADT export's manifest is broken", async () => {
    // A section in both activities and nonActivities: the strict reader
    // rejects the manifest, but the title, cover and counts are still there.
    const files = unzipSync(new Uint8Array(createExportedAdtZip({
      activityInventory: [{ sectionId: "pg001_sec001", href: "index.html", type: "activity_open_ended_answer" }],
    })))
    const manifest = JSON.parse(new TextDecoder().decode(files["manifest.json"]))
    manifest.editingContract.nonActivities = [{ sectionId: "pg001_sec001", href: "index.html" }]
    files["manifest.json"] = new TextEncoder().encode(JSON.stringify(manifest))
    const app = createBookRoutes(tmpDir)
    const formData = new FormData()
    formData.append("zip", new Blob([zipSync(files)], { type: "application/zip" }), "broken.zip")

    const res = await app.request("/books/preview-import", { method: "POST", body: formData })

    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body.error).toContain("cannot be both an activity and a non-activity")
    expect(body.code).toBe("adt-unreadable")
    expect(body.details).toMatchObject({
      title: "Exported Book",
      pageCount: 1,
      imageCount: 1,
      tocEntryCount: 1,
      sourceLanguage: "en",
      outputLanguages: ["es"],
    })
    // Display only: the import itself still refuses the archive.
    const importForm = new FormData()
    importForm.append("zip", new Blob([zipSync(files)], { type: "application/zip" }), "broken.zip")
    importForm.append("activityDecisions", "[]")
    const imported = await app.request("/books/import-adt", { method: "POST", body: importForm })
    expect(imported.status).toBe(400)
  })
})

describe("POST /books/import-adt", () => {
  it("rejects HTML outside the supported round-trip structure", async () => {
    const app = createBookRoutes(tmpDir)
    const formData = new FormData()
    formData.append(
      "zip",
      new Blob([createExportedAdtZip({ unsupportedStructure: true })], { type: "application/zip" }),
      "unsupported-export.zip",
    )
    const res = await app.request("/books/import-adt", { method: "POST", body: formData })
    expect(res.status).toBe(400)
    expect(await res.text()).toContain("supported import structure")
    expect(fs.existsSync(path.join(tmpDir, "exported-book"))).toBe(false)
  })

  it("creates a regular project from an exported ADT", async () => {
    const webAssetsDir = `${tmpDir}-web-assets`
    fs.mkdirSync(webAssetsDir, { recursive: true })
    fs.mkdirSync(path.join(webAssetsDir, "libs/fontawesome/css"), { recursive: true })
    fs.writeFileSync(path.join(webAssetsDir, "libs/fontawesome/css/all.min.css"), "/* test icons */")
    for (const file of ["base.bundle.min.js", "base.bundle.local.js", "activities.bundle.local.js"]) {
      fs.writeFileSync(path.join(webAssetsDir, file), "void 0")
    }
    fs.writeFileSync(path.join(webAssetsDir, "fonts.css"), "body { font-family: serif; }")
    fs.writeFileSync(path.join(webAssetsDir, "tailwind_css.css"), "@tailwind utilities;")
    const app = createBookRoutes(tmpDir, webAssetsDir)
    const formData = new FormData()
    formData.append(
      "zip",
      new Blob([createExportedAdtZip()], { type: "application/zip" }),
      "exported-book.zip",
    )
    const res = await app.request("/books/import-adt", { method: "POST", body: formData })
    expect(res.status).toBe(201)
    const body = await res.json()
    expect(body).toMatchObject({
      label: "exported-book",
      title: "Exported Book",
      hasSourcePdf: false,
      sourceKind: "imported-adt",
      workingSource: "imported-adt",
    })
    const bookDir = path.join(tmpDir, "exported-book")
    expect(fs.existsSync(path.join(bookDir, ADT_IMPORT_IN_PROGRESS_MARKER))).toBe(false)
    expect(fs.existsSync(path.join(bookDir, ".adt-import-current.json"))).toBe(true)
    expect(fs.readdirSync(path.join(bookDir, ".adt-imports"))).toHaveLength(1)

    const importedStorage = createBookStorage("exported-book", tmpDir)
    expect(importedStorage.getLatestNodeData("web-rendering", "pg001")?.data)
      .toMatchObject({
        sections: [expect.objectContaining({
          html: expect.stringContaining("/api/books/exported-book/images/pg001_im001"),
        })],
      })
    importedStorage.close()

    const booksRes = await app.request("/books")
    expect((await booksRes.json()).map((book: { label: string }) => book.label)).toEqual(["exported-book"])

    expect(fs.existsSync(path.join(bookDir, "adt"))).toBe(false)
    const prepareRes = await app.request("/books/exported-book/prepare-export?format=adt", {
      method: "POST",
    })
    expect(prepareRes.status).toBe(200)
    expect(fs.readFileSync(path.join(bookDir, "adt", "pg001_sec001.html"), "utf8")).toContain("Hello")
    expect(fs.readFileSync(path.join(bookDir, "adt", "assets", "scorm.js"), "utf8"))
      .toContain("SCORM 1.2 adapter")
    const reexportedManifest = JSON.parse(
      fs.readFileSync(path.join(bookDir, "adt", "manifest.json"), "utf8"),
    )
    expect(reexportedManifest.lineage).toMatchObject({
      originProjectId: body.projectId,
      sourceKind: "imported-adt",
    })

    const secondFormData = new FormData()
    secondFormData.append(
      "zip",
      new Blob([createExportedAdtZip()], { type: "application/zip" }),
      "exported-book.zip",
    )
    // Older clients may still send a destination. The server deliberately
    // ignores it and creates an isolated project.
    secondFormData.append("mode", "revision")
    secondFormData.append("targetLabel", "exported-book")
    const secondResponse = await app.request("/books/import-adt", {
      method: "POST",
      body: secondFormData,
    })
    expect(secondResponse.status).toBe(201)
    const secondBook = await secondResponse.json()
    expect(secondBook).toMatchObject({
      label: "exported-book-2",
      sourceKind: "imported-adt",
    })
    expect(secondBook.projectId).not.toBe(body.projectId)
    expect(getBook("exported-book", tmpDir).projectId).toBe(body.projectId)
  })

  it("requires and persists a decision for an ambiguous external activity", async () => {
    const zip = createExportedAdtZip({
      editingContractVersion: 2,
      activityInventory: [],
      sectionType: "content",
      extraSectionHtml: '<input type="text" aria-label="Answer" />',
    })
    const app = createBookRoutes(tmpDir)
    const unresolvedForm = new FormData()
    unresolvedForm.append("zip", new Blob([zip], { type: "application/zip" }), "candidate.zip")
    const unresolved = await app.request("/books/import-adt", {
      method: "POST",
      body: unresolvedForm,
    })
    expect(unresolved.status).toBe(400)
    expect(await unresolved.text()).toContain("Review these activities before importing")

    const resolvedForm = new FormData()
    resolvedForm.append("zip", new Blob([zip], { type: "application/zip" }), "candidate.zip")
    resolvedForm.append("activityDecisions", JSON.stringify([{
      sectionId: "pg001_sec001",
      type: "activity_fill_in_the_blank",
    }]))
    const resolved = await app.request("/books/import-adt", {
      method: "POST",
      body: resolvedForm,
    })
    expect(resolved.status).toBe(201)

    const storage = createBookStorage("exported-book", tmpDir)
    expect(storage.getLatestNodeData("web-rendering", "pg001")?.data).toMatchObject({
      sections: [expect.objectContaining({
        sectionType: "activity_fill_in_the_blank",
        html: expect.stringContaining('data-section-type="activity_fill_in_the_blank"'),
      })],
    })
    expect(storage.getLatestNodeData("imported-activity-review", "book")?.data).toMatchObject({
      version: 1,
      decisions: [{ sectionId: "pg001_sec001", type: "activity_fill_in_the_blank" }],
    })
    storage.close()
  })
})

describe("POST /books/import", () => {
  it("reports a full disk as such, not as a damaged archive", async () => {
    const zip = createProjectZip("full-disk")
    const app = createBookRoutes(tmpDir)
    const realWrite = fs.writeFileSync
    const spy = vi.spyOn(fs, "writeFileSync").mockImplementation(((file: fs.PathOrFileDescriptor, ...rest: unknown[]) => {
      if (String(file).includes("images")) throw Object.assign(new Error("no space"), { code: "ENOSPC" })
      return (realWrite as (...args: unknown[]) => void)(file, ...rest)
    }) as typeof fs.writeFileSync)
    try {
      const formData = new FormData()
      formData.append("zip", new Blob([zip], { type: "application/zip" }), "full-disk.zip")
      const res = await app.request("/books/import", { method: "POST", body: formData })
      expect(res.status).toBe(507)
      expect(await res.text()).toContain("Not enough disk space")
    } finally {
      spy.mockRestore()
    }
    expect(fs.existsSync(path.join(tmpDir, "full-disk"))).toBe(false)
  })

  // F3: a backup with more entries than the old 10,000 cap imports.
  it("imports a backup with more than 10,000 entries and writes every file", async () => {
    const extraFiles: Record<string, Uint8Array> = {}
    for (let i = 0; i < 10_050; i++) extraFiles[`audio/clip-${i}.mp3`] = new Uint8Array([i % 256])
    const zip = createProjectZip("many-files", { extraFiles })
    const app = createBookRoutes(tmpDir)
    const formData = new FormData()
    formData.append("zip", new Blob([zip], { type: "application/zip" }), "many-files.zip")
    const res = await app.request("/books/import", { method: "POST", body: formData })
    expect(res.status).toBe(201)
    const label = (await res.json()).label as string
    expect(fs.readdirSync(path.join(tmpDir, label, "audio"))).toHaveLength(10_050)
    expect(fs.readFileSync(path.join(tmpDir, label, "audio", "clip-300.mp3"))[0]).toBe(300 % 256)
  }, 120_000)

  it("imports a valid project ZIP", async () => {
    const zip = createProjectZip("import-test")
    const app = createBookRoutes(tmpDir)
    const formData = new FormData()
    formData.append("zip", new Blob([zip], { type: "application/zip" }), "import-test.zip")
    const res = await app.request("/books/import", { method: "POST", body: formData })
    expect(res.status).toBe(201)
    const body = await res.json()
    expect(body.label).toBe("import-test")
    expect(body.title).toBe("Test Import")
    expect(body.hasSourcePdf).toBe(true)
    expect(fs.existsSync(path.join(tmpDir, "import-test", "import-test.db"))).toBe(true)
    expect(fs.existsSync(path.join(tmpDir, "import-test", "import-test.pdf"))).toBe(true)
  })

  it("auto-resolves label when book already exists", async () => {
    createTestBook("dupe-import")
    const zip = createProjectZip("dupe-import")
    const app = createBookRoutes(tmpDir)
    const formData = new FormData()
    formData.append("zip", new Blob([zip], { type: "application/zip" }), "dupe-import.zip")
    const res = await app.request("/books/import", { method: "POST", body: formData })
    expect(res.status).toBe(201)
    const body = await res.json()
    expect(body.label).toBe("dupe-import-2")
  })

  it("returns 400 when PDF is missing", async () => {
    const zip = createProjectZip("no-pdf-import", { omitPdf: true })
    const app = createBookRoutes(tmpDir)
    const formData = new FormData()
    formData.append("zip", new Blob([zip], { type: "application/zip" }), "no-pdf.zip")
    const res = await app.request("/books/import", { method: "POST", body: formData })
    expect(res.status).toBe(400)
    const text = await res.text()
    expect(text).toContain("Invalid project archive")
  })

  // F6: a book created by ADT import has no source PDF; its backup must restore.
  it("restores a PDF-less backup of a book created by ADT import, and the preview agrees", async () => {
    const identity = new TextEncoder().encode(JSON.stringify({
      version: 1,
      projectId: "02428003-16c2-4959-b931-a31d1642797c",
      sourceKind: "imported-adt",
      sourceFingerprint: "8".repeat(64),
      createdAt: "2026-11-15T19:52:38.546Z",
    }))
    const zip = createProjectZip("imported-book", {
      omitPdf: true,
      extraFiles: {
        ".adt-project.json": identity,
        ".adt-import-current.json": new TextEncoder().encode(JSON.stringify({ version: 1, revisionId: "rev" })),
      },
    })
    const app = createBookRoutes(tmpDir)
    const send = (route: string) => {
      const formData = new FormData()
      formData.append("zip", new Blob([zip], { type: "application/zip" }), "imported-book.zip")
      return app.request(route, { method: "POST", body: formData })
    }
    const preview = await send("/books/preview-import")
    expect(await preview.json()).toMatchObject({ hasSourcePdf: false, validationError: null })
    const imported = await send("/books/import")
    expect(imported.status).toBe(201)
    expect(await imported.json()).toMatchObject({ label: "imported-book", sourceKind: "imported-adt" })
  })

  it("flags a PDF-less backup of an ordinary book in the preview, not only on import", async () => {
    const zip = createProjectZip("no-pdf-preview", { omitPdf: true })
    const app = createBookRoutes(tmpDir)
    const formData = new FormData()
    formData.append("zip", new Blob([zip], { type: "application/zip" }), "no-pdf.zip")
    const res = await app.request("/books/preview-import", { method: "POST", body: formData })
    expect(await res.json()).toMatchObject({ validationError: expect.stringContaining(".pdf") })
  })

  it("returns 400 for non-ZIP data", async () => {
    const app = createBookRoutes(tmpDir)
    const formData = new FormData()
    formData.append("zip", new Blob(["not a zip"], { type: "application/zip" }), "bad.zip")
    const res = await app.request("/books/import", { method: "POST", body: formData })
    expect(res.status).toBe(400)
  })

  it("cleans up on failure", async () => {
    const zip = createProjectZip("cleanup-test", { corruptDb: true })
    const app = createBookRoutes(tmpDir)
    const formData = new FormData()
    formData.append("zip", new Blob([zip], { type: "application/zip" }), "cleanup-test.zip")
    const res = await app.request("/books/import", { method: "POST", body: formData })
    expect(res.status).toBe(500)
    expect(fs.existsSync(path.join(tmpDir, "cleanup-test"))).toBe(false)
  })
})

describe("GET /books/:label/export-adt", () => {
  it("rejects an index-only bundle instead of downloading an incomplete ZIP", async () => {
    createTestBook("adt-export")
    addPagesAndRenderings("adt-export", 1)
    const adtDir = path.join(tmpDir, "adt-export", "adt")
    fs.mkdirSync(adtDir, { recursive: true })
    fs.writeFileSync(path.join(adtDir, "index.html"), "<html></html>")
    const app = new Hono().onError(errorHandler).route("/", createBookRoutes(tmpDir))
    const res = await app.request("/books/adt-export/export-adt")
    expect(res.status).toBe(409)
  })

  it("returns 404 for missing book", async () => {
    const app = createBookRoutes(tmpDir)
    const res = await app.request("/books/ghost/export-adt")
    expect(res.status).toBe(404)
  })

  it("returns 400 when adt/ directory is missing", async () => {
    createTestBook("no-adt-dir")
    const app = createBookRoutes(tmpDir)
    const res = await app.request("/books/no-adt-dir/export-adt")
    expect(res.status).toBe(400)
  })
})

describe("GET /books/:label/images/:imageId", () => {
  function createBookWithImage(label: string, hash = "abc123"): void {
    const storage = createBookStorage(label, tmpDir)
    try {
      storage.putExtractedPage({
        pageId: `${label}_p1`,
        pageNumber: 1,
        text: "Page one",
        pageImage: {
          imageId: `${label}_p1_page`,
          buffer: Buffer.from("fake-png-data"),
          format: "png" as const,
          hash,
          width: 800,
          height: 600,
        },
        images: [],
      })
    } finally {
      storage.close()
    }
  }

  function createBookWithImagePath(
    label: string,
    imageId: string,
    imagePath: string
  ): void {
    const bookDir = path.join(tmpDir, label)
    fs.mkdirSync(bookDir, { recursive: true })
    const db = openBookDb(path.join(bookDir, `${label}.db`))
    db.run(
      "INSERT INTO pages (page_id, page_number, text) VALUES (?, ?, ?)",
      [`${label}_p1`, 1, "Page one"]
    )
    db.run(
      "INSERT INTO images (image_id, page_id, path, hash, width, height, source) VALUES (?, ?, ?, ?, ?, ?, ?)",
      [imageId, `${label}_p1`, imagePath, "hash", 100, 100, "extract"]
    )
    db.close()
  }

  it("returns image as PNG binary", async () => {
    createBookWithImage("img-book")
    const app = createBookRoutes(tmpDir)
    const res = await app.request("/books/img-book/images/img-book_p1_page")

    expect(res.status).toBe(200)
    expect(res.headers.get("Content-Type")).toBe("image/png")
    expect(res.headers.get("Cache-Control")).toBe("private, no-cache")
    expect(res.headers.get("ETag")).toBe('"abc123"')
    const buf = await res.arrayBuffer()
    expect(Buffer.from(buf).toString()).toBe("fake-png-data")
  })

  it("returns 304 when the extracted image hash is unchanged", async () => {
    createBookWithImage("img-book-etag")
    const app = createBookRoutes(tmpDir)
    const res = await app.request("/books/img-book-etag/images/img-book-etag_p1_page", {
      headers: { "If-None-Match": '"abc123"' },
    })

    expect(res.status).toBe(304)
    expect(res.headers.get("Cache-Control")).toBe("private, no-cache")
    expect(res.headers.get("ETag")).toBe('"abc123"')
  })

  it("does not return 304 for a legacy image with an empty hash", async () => {
    createBookWithImage("img-book-empty-hash", "")
    const app = createBookRoutes(tmpDir)
    const res = await app.request(
      "/books/img-book-empty-hash/images/img-book-empty-hash_p1_page",
      { headers: { "If-None-Match": '""' } }
    )

    expect(res.status).toBe(200)
    expect(res.headers.get("Cache-Control")).toBe("private, no-cache")
    expect(res.headers.get("ETag")).toBeNull()
    expect(Buffer.from(await res.arrayBuffer()).toString()).toBe("fake-png-data")
  })

  it("returns 404 for nonexistent image", async () => {
    createBookWithImage("img-book2")
    const app = createBookRoutes(tmpDir)
    const res = await app.request("/books/img-book2/images/no-such-image")
    expect(res.status).toBe(404)
  })

  it("returns 404 for nonexistent book", async () => {
    const app = createBookRoutes(tmpDir)
    const res = await app.request("/books/no-such-book/images/some-image")
    expect(res.status).toBe(404)
  })

  it("returns 400 for invalid label", async () => {
    const app = createBookRoutes(tmpDir)
    const res = await app.request("/books/-bad/images/some-image")
    expect(res.status).toBe(400)
  })

  it("returns image/jpeg content type for .jpeg paths", async () => {
    createBookWithImagePath("img-book-jpeg", "img-book-jpeg_p1_page", "images/photo.jpeg")
    const jpegPath = path.join(tmpDir, "img-book-jpeg", "images", "photo.jpeg")
    fs.mkdirSync(path.dirname(jpegPath), { recursive: true })
    fs.writeFileSync(jpegPath, Buffer.from("fake-jpeg-data"))

    const app = createBookRoutes(tmpDir)
    const res = await app.request("/books/img-book-jpeg/images/img-book-jpeg_p1_page")

    expect(res.status).toBe(200)
    expect(res.headers.get("Content-Type")).toBe("image/jpeg")
  })

  it("returns image/jpeg content type for uppercase .JPG paths", async () => {
    createBookWithImagePath("img-book-jpg-up", "img-book-jpg-up_p1_page", "images/photo.JPG")
    const jpgPath = path.join(tmpDir, "img-book-jpg-up", "images", "photo.JPG")
    fs.mkdirSync(path.dirname(jpgPath), { recursive: true })
    fs.writeFileSync(jpgPath, Buffer.from("fake-jpg-data"))

    const app = createBookRoutes(tmpDir)
    const res = await app.request("/books/img-book-jpg-up/images/img-book-jpg-up_p1_page")

    expect(res.status).toBe(200)
    expect(res.headers.get("Content-Type")).toBe("image/jpeg")
  })

  it("returns 400 for escaped image paths from DB", async () => {
    createBookWithImagePath("img-book3", "img-book3_p1_page", "../outside.png")
    const app = createBookRoutes(tmpDir)
    const res = await app.request("/books/img-book3/images/img-book3_p1_page")
    expect(res.status).toBe(400)
  })
})

describe("GET /books/:label/captioned-images", () => {
  function setupBook(label: string): void {
    const storage = createBookStorage(label, tmpDir)
    try {
      storage.putExtractedPage({
        pageId: "pg001",
        pageNumber: 1,
        text: "p1",
        pageImage: {
          imageId: "pg001_page",
          buffer: Buffer.from("page"),
          format: "png" as const,
          hash: "h",
          width: 800,
          height: 600,
        },
        images: [
          { imageId: "pg001_im001", buffer: Buffer.from("a"), format: "png" as const, hash: "h1", width: 100, height: 100 },
          { imageId: "pg001_im002", buffer: Buffer.from("b"), format: "png" as const, hash: "h2", width: 100, height: 100 },
        ],
      })
      storage.putNodeData("image-captioning", "pg001", {
        captions: [
          { imageId: "pg001_im001", caption: "First caption" },
          { imageId: "pg001_im002", caption: "Second caption" },
        ],
      })
      storage.putTranslatedImage({
        sourceImageId: "pg001_im001",
        pageId: "pg001",
        languageCode: "es",
        buffer: Buffer.from("var"),
        width: 100,
        height: 100,
      })
    } finally {
      storage.close()
    }
  }

  it("lists images that have captions and excludes translate variants", async () => {
    setupBook("cap-book")
    const app = createBookRoutes(tmpDir)
    const res = await app.request("/books/cap-book/captioned-images")
    expect(res.status).toBe(200)
    const body = await res.json() as { images: Array<{ imageId: string; caption: string }> }
    const ids = body.images.map((i) => i.imageId).sort()
    expect(ids).toEqual(["pg001_im001", "pg001_im002"])
    expect(body.images.find((i) => i.imageId === "pg001_im001")?.caption).toBe("First caption")
  })

  it("uses the restored caption version instead of MAX(version)", async () => {
    setupBook("cap-restored")
    const storage = createBookStorage("cap-restored", tmpDir)
    try {
      storage.putNodeData("image-captioning", "pg001", {
        captions: [
          { imageId: "pg001_im001", caption: "Superseded caption", decorative: true },
          { imageId: "pg001_im002", caption: "Newer second caption" },
        ],
      })
      expect(storage.setCurrentNodeVersion("image-captioning", "pg001", 1)).toBe(true)
    } finally {
      storage.close()
    }

    const app = createBookRoutes(tmpDir)
    const res = await app.request("/books/cap-restored/captioned-images")
    expect(res.status).toBe(200)
    const body = await res.json() as { images: Array<{ imageId: string; caption: string }> }
    expect(body.images.find((i) => i.imageId === "pg001_im001")?.caption).toBe("First caption")
    expect(body.images.find((i) => i.imageId === "pg001_im002")?.caption).toBe("Second caption")
  })

  it("returns 404 for missing book", async () => {
    const app = createBookRoutes(tmpDir)
    const res = await app.request("/books/no-such/captioned-images")
    expect(res.status).toBe(404)
  })

  it("returns empty list when no image-captioning data exists", async () => {
    const storage = createBookStorage("nocaps", tmpDir)
    storage.close()
    const app = createBookRoutes(tmpDir)
    const res = await app.request("/books/nocaps/captioned-images")
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ images: [] })
  })
})

describe("GET /books/:label/translated-images", () => {
  it("parses sourceImageId and language from translated image ids", async () => {
    const storage = createBookStorage("tr-book", tmpDir)
    try {
      storage.putExtractedPage({
        pageId: "pg001",
        pageNumber: 1,
        text: "p1",
        pageImage: {
          imageId: "pg001_page",
          buffer: Buffer.from("p"),
          format: "png" as const,
          hash: "h",
          width: 800,
          height: 600,
        },
        images: [
          { imageId: "pg001_im001", buffer: Buffer.from("a"), format: "png" as const, hash: "h1", width: 100, height: 100 },
        ],
      })
      for (const lang of ["es", "fr", "pt-BR"]) {
        storage.putTranslatedImage({
          sourceImageId: "pg001_im001",
          pageId: "pg001",
          languageCode: lang,
          buffer: Buffer.from(`v-${lang}`),
          width: 100,
          height: 100,
        })
      }
    } finally {
      storage.close()
    }

    const app = createBookRoutes(tmpDir)
    const res = await app.request("/books/tr-book/translated-images")
    expect(res.status).toBe(200)
    const body = await res.json() as {
      images: Array<{ imageId: string; sourceImageId: string; language: string }>
    }
    const byLang = Object.fromEntries(body.images.map((i) => [i.language, i.sourceImageId]))
    expect(byLang).toEqual({ es: "pg001_im001", fr: "pg001_im001", "pt-BR": "pg001_im001" })
  })

  it("returns empty list when no translated images exist", async () => {
    const storage = createBookStorage("empty-tr", tmpDir)
    storage.close()
    const app = createBookRoutes(tmpDir)
    const res = await app.request("/books/empty-tr/translated-images")
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ images: [] })
  })
})

describe("book admission before the first extraction", () => {
  function lifecycleApp(started: string[]) {
    const stageService = {
      getStatus: () => ({ active: null, queue: [] }),
      getQueuedStages: () => [],
      startStageRun: (label: string, options: StageRunOptions) => {
        options.beforeRun?.()
        started.push(label)
        return { status: "started" as const, id: "run-1" }
      },
    } as unknown as StageService
    const app = new Hono()
    app.onError(errorHandler)
    app.use("/books/:label", bookWriterMiddleware(tmpDir))
    app.use("/books/:label/*", bookWriterMiddleware(tmpDir))
    app.route("/", createBookRoutes(tmpDir, undefined, globalConfigPath))
    app.route("/", createStageRoutes(stageService, mockEventBus, mockDecisions, tmpDir, "", "", globalConfigPath))
    return app
  }
  const json = { "Content-Type": "application/json" }
  const runExtract = (app: Hono) => app.request("/books/fresh/stages/run", {
    method: "POST", headers: { ...json, "X-OpenAI-Key": "sk-test" }, body: JSON.stringify({ fromStage: "extract", toStage: "extract" }),
  })

  it("lets a new book run Extract, save settings and be deleted, then rejects stale work without recreating it", async () => {
    const started: string[] = []
    const app = lifecycleApp(started)
    const form = new FormData()
    form.set("label", "fresh")
    form.set("pdf", new File([Buffer.from("%PDF-1.4 test")], "fresh.pdf", { type: "application/pdf" }))
    expect((await app.request("/books", { method: "POST", body: form })).status).toBe(201)
    // The database is created by the first extraction, not by book creation.
    expect(fs.existsSync(path.join(tmpDir, "fresh", "fresh.db"))).toBe(false)

    const first = await runExtract(app)
    expect(first.status, await first.clone().text()).toBe(200)
    expect(started).toEqual(["fresh"])
    const config = await app.request("/books/fresh/config", { method: "PUT", headers: json, body: JSON.stringify({ config: { output_languages: ["en"] } }) })
    expect(config.status, await config.clone().text()).toBe(200)
    expect((await app.request("/books/fresh", { method: "DELETE" })).status).toBe(200)
    expect(fs.existsSync(path.join(tmpDir, "fresh"))).toBe(false)

    expect((await runExtract(app)).status).toBe(404)
    expect(fs.existsSync(path.join(tmpDir, "fresh"))).toBe(false)
    expect(started).toEqual(["fresh"])
  })

  it("admits the collection-level ADT import instead of resolving it as a book label", async () => {
    const form = new FormData()
    form.append("zip", new File([new Uint8Array([1, 2, 3])], "not-an-adt.zip"))
    const res = await lifecycleApp([]).request("/books/import-adt", { method: "POST", body: form })
    expect(res.status).toBe(400)
  })

  it("still rejects a folder recreated without its database or source PDF", async () => {
    const started: string[] = []
    const app = lifecycleApp(started)
    // A stale writer lease can recreate an empty book directory after deletion.
    fs.mkdirSync(path.join(tmpDir, "fresh"))
    fs.writeFileSync(path.join(tmpDir, "fresh", ".book-writer.json"), "{}")
    expect((await runExtract(app)).status).toBe(404)
    expect((await app.request("/books/fresh/config", { method: "PUT", headers: json, body: JSON.stringify({ config: {} }) })).status).toBe(404)
    expect(fs.existsSync(path.join(tmpDir, "fresh", "fresh.db"))).toBe(false)
    expect(started).toEqual([])
  })

  it.each(["escaping-link", "dangling-link", "directory"])("does not let a valid source PDF mask an invalid database path (%s)", async (kind) => {
    const started: string[] = []
    const app = lifecycleApp(started)
    const bookDir = path.join(tmpDir, "fresh")
    fs.mkdirSync(bookDir)
    fs.writeFileSync(path.join(bookDir, "fresh.pdf"), "%PDF-1.4 fixture")
    const database = path.join(bookDir, "fresh.db")
    const outside = path.join(tmpDir, "outside.db")
    fs.writeFileSync(outside, "external data must remain unchanged")
    if (kind === "directory") fs.mkdirSync(database)
    else fs.symlinkSync(kind === "escaping-link" ? outside : path.join(bookDir, "missing.db"), database)

    expect((await runExtract(app)).status).toBe(404)
    expect((await app.request("/books/fresh/config", { method: "PUT", headers: json, body: JSON.stringify({ config: {} }) })).status).toBe(404)
    expect(started).toEqual([])
    expect(fs.readFileSync(outside, "utf8")).toBe("external data must remain unchanged")
    expect(fs.existsSync(path.join(bookDir, "config.yaml"))).toBe(false)
    expect(fs.existsSync(path.join(bookDir, "missing.db"))).toBe(false)
    expect(fs.lstatSync(database).isSymbolicLink()).toBe(kind !== "directory")
  })

  it("rejects a cross-book database alias before metadata can modify its real SQLite target", async () => {
    createTestBook("outside")
    const original = createBookStorage("outside", tmpDir)
    const before = original.getLatestNodeData("metadata", "book")
    original.close()
    const bookDir = path.join(tmpDir, "fresh")
    fs.mkdirSync(bookDir)
    fs.writeFileSync(path.join(bookDir, "fresh.pdf"), "%PDF-1.4 fixture")
    fs.symlinkSync(path.join(tmpDir, "outside", "outside.db"), path.join(bookDir, "fresh.db"))
    const app = lifecycleApp([])
    const response = await app.request("/books/fresh/metadata", { method: "PUT", headers: json,
      body: JSON.stringify({ title: "Unexpected cross-book write", authors: [], publisher: null, language_code: "en" }) })
    expect(response.status).toBe(404)
    const retained = createBookStorage("outside", tmpDir)
    try { expect(retained.getLatestNodeData("metadata", "book")).toEqual(before) }
    finally { retained.close() }
  })
})

it.each(["[broken", "- a\n- b", "not a mapping"])("config GET returns the shared localizable error for malformed overrides: %s", async raw => {
  createTestBook("bad-config")
  const file = path.join(tmpDir, "bad-config", "config.yaml")
  fs.writeFileSync(file, raw)
  const app = new Hono().onError(errorHandler).route("/", createBookRoutes(tmpDir))
  const response = await app.request("/books/bad-config/config")
  expect(response.status).toBe(409)
  expect(await response.json()).toMatchObject({ code: "BOOK_CONFIG_INVALID" })
  expect(fs.readFileSync(file, "utf8")).toBe(raw)
})
