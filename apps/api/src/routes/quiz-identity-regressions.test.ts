import { beforeEach, afterEach, describe, it, expect, vi } from "vitest"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { Hono } from "hono"
import { createBookStorage, writeSectioningLifecycle } from "@adt/storage"
import { buildTextCatalog, packageAdtWeb, packageWebpub, packageEpub, saveQuizOutput, assertQuizGenerationCapacity } from "@adt/pipeline"
import { formatQuizId, QuizIdExhaustedError, type Quiz, type QuizGenerationOutput } from "@adt/types"
import { createQuizRoutes } from "./quizzes.js"
import { createPageRoutes } from "./pages.js"
import { createAdtPreviewRoutes } from "./adt-preview.js"
import { errorHandler } from "../middleware/error-handler.js"
import { createDebugRoutes } from "./debug.js"
import { makeBeforeRun } from "./stages.js"
import { createStageRunner } from "../services/stage-runner.js"

// Providers are stubbed. Capacity-failure tests additionally inject a guard
// failure rather than materializing an impossible number of stored quizzes.
// Normal scenarios call the real guard; SQLite, generation and exports are real.
vi.mock("@adt/pipeline", async (importOriginal) => {
  const original = await importOriginal<typeof import("@adt/pipeline")>()
  return { ...original, assertQuizGenerationCapacity: vi.fn(original.assertQuizGenerationCapacity) }
})
vi.mock("@adt/llm", async (importOriginal) => {
  const original = await importOriginal<typeof import("@adt/llm")>()
  return {
    ...original,
    createLLMModel: () => ({
      generateObject: generateObjectMock,
    }),
    createTTSSynthesizer: () => ({ synthesize: synthesizeMock }),
  }
})

const { generateObjectMock, synthesizeMock } = vi.hoisted(() => ({
  generateObjectMock: vi.fn(),
  synthesizeMock: vi.fn(),
}))
const generatedResponse = {
  object: {
    question: "New replacement question",
    reasoning: "review fixture",
    options: [
      { text: "a", explanation: "a-why" },
      { text: "b", explanation: "b-why" },
      { text: "c", explanation: "c-why" },
    ],
    answer_index: 0,
  },
}

const label = "quiz-identity"
let root: string
let app: Hono
let assets: string
let configPath: string
const quiz = (question: string, quizId?: string, afterPageId = "pg001"): Quiz => ({
  ...(quizId === undefined ? {} : { quizId }), quizIndex: 0,
  afterPageId, pageIds: [afterPageId], question,
  options: ["a", "b", "c"].map((text) => ({ text, explanation: text + "-why" })),
  answerIndex: 0, reasoning: "review fixture", source: "ai",
})
const output = (quizzes: Quiz[]): QuizGenerationOutput => ({
  generatedAt: "2026-01-01T00:00:00.000Z", language: "en", pagesPerQuiz: 3, quizzes,
})
function useStorage<T>(fn: (s: ReturnType<typeof createBookStorage>) => T): T {
  const s = createBookStorage(label, root)
  try { return fn(s) } finally { s.close() }
}
function seed(quizzes: Quiz[]) {
  useStorage((s) => s.putNodeData("quiz-generation", "book", output(quizzes)))
}
function stored(): QuizGenerationOutput {
  return useStorage((s) => s.getLatestNodeData("quiz-generation", "book")!.data as QuizGenerationOutput)
}
async function put(quizzes: Quiz[]) {
  return app.request(`/books/${label}/quizzes`, {
    method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...output(quizzes), baseVersion: useStorage((s) => s.getLatestNodeData("quiz-generation", "book")?.version ?? 0) }),
  })
}
async function exportBook() {
  const storage = createBookStorage(label, root)
  try {
    return await packageAdtWeb(storage, {
      bookDir: path.join(root, label), label, language: "en", outputLanguages: ["en"],
      title: "Review book", webAssetsDir: assets,
    })
  } finally { storage.close() }
}
beforeEach(() => {
  vi.mocked(assertQuizGenerationCapacity).mockReset()
  generateObjectMock.mockReset().mockResolvedValue(generatedResponse)
  synthesizeMock.mockReset().mockImplementation(async ({ input }: { input: string }) => Buffer.from(`AUDIO-FIXTURE: ${input}`))
  root = fs.mkdtempSync(path.join(os.tmpdir(), "adt-quiz-identity-"))
  configPath = path.join(root, "config.yaml")
  fs.writeFileSync(configPath, "role_types: { section_text: Text }\nstructure_types: { paragraph: Paragraph }\nediting_language: en\nquiz_generation: { pages_per_quiz: 3 }\nspeech: { model: 'gpt-4o-mini-tts', voice: alloy }\n")
  assets = path.join(root, "assets")
  fs.mkdirSync(assets)
  for (const f of ["base.bundle.min.js", "base.bundle.local.js", "activities.bundle.local.js"]) {
    fs.writeFileSync(path.join(assets, f), "window.__review = true;")
  }
  fs.writeFileSync(path.join(assets, "fonts.css"), "body { font-family: serif; }")
  fs.mkdirSync(path.join(assets, "libs/fontawesome/css"), { recursive: true })
  fs.writeFileSync(path.join(assets, "libs/fontawesome/css/all.min.css"), "/* test icons */")
  fs.writeFileSync(path.join(assets, "tailwind_css.css"), "@tailwind base;\n@tailwind components;\n@tailwind utilities;\n")
  useStorage((s) => {
    for (let n = 1; n <= 2; n++) {
      const pageId = `pg00${n}`
      s.putExtractedPage({
        pageId, pageNumber: n, text: `Page ${n}`,
        pageImage: { imageId: `${pageId}_page`, buffer: Buffer.from("fixture"), format: "png", hash: `hash-${n}`, width: 100, height: 100 },
        images: [],
      })
      s.putNodeData("web-rendering", pageId, { sections: [{ sectionIndex: 0, sectionType: "content", reasoning: "ok", html: `<div>Page ${n}</div>` }] })
      s.putNodeData("page-sectioning", pageId, {
        reasoning: "ok", sections: [{ sectionId: `${pageId}_sec001`, sectionType: "content", nodes: [], backgroundColor: "#fff", textColor: "#000", pageNumber: n, isPruned: false }],
      })
    }
  })
  app = new Hono()
  app.onError(errorHandler)
  app.route("/", createQuizRoutes(root, path.resolve("prompts"), configPath))
  app.route("/", createAdtPreviewRoutes(root, assets, configPath))
  app.route("/", createDebugRoutes(root, path.resolve("prompts"), configPath))
})
afterEach(() => fs.rmSync(root, { recursive: true, force: true }))

describe("quiz identity across API edits and exports", () => {
  it("does not give a legacy replacement the removed quiz's catalog and audio identity", async () => {
    seed([quiz("Original question"), quiz("Survivor", undefined, "pg002")])
    const audioDir = path.join(root, label, "audio/en")
    fs.mkdirSync(audioDir, { recursive: true })
    fs.writeFileSync(path.join(audioDir, "qz001_que.mp3"), "AUDIO-FIXTURE: Original question")
    useStorage((s) => {
      s.putNodeData("core-tts-catalog", "en", {
        language: "en", generatedAt: "2026-01-01T00:00:00.000Z", entries: [{
          id: "qz001_que", displayText: "Original question", speechText: "Original question",
          changed: false, transformations: [], status: "ready",
          generation: { mode: "unchanged", generatedAt: "2026-01-01T00:00:00.000Z", enabledTransformations: [], sourceTextHash: "old-source", contextHash: "old-context" },
        }],
      })
      s.putNodeData("tts", "en", { entries: [{ textId: "qz001_que", language: "en", fileName: "qz001_que.mp3", voice: "alloy", model: "gpt-4o-mini-tts", cached: false }] })
    })
    const res = await app.request(`/books/${label}/quizzes/generate-one`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pageIds: ["pg001"], afterPageId: "pg001", placement: "replace", baseVersion: useStorage((s) => s.getLatestNodeData("quiz-generation", "book")?.version ?? 0) }),
    })
    expect(res.status).toBe(200)
    expect((await res.json()).quiz.quizId).toBe("qz003")
    const s = createBookStorage(label, root)
    let catalog
    try { catalog = await buildTextCatalog(s, []) } finally { s.close() }
    const questions = catalog.entries.filter((e) => e.id.endsWith("_que"))
    await exportBook()
    const locale = path.join(root, label, "adt/content/i18n/en")
    const texts = JSON.parse(fs.readFileSync(path.join(locale, "texts.json"), "utf8"))
    const audioMap = JSON.parse(fs.readFileSync(path.join(locale, "audios.json"), "utf8"))
    expect(texts.qz003_que).toBe("New replacement question")
    expect(audioMap.qz003_que).toBeUndefined()
    expect(fs.readFileSync(path.join(audioDir, "qz001_que.mp3"), "utf8")).toBe("AUDIO-FIXTURE: Original question")
    expect(questions).not.toContainEqual({ id: "qz001_que", text: "New replacement question" })
    expect(stored().quizzes.map((q) => q.quizId)).toEqual(["qz003", "qz002"])
  })

  it("rejects duplicate quiz identities instead of silently overwriting one export page", async () => {
    const res = await put([quiz("First question", "qz001"), quiz("Second question", "qz001", "pg002")])
    expect(res.status).toBe(400)
  })

  it("does not let an API quizId overwrite a file outside the book during export", async () => {
    const outside = path.join(root, "outside-book.html")
    fs.writeFileSync(outside, "original outside-book content")
    const res = await put([quiz("Traversal question", "../../outside-book")])
    expect(res.status).toBe(400)
    expect(useStorage((s) => s.getLatestNodeData("quiz-generation", "book"))).toBeNull()
    expect(fs.readFileSync(outside, "utf8")).toBe("original outside-book content")
  })

  it("preserves identities when a legacy API client submits the same id-less payload twice", async () => {
    seed([quiz("One"), quiz("Two", undefined, "pg002")])
    const legacyBody = stored().quizzes
    expect((await put(legacyBody)).status).toBe(200)
    const firstIds = stored().quizzes.map((q) => q.quizId)
    expect((await put(legacyBody)).status).toBe(200)
    const secondIds = stored().quizzes.map((q) => q.quizId)
    expect(secondIds).toEqual(firstIds)
  })

  it("previews sparse stable ids, serves the matching manifest, and 404s a retired id", async () => {
    seed([quiz("First sparse question", "qz004"), quiz("Second sparse question", "qz003", "pg002")])
    const pages = await app.request(`/books/${label}/adt-preview/content/pages.json`)
    expect(pages.status).toBe(200)
    expect(await pages.json()).toEqual(expect.arrayContaining([
      { section_id: "qz004", href: "qz004.html" }, { section_id: "qz003", href: "qz003.html" },
    ]))
    const preview = await app.request(`/books/${label}/adt-preview/qz004.html`)
    expect(preview.status).toBe(200)
    expect(await preview.text()).toContain("First sparse question")
    expect((await app.request(`/books/${label}/adt-preview/qz001.html`)).status).toBe(404)
  })
})

async function runStage(stage: "quizzes" | "speech") {
  await createStageRunner().run(label, {
    booksDir: root, promptsDir: path.resolve("prompts"), configPath,
    credentials: { openai: { apiKey: "test-fixture" } }, fromStage: stage, toStage: stage,
  }, { emit: () => {} })
}

function history() {
  return useStorage((s) => s.getAllNodeVersions("quiz-generation", "book"))
}

describe("quiz identity validation and legacy compatibility", () => {
  it("keeps option corrections with their stable IDs through reordering and never assigns them to a new option", async () => {
    seed([quiz("Question", "qz001")])
    expect((await put(stored().quizzes)).status).toBe(200)
    const original = stored().quizzes[0]
    const correctedId = original.options[0].optionId!
    useStorage((s) => s.putNodeData("text-catalog-translation", "fr", { entries: [{ id: correctedId, text: "Correction conservée", source: "manual" }], generatedAt: "before" }))
    const reordered = { ...original, options: [original.options[2], original.options[0], original.options[1]], answerIndex: 1 }
    expect((await put([reordered])).status).toBe(200)
    expect(stored().quizzes[0].options[1].optionId).toBe(correctedId)
    const replacement = { ...reordered, options: [{ text: "Brand new", explanation: "Different explanation" }, ...reordered.options.slice(1)] }
    expect((await put([replacement])).status).toBe(200)
    const current = stored().quizzes[0]
    expect(current.options[0].optionId).not.toBe(original.options[2].optionId)
    expect(current.options[1].optionId).toBe(correctedId)
    const db = createBookStorage(label, root)
    let catalog
    try { catalog = await buildTextCatalog(db, []) } finally { db.close() }
    expect(catalog.entries.find((entry) => entry.id === correctedId)?.text).toBe("a")
    expect(useStorage((s) => s.getLatestNodeData("text-catalog-translation", "fr")!.data)).toMatchObject({ entries: [{ id: correctedId, text: "Correction conservée", source: "manual" }] })
  })

  it.each(["qz000", "qz1", "qz0001", "qz9007199254740992", "", "../qz001", "qz001\n", "qz1000\n", "qz001\r"])("rejects noncanonical id %j without a version write", async (id) => {
    seed([quiz("Original", "qz001")])
    expect((await put([quiz("Changed", id)])).status).toBe(400)
    expect(history()).toHaveLength(1)
    expect(stored().quizzes[0].question).toBe("Original")
  })

  it.each([
    [quiz("Unsafe", "../../outside-book")],
    [quiz("First", "qz001"), quiz("Collision", "qz001")],
    [quiz("Explicit", "qz002"), quiz("Legacy collision")],
  ])("rejects corrupt imported identities before touching an existing export (%#)", async (...quizzes) => {
    seed(quizzes)
    const adt = path.join(root, label, "adt")
    fs.mkdirSync(adt)
    fs.writeFileSync(path.join(adt, "index.html"), "previous successful export")
    const outside = path.join(root, "outside-book.html")
    fs.writeFileSync(outside, "outside original")
    await expect(exportBook()).rejects.toThrow(/quiz id/i)
    expect(fs.readFileSync(path.join(adt, "index.html"), "utf8")).toBe("previous successful export")
    expect(fs.readFileSync(outside, "utf8")).toBe("outside original")
    const storage = createBookStorage(label, root)
    try { await expect(buildTextCatalog(storage, [])).rejects.toThrow(/quiz id/i) }
    finally { storage.close() }
    expect((await app.request(`/books/${label}/adt-preview/content/pages.json`)).status).toBe(500)
  })

  it("rejects ambiguous ID-less content edits but permits an explicit edit", async () => {
    seed([quiz("Original")])
    expect((await put([quiz("Changed")])).status).toBe(400)
    expect(history()).toHaveLength(1)
    expect((await put([quiz("Changed", "qz001")])).status).toBe(200)
    expect(stored().quizzes[0]).toMatchObject({ question: "Changed", quizId: "qz001" })
  })

  it("preserves legacy identities through deletion, reordering, retry and append", async () => {
    const quizzes = [quiz("One"), quiz("Two"), quiz("Three")]
    seed(quizzes)
    const reordered = [quizzes[2], quizzes[1]]
    expect((await put(reordered)).status).toBe(200)
    expect(stored().quizzes.map((q) => q.quizId)).toEqual(["qz003", "qz002"])
    expect((await put([...reordered, quiz("Four")])).status).toBe(200)
    expect((await put([...reordered, quiz("Four")])).status).toBe(200)
    expect(stored().quizzes.map((q) => q.quizId)).toEqual(["qz003", "qz002", "qz004"])
    expect(stored().quizzes.map((q) => q.quizIndex)).toEqual([0, 1, 2])
    expect((await put([quiz("Cannot resurrect", "qz001")])).status).toBe(400)
  })

  it("accepts exact ID-less retries even when the unchanged set contains identical quizzes", async () => {
    const original = [quiz("Same"), quiz("Same")]
    seed(original)
    expect((await put(original)).status).toBe(200)
    expect((await put(original)).status).toBe(200)
    expect(stored().quizzes.map((q) => q.quizId)).toEqual(["qz001", "qz002"])
  })

  it("rejects ID-less duplicate-content ambiguity instead of guessing identity", async () => {
    seed([quiz("Same"), quiz("Same")])
    expect((await put([quiz("Same")])).status).toBe(400)
    expect(history()).toHaveLength(1)
  })

  it("does not let PUT race an active full-stage generation", async () => {
    seed([quiz("Original", "qz001")])
    useStorage((s) => s.markStepStarted("quiz-generation"))
    expect((await put([quiz("Changed", "qz001")])).status).toBe(409)
    expect(history()).toHaveLength(1)
  })

  it("rechecks stage activity after the generate-one model call completes", async () => {
    seed([quiz("Original", "qz001")])
    generateObjectMock.mockImplementationOnce(async () => {
      useStorage((s) => s.markStepStarted("quiz-generation"))
      return generatedResponse
    })
    const response = await app.request(`/books/${label}/quizzes/generate-one`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pageIds: ["pg001"], afterPageId: "pg001", placement: "replace", baseVersion: useStorage((s) => s.getLatestNodeData("quiz-generation", "book")?.version ?? 0) }),
    })
    expect(response.status).toBe(409)
    expect(history()).toHaveLength(1)
  })

  it("allocates qz1000 after the first 999 identities have been retired", async () => {
    seed(Array.from({ length: 999 }, (_, i) => quiz(`Question ${i}`, formatQuizId(i + 1))))
    expect((await put([])).status).toBe(200)
    expect((await put([quiz("New")])).status).toBe(200)
    expect(history()).toHaveLength(3)
    expect(stored().quizzes).toEqual([expect.objectContaining({ quizId: "qz1000" })])
  })

  it("normalizes history comparison without rewriting legacy debug data", async () => {
    seed([quiz("One"), quiz("Two")])
    expect((await put(stored().quizzes))).toHaveProperty("status", 200)
    const url = `/books/${label}/debug/versions/quiz-generation/book?includeData=true`
    const raw = await (await app.request(url)).json()
    expect(raw.versions[1].data.quizzes[0].quizId).toBeUndefined()
    const resolved = await (await app.request(`${url}&resolveQuizIds=true`)).json()
    expect(resolved.versions[1].data.quizzes.map((q: Quiz) => q.quizId)).toEqual(["qz001", "qz002"])
    expect(resolved.versions[0].data.quizzes).toEqual(resolved.versions[1].data.quizzes.map((q: Quiz, quizIndex: number) => ({ ...q, quizIndex })))
    expect(history()).toHaveLength(2)
    useStorage((s) => s.clearNodesByType(["quiz-generation"]))
    const cleared = await (await app.request(`${url}&resolveQuizIds=true`)).json()
    expect(cleared.versions[0].data).toBeNull()
    expect((await (await app.request(`/books/${label}/quizzes`)).json()).quizzes).toBeNull()
  })
})

describe("full-stage quiz regeneration", () => {
  // Re-scoped by SPEC-0001 B6 (B6.9): fresh identities on reruns without usable
  // generation evidence. Legacy AI quizzes have no receipt and stay as extras.
  it("allocates fresh IDs on reruns without usable evidence and after rollback, even for identical model output", async () => {
    seed([quiz("Legacy one"), quiz("Legacy two")])
    makeBeforeRun(label, "quizzes", "quizzes", root)()
    await runStage("quizzes")
    expect(stored().quizzes.map((q) => q.quizId)).toEqual(["qz001", "qz002", "qz003"])
    useStorage((s) => s.clearNodesByType(["quiz-generation-evidence"]))
    makeBeforeRun(label, "quizzes", "quizzes", root)()
    await runStage("quizzes")
    expect(stored().quizzes.map((q) => q.quizId)).toEqual(["qz001", "qz002", "qz003", "qz004"])
    useStorage((s) => expect(s.setCurrentNodeVersion("quiz-generation", "book", 1)).toBe(true))
    expect(stored().quizzes[0].question).toBe("Legacy one")
    makeBeforeRun(label, "quizzes", "quizzes", root)()
    await runStage("quizzes")
    expect(stored().quizzes.map((q) => q.quizId)).toEqual(["qz001", "qz002", "qz005"])
    expect(history()).toHaveLength(4)
  })

  // SPEC-0001 B6 (B6.5 item 12): an ordinary run over unresolvable current
  // identities is refused with the existing typed identity error before any
  // provider call. Nothing is repaired, stamped, retired or written.
  it("refuses a run over corrupt current identities, keeping the extra, the manual quiz and history unchanged", async () => {
    seed([{ ...quiz("Mine", "qz001"), source: "manual" }, quiz("Added extra", "qz002", "pg002"), quiz("First", "qz003"), quiz("Duplicate", "qz003", "pg002")])
    const before = history()
    makeBeforeRun(label, "quizzes", "quizzes", root)()
    await expect(runStage("quizzes")).rejects.toThrow("Duplicate quiz id: qz003")
    expect(generateObjectMock).not.toHaveBeenCalled()
    expect(history()).toEqual(before)
    expect(useStorage((s) => s.getNodeItemIds("quiz-generation-evidence"))).toEqual([])
  })

  // SPEC-0001 B6: with no group, the AI quiz is no group's evidenced quiz and is
  // kept; the empty run is published once with evidence, then reused (AC-36).
  it("publishes an empty run once if no pages remain eligible, keeping its AI quiz and history", async () => {
    seed([quiz("Original", "qz001")])
    useStorage((s) => s.clearNodesByType(["web-rendering"]))
    makeBeforeRun(label, "quizzes", "quizzes", root)()
    await runStage("quizzes")
    expect(stored().quizzes).toEqual([expect.objectContaining({ quizId: "qz001", question: "Original", source: "ai" })])
    expect(history()).toHaveLength(2)
    makeBeforeRun(label, "quizzes", "quizzes", root)()
    await runStage("quizzes")
    expect(history()).toHaveLength(2)
    expect(generateObjectMock).not.toHaveBeenCalled()
  })

  it("regenerates past qz999 while retaining every prior version", async () => {
    seed(Array.from({ length: 999 }, (_, i) => quiz(`Question ${i}`, formatQuizId(i + 1))))
    makeBeforeRun(label, "quizzes", "quizzes", root)()
    await runStage("quizzes")
    expect(history()).toHaveLength(2)
    // The 999 legacy AI quizzes have no receipt and stay (SPEC-0001 B6 item 12).
    expect(stored().quizzes.map((q) => q.quizId).slice(-2)).toEqual(["qz999", "qz1000"])
    useStorage((s) => s.clearNodesByType(["quiz-generation-evidence"]))
    makeBeforeRun(label, "quizzes", "quizzes", root)()
    await runStage("quizzes")
    expect(stored().quizzes.map((q) => q.quizId).slice(-2)).toEqual(["qz1000", "qz1001"])
    expect(history()).toHaveLength(3)
  })

  it("reserves a removed legacy singleton and IDs from versions newer than a rollback", async () => {
    seed([quiz("Legacy")])
    seed([quiz("Newer", "qz002")])
    useStorage((s) => s.setCurrentNodeVersion("quiz-generation", "book", 1))
    const response = await app.request(`/books/${label}/quizzes/generate-one`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pageIds: ["pg001"], afterPageId: "pg001", placement: "replace", baseVersion: useStorage((s) => s.getLatestNodeData("quiz-generation", "book")?.version ?? 0) }),
    })
    expect(response.status).toBe(200)
    expect((await response.json()).quiz.quizId).toBe("qz003")
    expect(stored().quizzes).toEqual([expect.objectContaining({ quizId: "qz003" })])
  })

  it("keeps the previous quiz output and history if full generation fails", async () => {
    seed([quiz("Original", "qz001")])
    generateObjectMock.mockRejectedValue(new Error("model unavailable"))
    makeBeforeRun(label, "quizzes", "quizzes", root)()
    await expect(runStage("quizzes")).rejects.toThrow("model unavailable")
    expect(stored().quizzes[0]).toMatchObject({ question: "Original", quizId: "qz001" })
    expect(history()).toHaveLength(1)
    expect(useStorage((s) => s.getStepRuns()).find((s) => s.step === "quiz-generation")?.status).toBe("error")
  })

  it("reserves identities through retained reruns and refuses an unsafe extraction reset", async () => {
    seed([quiz("One"), quiz("Two")])
    makeBeforeRun(label, "storyboard", "storyboard", root, undefined, configPath)()
    expect(stored().quizzes.map(quiz => quiz.question)).toEqual(["One", "Two"])
    useStorage((s) => saveQuizOutput(s, output([quiz("Three")]), "replace"))
    expect(stored().quizzes[0].quizId).toBe("qz003")
    expect(makeBeforeRun(label, "extract", "quizzes", root, configPath)).toThrow(/preservation-safe|unknown-origin/)
    expect(stored().quizzes[0].quizId).toBe("qz003")
    useStorage((s) => saveQuizOutput(s, output([quiz("Four")]), "replace"))
    expect(stored().quizzes[0].quizId).toBe("qz004")
    expect(history()).toHaveLength(3)
  })

  it("cannot reuse or overwrite old manual audio when the full run preserves the speech manifest", async () => {
    seed([quiz("Original question", "qz001")])
    const audioDir = path.join(root, label, "audio/en")
    fs.mkdirSync(audioDir, { recursive: true })
    fs.writeFileSync(path.join(audioDir, "qz001_que.mp3"), "ORIGINAL MANUAL RECORDING")
    useStorage((s) => s.putNodeData("tts", "en", { entries: [{
      textId: "qz001_que", language: "en", fileName: "qz001_que.mp3",
      voice: "manual", model: "manual", provider: "manual", voiceSlot: "primary", cached: false,
    }] }))
    makeBeforeRun(label, "quizzes", "speech", root)()
    expect(useStorage((s) => s.getLatestNodeData("tts", "en"))).not.toBeNull()
    await runStage("quizzes")
    // The legacy qz001 has no receipt and stays with its recording (B6 item 12).
    expect(stored().quizzes.map((q) => q.quizId)).toEqual(["qz001", "qz002"])
    // Seed the intermediate ready catalog; the actual Speech runner, cache and
    // output writer execute below. Only the provider's audio bytes are stubbed.
    useStorage((s) => s.putNodeData("core-tts-catalog", "en", {
      language: "en", generatedAt: "2026-01-01T00:00:00.000Z", entries: [{
        id: "qz002_que", displayText: "New replacement question", speechText: "New replacement question",
        changed: false, transformations: [], status: "ready",
        generation: { mode: "unchanged", generatedAt: "2026-01-01T00:00:00.000Z", enabledTransformations: [], sourceTextHash: "new", contextHash: "new" },
      }],
    }))
    await runStage("speech")
    expect(synthesizeMock).toHaveBeenCalledWith(expect.objectContaining({ input: "New replacement question" }))

    expect(fs.readFileSync(path.join(audioDir, "qz001_que.mp3"), "utf8")).toBe("ORIGINAL MANUAL RECORDING")
    const tts = useStorage((s) => s.getLatestNodeData("tts", "en")!.data) as { entries: Array<{textId: string; provider: string; fileName: string}> }
    expect(tts.entries).toEqual(expect.arrayContaining([expect.objectContaining({ textId: "qz002_que", provider: "openai" })]))
    expect(fs.readFileSync(path.join(audioDir, tts.entries.find((entry) => entry.textId === "qz002_que")!.fileName), "utf8")).toBe("AUDIO-FIXTURE: New replacement question")
    useStorage((s) => s.setCurrentNodeVersion("quiz-generation", "book", 1))
    expect(stored().quizzes[0].question).toBe("Original question")
    expect(fs.readFileSync(path.join(audioDir, "qz001_que.mp3"), "utf8")).toBe("ORIGINAL MANUAL RECORDING")
  })
})


describe("recoverable inactive quiz history", () => {
  it("exposes history while keeping invalidated output absent, and restores without allocating IDs", async () => {
    app.route("/", createPageRoutes(root, path.resolve("prompts"), assets, configPath))
    seed([quiz("Original", "qz1000")])
    // Explicit invalidation remains restorable; preparing Storyboard now retains quizzes.
    useStorage(s => s.clearNodesByType(["quiz-generation"]))
    expect(await (await app.request(`/books/${label}/quizzes`)).json()).toEqual({
      quizzes: null, version: null, historyVersion: 2,
    })
    const restore = await app.request(`/books/${label}/versions/quiz-generation/book/restore`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ version: 1, baseVersion: 2 }),
    })
    expect(restore.status).toBe(200)
    expect(await (await app.request(`/books/${label}/quizzes`)).json()).toMatchObject({
      version: 1, historyVersion: 1, quizzes: { quizzes: [{ quizId: "qz1000" }] },
    })
    expect(history()).toHaveLength(2)
    useStorage((s) => s.setCurrentNodeVersion("quiz-generation", "book", 2))
    expect(await (await app.request(`/books/${label}/quizzes`)).json()).toEqual({
      quizzes: null, version: null, historyVersion: 2,
    })
  })
})


describe("quiz allocation preflight", () => {
  it("rejects full generation before model calls or writes when capacity is insufficient", async () => {
    seed([quiz("Original", "qz001")])
    vi.mocked(assertQuizGenerationCapacity).mockImplementationOnce(() => { throw new QuizIdExhaustedError(1, 0) })
    makeBeforeRun(label, "quizzes", "quizzes", root)()
    await expect(runStage("quizzes")).rejects.toThrow("Not enough quiz IDs available: 1 requested, 0 remaining.")
    expect(assertQuizGenerationCapacity).toHaveBeenCalledWith(expect.anything(), 1)
    expect(generateObjectMock).not.toHaveBeenCalled()
    expect(history()).toHaveLength(1)
    expect(stored().quizzes[0].question).toBe("Original")
  })

  it("rejects generate-one before its model call, with a client error", async () => {
    seed([quiz("Original", "qz001")])
    vi.mocked(assertQuizGenerationCapacity).mockImplementationOnce(() => { throw new QuizIdExhaustedError(1, 0) })
    const response = await app.request(`/books/${label}/quizzes/generate-one`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pageIds: ["pg001"], afterPageId: "pg001", placement: "replace", baseVersion: useStorage((s) => s.getLatestNodeData("quiz-generation", "book")?.version ?? 0) }),
    })
    expect(response.status).toBe(400)
    expect(generateObjectMock).not.toHaveBeenCalled()
    expect(history()).toHaveLength(1)
  })

  it("rejects stale generation if another write publishes while the model is running", async () => {
    generateObjectMock.mockImplementationOnce(async () => {
      useStorage((s) => saveQuizOutput(s, output([quiz("Concurrent")]), "replace"))
      return generatedResponse
    })
    await expect(runStage("quizzes")).rejects.toThrow("Content changed")
    expect(stored().quizzes[0]).toMatchObject({ quizId: "qz001", question: "Concurrent" })
    expect(history()).toHaveLength(1)
  })
})

describe("wide quiz IDs in output formats", () => {
  it("keeps old IDs and carries qz1000/qz1001 through preview, web, WebPub and EPUB", async () => {
    const ids = ["qz999", "qz1000", "qz1001"]
    expect((await put(ids.map((id) => quiz(`Question ${id}`, id)))).status).toBe(200)
    const audioDir = path.join(root, label, "audio/en")
    fs.mkdirSync(audioDir, { recursive: true })
    for (const id of ids) fs.writeFileSync(path.join(audioDir, `${id}_que.mp3`), `AUDIO: ${id}`)
    useStorage((s) => {
      s.putNodeData("core-tts-catalog", "en", {
        language: "en", generatedAt: "2026-01-01T00:00:00.000Z", entries: ids.map((id) => ({
          id: `${id}_que`, displayText: `Question ${id}`, speechText: `Question ${id}`,
          changed: false, transformations: [], status: "ready",
          generation: { mode: "unchanged", generatedAt: "2026-01-01T00:00:00.000Z", enabledTransformations: [], sourceTextHash: id, contextHash: id },
        })),
      })
      s.putNodeData("tts", "en", { entries: ids.map((id) => ({
        textId: `${id}_que`, language: "en", fileName: `${id}_que.mp3`, voice: "manual",
        model: "manual", provider: "manual", voiceSlot: "primary", cached: false,
      })) })
    })
    for (const id of ids) {
      const preview = await app.request(`/books/${label}/adt-preview/${id}.html`)
      expect(preview.status).toBe(200)
      expect(await preview.text()).toContain(`Question ${id}`)
    }
    await exportBook()
    const bookDir = path.join(root, label)
    for (const id of ids) {
      const html = fs.readFileSync(path.join(bookDir, "adt", `${id}.html`), "utf8")
      expect(html).toContain(`${id}_que`)
      expect(html).toContain(`${id}_o0`)
      const locale = path.join(bookDir, "adt/content/i18n/en")
      const audioMap = JSON.parse(fs.readFileSync(path.join(locale, "audios.json"), "utf8"))
      expect(audioMap[`${id}_que`]).toBe(`${id}_que.mp3`)
      expect(fs.readFileSync(path.join(locale, "audio", audioMap[`${id}_que`]), "utf8")).toBe(`AUDIO: ${id}`)
      expect(fs.readFileSync(path.join(audioDir, `${id}_que.mp3`), "utf8")).toBe(`AUDIO: ${id}`)
    }
    const storage = createBookStorage(label, root)
    const options = { bookDir, label, language: "en", title: "Identity boundaries", webAssetsDir: assets }
    try {
      packageWebpub(storage, options)
      const manifest = JSON.parse(fs.readFileSync(path.join(bookDir, "webpub/manifest.json"), "utf8"))
      for (const id of ids) expect(manifest.readingOrder).toContainEqual(expect.objectContaining({ href: `${id}.html` }))
      packageEpub(storage, options)
      const pages = JSON.parse(fs.readFileSync(path.join(bookDir, "epub/OEBPS/content/pages.json"), "utf8"))
      for (const id of ids) {
        expect(pages).toContainEqual(expect.objectContaining({ section_id: id, href: `${id}.xhtml` }))
        expect(fs.readFileSync(path.join(bookDir, "epub/OEBPS", `${id}.xhtml`), "utf8")).toContain(`${id}_que`)
      }
      for (const formatRoot of ["webpub", "epub/OEBPS"]) {
        const locale = path.join(bookDir, formatRoot, "content/i18n/en")
        const audioMap = JSON.parse(fs.readFileSync(path.join(locale, "audios.json"), "utf8"))
        for (const id of ids) {
          expect(audioMap[`${id}_que`]).toBe(`${id}_que.mp3`)
          expect(fs.readFileSync(path.join(locale, "audio", audioMap[`${id}_que`]), "utf8")).toBe(`AUDIO: ${id}`)
        }
      }
    } finally { storage.close() }
  })
})

// REVIEWER-DESIGNED, NOT RUN. Append to:
// apps/api/src/routes/quiz-identity-regressions.test.ts
// Reuses real Hono/storage/generateQuiz plus existing controlled generateObject
// provider seam. This is caller-input isolation, not provider-cache accounting.
it.each([false, true])("generate-one excludes an explicitly reset JSON-null page (reset-only selection: %s)", async (resetOnly) => {
  const { protectedAuthoredRecords, resetSectioningStoryboard, sectioningReplacementSignature } = await import("@adt/pipeline")
  const retained = quiz("Preserved existing quiz", "qz001", "pg002")
  retained.options = retained.options.map((option, index) => ({ ...option, optionId: `qz001_o${index}` }))
  seed([retained])
  const before = useStorage(s => ({
    quizHistory: s.getAllNodeVersions("quiz-generation", "book"),
    neighborSource: s.getAllNodeVersions("page-sectioning", "pg002"),
    neighborRendering: s.getAllNodeVersions("web-rendering", "pg002"),
    resetSource: s.getAllNodeVersions("page-sectioning", "pg001"),
  }))
  useStorage(s => {
    const signature = sectioningReplacementSignature(s, label, root, configPath)
    resetSectioningStoryboard(s, {
      fromStage: "sectioning", toStage: "sectioning", replaceManual: true,
      protectedReplacements: protectedAuthoredRecords(s, signature).filter(record => record.node === "page-sectioning" && record.itemId === "pg001"),
    }, signature)
    expect(s.getLatestNodeData("web-rendering", "pg001")?.data).toBeNull()
  })
  generateObjectMock.mockClear()
  const response = await app.request(`/books/${label}/quizzes/generate-one`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      pageIds: resetOnly ? ["pg001"] : ["pg001", "pg002"], afterPageId: "pg002", placement: "after",
      baseVersion: useStorage(s => s.getLatestNodeData("quiz-generation", "book")!.version),
    }),
  })
  if (resetOnly) {
    expect(response.status, await response.clone().text()).toBe(400)
    // Client-safe missing-input refusal, not a raw null/schema exception.
    expect(await response.text()).not.toContain("Invalid web-rendering")
    expect(generateObjectMock).not.toHaveBeenCalled()
    expect(useStorage(s => s.getAllNodeVersions("quiz-generation", "book"))).toEqual(before.quizHistory)
  } else {
    expect(response.status, await response.clone().text()).toBe(200)
    const body = await response.json()
    expect(body.quiz.pageIds).toEqual(["pg002"])
    expect(generateObjectMock).toHaveBeenCalledTimes(1)
    expect(generateObjectMock.mock.calls[0][0].context.page_texts).toEqual([{ pageId: "pg002", text: "Page 2" }])
    expect(stored().quizzes.find(item => item.quizId === "qz001")).toEqual(before.quizHistory[0].data && (before.quizHistory[0].data as QuizGenerationOutput).quizzes[0])
    expect(useStorage(s => s.getAllNodeVersions("quiz-generation", "book").slice(0, before.quizHistory.length))).toEqual(before.quizHistory)
  }
  expect(useStorage(s => s.getAllNodeVersions("page-sectioning", "pg001"))).toEqual(before.resetSource)
  expect(useStorage(s => s.getLatestNodeData("web-rendering", "pg001")?.data)).toBeNull()
  expect(useStorage(s => s.getAllNodeVersions("page-sectioning", "pg002"))).toEqual(before.neighborSource)
  expect(useStorage(s => s.getAllNodeVersions("web-rendering", "pg002"))).toEqual(before.neighborRendering)
})

it.each(["edit", "insert", "replace"] as const)("allocates quizzes around section public aliases at every writer (%s)", async mode => {
  useStorage(s => {
    const row = s.getLatestNodeData("page-sectioning", "pg001")!
    const tree = row.data as import("@adt/types").PageSectioningOutput
    tree.sections[0].sectionId = "QZ001"
    s.putNodeData("page-sectioning", "pg001", tree)
  })
  if (mode === "edit") {
    const response = await put([quiz("New")])
    expect(response.status, await response.clone().text()).toBe(200)
  } else useStorage(s => saveQuizOutput(s, output([quiz("New")]), mode))
  expect(stored().quizzes[0].quizId).toBe("qz002")
  const before = useStorage(s => s.getNodeVersionFingerprint())
  expect((await put([quiz("Alias", "qz001")])).status).toBe(400)
  expect(useStorage(s => s.getNodeVersionFingerprint())).toEqual(before)
})

it("direct quiz preview omits imported aliases just as the manifest does", async () => {
  useStorage(s => {
    const row = s.getLatestNodeData("page-sectioning", "pg001")!
    const tree = row.data as import("@adt/types").PageSectioningOutput
    tree.sections[0].sectionId = "QZ001"
    s.putNodeData("page-sectioning", "pg001", tree)
  })
  seed([quiz("Imported", "qz001")])
  const before = useStorage(s => s.getNodeVersionFingerprint())
  expect((await app.request(`/books/${label}/adt-preview/qz001.html`)).status).toBe(404)
  expect(useStorage(s => s.getNodeVersionFingerprint())).toEqual(before)
})
