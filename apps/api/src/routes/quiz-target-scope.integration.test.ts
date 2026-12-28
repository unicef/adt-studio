import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { Hono } from "hono"
import { createBookStorage } from "@adt/storage"
import { generateQuiz, type QuizPageInput } from "@adt/pipeline"
import type { Quiz, QuizGenerationOutput } from "@adt/types"
import { createQuizRoutes } from "./quizzes.js"
import { errorHandler } from "../middleware/error-handler.js"

// #1205 B2 requested-versus-actual scope for ONE route: POST
// /books/:label/quizzes/generate-one. Real Hono, SQLite storage and the real
// generateQuiz run; generateQuiz is only wrapped to capture the admitted batch,
// and the provider seam returns a fixed answer (no provider calls).
vi.mock("@adt/pipeline", async (importOriginal) => {
  const original = await importOriginal<typeof import("@adt/pipeline")>()
  return { ...original, generateQuiz: vi.fn(original.generateQuiz) }
})
vi.mock("@adt/llm", async (importOriginal) => {
  const original = await importOriginal<typeof import("@adt/llm")>()
  return { ...original, createLLMModel: () => ({ generateObject: generateObjectMock }) }
})
type ProviderRequest = { context: { page_texts: PageText[] } }
const { generateObjectMock } = vi.hoisted(() => ({ generateObjectMock: vi.fn<(request: ProviderRequest) => Promise<unknown>>() }))

const label = "quiz-target-scope"
const PAGE_IDS = ["pg001", "pg002", "pg003", "pg004", "pg005"] as const
let root: string
let app: Hono

type PageText = { pageId: string; text: string }
type Storage = ReturnType<typeof createBookStorage>

function useStorage<T>(fn: (s: Storage) => T): T {
  const s = createBookStorage(label, root)
  try { return fn(s) } finally { s.close() }
}

function existingQuiz(quizId: string, afterPageId: string, source: Quiz["source"]): Quiz {
  return {
    quizId, quizIndex: 0, afterPageId, pageIds: [afterPageId],
    question: `Existing ${quizId} question`,
    options: ["a", "b", "c"].map((text, index) => ({ optionId: `${quizId}_o${index}`, text: `${quizId}-${text}`, explanation: `${quizId}-${text}-why` })),
    answerIndex: 1, reasoning: `Existing ${quizId} reasoning`, source,
  }
}

/** Neighbors stored in book order: AI at the placement anchor, AI on a selected
 *  source page, manual at the end. Positions are already sequential. */
function seedQuizzes(): QuizGenerationOutput {
  const quizzes = [
    existingQuiz("qz001", "pg001", "ai"),
    existingQuiz("qz002", "pg003", "ai"),
    existingQuiz("qz003", "pg005", "manual"),
  ].map((quiz, quizIndex) => ({ ...quiz, quizIndex }))
  const output: QuizGenerationOutput = { generatedAt: "2026-01-01T00:00:00.000Z", language: "en", pagesPerQuiz: 3, quizzes }
  useStorage((s) => s.putNodeData("quiz-generation", "book", output))
  return output
}

function pageNodeSnapshot() {
  return useStorage((s) => Object.fromEntries(PAGE_IDS.map((pageId) => [pageId, {
    rendering: s.getAllNodeVersions("web-rendering", pageId),
    sectioning: s.getAllNodeVersions("page-sectioning", pageId),
  }])))
}

function quizHistory() {
  return useStorage((s) => s.getAllNodeVersions("quiz-generation", "book"))
}

function latestQuizzes(): QuizGenerationOutput {
  return useStorage((s) => s.getLatestNodeData("quiz-generation", "book")!.data as QuizGenerationOutput)
}

async function generateOne(body: Record<string, unknown>) {
  const baseVersion = useStorage((s) => s.getLatestNodeData("quiz-generation", "book")?.version ?? 0)
  return app.request(`/books/${label}/quizzes/generate-one`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ baseVersion, ...body }),
  })
}

function admittedBatches(): string[][] {
  return vi.mocked(generateQuiz).mock.calls.map(([batch]: [QuizPageInput[], ...unknown[]]) => batch.map((page) => page.pageId))
}

function providerPageTexts(): PageText[][] {
  return generateObjectMock.mock.calls.map(([request]) => request.context.page_texts)
}

const withoutIndex = ({ quizIndex: _index, ...quiz }: Quiz) => quiz

beforeEach(() => {
  vi.mocked(generateQuiz).mockClear()
  generateObjectMock.mockReset().mockResolvedValue({
    object: {
      question: "Generated scoped question", reasoning: "Generated scoped reasoning",
      options: [
        { text: "x", explanation: "x-why" },
        { text: "y", explanation: "y-why" },
        { text: "z", explanation: "z-why" },
      ],
      answer_index: 0,
    },
  })
  root = fs.mkdtempSync(path.join(os.tmpdir(), "adt-quiz-target-scope-"))
  const configPath = path.join(root, "config.yaml")
  fs.writeFileSync(configPath, "role_types: { section_text: Text }\nstructure_types: { paragraph: Paragraph }\nediting_language: en\nquiz_generation: { pages_per_quiz: 3 }\n")
  useStorage((s) => {
    PAGE_IDS.forEach((pageId, index) => {
      const pageNumber = index + 1
      s.putExtractedPage({
        pageId, pageNumber, text: `Extract ${pageId}`,
        positionedText: { drawItems: [], pageWidth: 1, pageHeight: 1, renderWidth: 1, renderHeight: 1 },
        pageImage: { pageId, imageId: `${pageId}_page`, buffer: Buffer.from("fixture"), format: "png", hash: `hash-${pageId}`, width: 100, height: 100 },
        images: [],
      })
      s.putNodeData("page-sectioning", pageId, {
        reasoning: "fixture", sections: [{ sectionId: `${pageId}_sec001`, sectionType: "content", nodes: [], backgroundColor: "#fff", textColor: "#000", pageNumber, isPruned: false }],
      })
      // Every page starts rendered; the narrowing scenarios later invalidate
      // web-rendering so a requested page has no current render.
      s.putNodeData("web-rendering", pageId, { sections: [{ sectionIndex: 0, sectionType: "content", reasoning: "fixture", html: `<p>Rendered text of ${pageId}</p>` }] })
    })
  })
  app = new Hono()
  app.onError(errorHandler)
  app.route("/", createQuizRoutes(root, path.resolve("prompts"), configPath))
})

afterEach(() => fs.rmSync(root, { recursive: true, force: true }))

describe("generate-one requested versus actual scope (#1205 B2)", () => {
  it("admits only the requested pages and publishes one quiz at a separate anchor, neighbors retained (placement after)", async () => {
    const seeded = seedQuizzes()
    const historyBefore = quizHistory()
    const pagesBefore = pageNodeSnapshot()

    // Unordered with a duplicate; pg004 is an unselected decoy; pg001 is the
    // placement anchor and is NOT a requested source page.
    const response = await generateOne({ pageIds: ["pg003", "pg002", "pg003"], afterPageId: "pg001", placement: "after" })
    expect(response.status, await response.clone().text()).toBe(200)
    const body = await response.json() as { quiz: Quiz; version: number }

    // Admission: one generator call whose batch is the deduplicated requested
    // set in page order — no decoy, no anchor, no neighbor quiz's pages.
    expect(admittedBatches()).toEqual([["pg002", "pg003"]])
    expect(providerPageTexts()).toEqual([[
      { pageId: "pg002", text: "Rendered text of pg002" },
      { pageId: "pg003", text: "Rendered text of pg003" },
    ]])
    const promptText = JSON.stringify(generateObjectMock.mock.calls[0][0].context)
    expect(promptText).not.toContain("pg004")
    expect(promptText).not.toContain("pg001")

    // Publication: one new owner, sourced from the admitted batch, placed at
    // the requested anchor, with an id not present in this fixture's history.
    expect(body.quiz).toMatchObject({
      quizId: "qz004", afterPageId: "pg001", pageIds: ["pg002", "pg003"], source: "ai",
      question: "Generated scoped question", reasoning: "Generated scoped reasoning",
    })
    const after = latestQuizzes()
    expect(after.quizzes.map((quiz) => quiz.quizId)).toEqual(["qz001", "qz004", "qz002", "qz003"])
    expect(after.quizzes.map((quiz) => quiz.quizIndex)).toEqual([0, 1, 2, 3])
    expect(after.quizzes[1]).toEqual(body.quiz)

    // Neighbors keep identity and payload; only the documented aggregate
    // position (quizIndex) may move. Book-level settings are retained.
    for (const prior of seeded.quizzes) {
      expect(withoutIndex(after.quizzes.find((quiz) => quiz.quizId === prior.quizId)!)).toEqual(withoutIndex(prior))
    }
    expect({ generatedAt: after.generatedAt, language: after.language, pagesPerQuiz: after.pagesPerQuiz })
      .toEqual({ generatedAt: seeded.generatedAt, language: seeded.language, pagesPerQuiz: seeded.pagesPerQuiz })

    // History: exactly one appended book version; prior version rows keep
    // deep-equal payload/version (row equality, not file-byte proof).
    const historyAfter = quizHistory()
    expect(historyAfter).toHaveLength(historyBefore.length + 1)
    expect(historyAfter.slice(0, historyBefore.length)).toEqual(historyBefore)
    expect(body.version).toBe(historyAfter.at(-1)!.version)
    // Page node version rows (selected, decoy, anchor) stay deep-equal.
    expect(pageNodeSnapshot()).toEqual(pagesBefore)
  })

  it("replace placement drops only the quiz(zes) at the anchor; requested scope is unchanged", async () => {
    const seeded = seedQuizzes()
    const historyBefore = quizHistory()
    const pagesBefore = pageNodeSnapshot()

    // Only an AI quiz sits at pg001, so no protected ids need naming.
    const response = await generateOne({ pageIds: ["pg002"], afterPageId: "pg001", placement: "replace" })
    expect(response.status, await response.clone().text()).toBe(200)
    const body = await response.json() as { quiz: Quiz }

    expect(admittedBatches()).toEqual([["pg002"]])
    expect(providerPageTexts()).toEqual([[{ pageId: "pg002", text: "Rendered text of pg002" }]])
    expect(body.quiz).toMatchObject({ quizId: "qz004", afterPageId: "pg001", pageIds: ["pg002"], source: "ai" })

    const after = latestQuizzes()
    // qz001 (at the anchor) is replaced and its id is not reused; quizzes at
    // other positions survive (qz002 sits at pg003, outside this request).
    expect(after.quizzes.map((quiz) => quiz.quizId)).toEqual(["qz004", "qz002", "qz003"])
    for (const prior of seeded.quizzes.filter((quiz) => quiz.afterPageId !== "pg001")) {
      expect(withoutIndex(after.quizzes.find((quiz) => quiz.quizId === prior.quizId)!)).toEqual(withoutIndex(prior))
    }
    const historyAfter = quizHistory()
    expect(historyAfter).toHaveLength(historyBefore.length + 1)
    expect(historyAfter.slice(0, historyBefore.length)).toEqual(historyBefore)
    expect(JSON.stringify(historyAfter[0].data)).toContain("Existing qz001 question")
    expect(pageNodeSnapshot()).toEqual(pagesBefore)
  })

  it("narrows to requested pages with a current render and does not substitute an unselected page", async () => {
    // clearNodesByType appends a JSON-null web-rendering version for every
    // page; all pages except pg002 are then rendered again, so pg002 has no
    // current render (history retained). Both requested ids are book pages.
    useStorage((s) => s.clearNodesByType(["web-rendering"]))
    useStorage((s) => {
      for (const pageId of PAGE_IDS.filter((id) => id !== "pg002")) {
        s.putNodeData("web-rendering", pageId, { sections: [{ sectionIndex: 0, sectionType: "content", reasoning: "fixture", html: `<p>Rendered text of ${pageId}</p>` }] })
      }
    })
    const seeded = seedQuizzes()
    const historyBefore = quizHistory()

    const response = await generateOne({ pageIds: ["pg002", "pg003"], afterPageId: "pg005", placement: "after" })
    expect(response.status, await response.clone().text()).toBe(200)
    const body = await response.json() as { quiz: Quiz }

    expect(admittedBatches()).toEqual([["pg003"]])
    expect(providerPageTexts()).toEqual([[{ pageId: "pg003", text: "Rendered text of pg003" }]])
    expect(body.quiz).toMatchObject({ quizId: "qz004", afterPageId: "pg005", pageIds: ["pg003"] })
    const after = latestQuizzes()
    // "after" stacks the newcomer behind the manual quiz at the same anchor.
    expect(after.quizzes.map((quiz) => quiz.quizId)).toEqual(["qz001", "qz002", "qz003", "qz004"])
    for (const prior of seeded.quizzes) {
      expect(after.quizzes.find((quiz) => quiz.quizId === prior.quizId)).toEqual(prior)
    }
    expect(quizHistory().slice(0, historyBefore.length)).toEqual(historyBefore)
  })

  it("refuses before any generator call when no requested page has a current render", async () => {
    useStorage((s) => s.clearNodesByType(["web-rendering"]))
    seedQuizzes()
    const historyBefore = quizHistory()

    const response = await generateOne({ pageIds: ["pg002"], afterPageId: "pg001", placement: "after" })
    expect(response.status).toBe(400)
    expect(vi.mocked(generateQuiz)).not.toHaveBeenCalled()
    expect(generateObjectMock).not.toHaveBeenCalled()
    expect(quizHistory()).toEqual(historyBefore)
  })
})
