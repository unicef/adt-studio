// SPEC-0001 B6 (#1205) quiz recipe and receipt selection (AC-30, AC-41).
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { createBookStorage, type Storage } from "@adt/storage"
import { QUIZ_GENERATION_EVIDENCE_NODE, QuizIdentityError, type CapturedPromptInput, type Quiz } from "@adt/types"
import { planQuizRun, prepareQuizRun, publishQuizRun, quizBackendFingerprint, quizContentDigest, quizGroupRecipe, retainQuizRun } from "../quiz-generation-evidence.js"
import { captureSourceGeneration } from "../source-generation-state.js"
import { saveQuizOutput } from "../quiz-ids.js"
import type { QuizConfig, QuizPageInput } from "../quiz-generation.js"

const config: QuizConfig = { language: "en", pagesPerQuiz: 1, promptName: "quiz_generation", modelId: "ollama:tinyllama", maxRetries: 5, timeoutMs: 90_000 }
const prompt = { name: "quiz_generation", model: { promptModelId: "base" }, selection: { resolvedName: "quiz_generation" }, content: { sha256: "a".repeat(64), closureDigest: "b".repeat(64) } } as unknown as CapturedPromptInput
const page = (id: string, text = `Text ${id}`): QuizPageInput => ({
  pageId: id,
  rendering: { sections: [{ sectionIndex: 0, sectionType: "content", reasoning: "", html: `<p>${text}</p>` }] },
  sectioning: { reasoning: "", sections: [{ sectionId: `${id}_sec001`, sectionType: "content", backgroundColor: "#fff", textColor: "#000", pageNumber: 1, isPruned: false, nodes: [] }] } as never,
})
const quiz = (quizId: string, pageId: string, question = `About ${pageId}?`): Quiz => ({
  quizId, quizIndex: 0, afterPageId: pageId, pageIds: [pageId], question, answerIndex: 0, reasoning: "", source: "ai",
  options: ["a", "b", "c"].map((text, i) => ({ text, explanation: text, optionId: `${quizId}_o${i}` })),
})

let root: string, storage: Storage
beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), "adt-quiz-evidence-")); storage = createBookStorage("book", root) })
afterEach(() => { storage.close(); fs.rmSync(root, { recursive: true, force: true }) })

function receipt(q: Quiz, recipe: string) {
  storage.putNodeData(QUIZ_GENERATION_EVIDENCE_NODE, q.quizId!, { version: 1, kind: "group", quizId: q.quizId, group: q.pageIds, content: quizContentDigest(q), recipe })
}

describe("quizGroupRecipe (AC-30)", () => {
  const backend = "c".repeat(64)
  it("is stable for the same inputs and changes with page text, prompt bytes, model and backend; timeout is not an input", () => {
    const base = quizGroupRecipe({ config, batch: [page("pg001")], prompt, backend })
    expect(base).toMatch(/^[a-f0-9]{64}$/)
    expect(quizGroupRecipe({ config: { ...config, timeoutMs: 1 }, batch: [page("pg001")], prompt, backend })).toBe(base)
    expect(quizGroupRecipe({ config, batch: [page("pg001", "Changed")], prompt, backend })).not.toBe(base)
    expect(quizGroupRecipe({ config, batch: [page("pg001")], prompt: { ...prompt, content: { ...prompt.content, sha256: "d".repeat(64) } } as CapturedPromptInput, backend })).not.toBe(base)
    expect(quizGroupRecipe({ config: { ...config, modelId: "ollama:other" }, batch: [page("pg001")], prompt, backend })).not.toBe(base)
    expect(quizGroupRecipe({ config, batch: [page("pg001")], prompt, backend: "e".repeat(64) })).not.toBe(base)
  })

  it("certifies nothing without a captured prompt or an identifiable backend", () => {
    expect(quizGroupRecipe({ config, batch: [page("pg001")], backend })).toBeNull()
    expect(quizGroupRecipe({ config, batch: [page("pg001")], prompt })).toBeNull()
    expect(quizBackendFingerprint({ modelId: "unregistered:model" })).toBeUndefined()
  })
})

describe("planQuizRun receipt authority (AC-41)", () => {
  const backend = "c".repeat(64)
  const recipe = quizGroupRecipe({ config, batch: [page("pg001")], prompt, backend })!

  it("one valid receipt selects only its quiz; an equal-pageIds extra is retained, never selected", () => {
    const evidenced = quiz("qz001", "pg001"), extra = quiz("qz002", "pg001", "Added")
    storage.putNodeData("quiz-generation", "book", { generatedAt: "t", language: "en", pagesPerQuiz: 1, quizzes: [evidenced, extra] })
    receipt(evidenced, recipe)
    const plan = planQuizRun(storage, prepareQuizRun(storage, [page("pg001")], config), { config, prompt: prompt, backend })
    expect(plan.units).toEqual([expect.objectContaining({ outcome: "reuse", evidenced: "qz001" })])
    expect(plan.publish).toBe(false)
    expect(plan.retention?.retain).toEqual(["qz001", "qz002"])
  })

  it("valid receipts naming different quizzes, or none, fail closed: the group is work and no quiz retires", () => {
    const first = quiz("qz001", "pg001"), second = quiz("qz002", "pg001", "Second")
    storage.putNodeData("quiz-generation", "book", { generatedAt: "t", language: "en", pagesPerQuiz: 1, quizzes: [first, second] })
    receipt(first, recipe)
    receipt(second, recipe)
    const plan = planQuizRun(storage, prepareQuizRun(storage, [page("pg001")], config), { config, prompt, backend })
    expect(plan.units).toEqual([expect.objectContaining({ outcome: "work", evidenced: undefined })])
    expect(plan.retention).toEqual({ retain: ["qz001", "qz002"], successors: new Map() })
  })

  it("a receipt whose quiz content changed is not valid; the quiz stays as an extra", () => {
    const original = quiz("qz001", "pg001")
    receipt(original, recipe)
    storage.putNodeData("quiz-generation", "book", { generatedAt: "t", language: "en", pagesPerQuiz: 1, quizzes: [{ ...original, question: "Edited outside a save" }] })
    const plan = planQuizRun(storage, prepareQuizRun(storage, [page("pg001")], config), { config, prompt, backend })
    expect(plan.units).toEqual([expect.objectContaining({ outcome: "work", evidenced: undefined })])
    expect(plan.retention?.retain).toEqual(["qz001"])
  })

  it("protected groups are skipped before any receipt is consulted", () => {
    const manual = { ...quiz("qz001", "pg001"), source: "manual" as const }
    storage.putNodeData("quiz-generation", "book", { generatedAt: "t", language: "en", pagesPerQuiz: 1, quizzes: [manual] })
    const plan = planQuizRun(storage, prepareQuizRun(storage, [page("pg001")], config), { config, prompt, backend })
    expect(plan.units).toEqual([expect.objectContaining({ outcome: "protected", recipe: null })])
    expect(plan.publish).toBe(false)
  })
})

describe("planQuizRun narrow retirement of obsolete evidenced quizzes (B6.5 item 12, AC-41)", () => {
  const backend = "c".repeat(64)
  const recipe = quizGroupRecipe({ config, batch: [page("pg001")], prompt, backend })!
  const plan = () => planQuizRun(storage, prepareQuizRun(storage, [page("pg001")], config), { config, prompt, backend })

  it("an unedited AI quiz whose own receipt's captured group is no current batch retires, with no work and no successor", () => {
    const current = quiz("qz001", "pg001"), obsolete = quiz("qz002", "pg009")
    storage.putNodeData("quiz-generation", "book", { generatedAt: "t", language: "en", pagesPerQuiz: 1, quizzes: [current, obsolete] })
    receipt(current, recipe)
    receipt(obsolete, "f".repeat(64))
    const result = plan()
    expect(result.work).toEqual([])
    expect(result.publish).toBe(true)
    expect(result.retention).toEqual({ retain: ["qz001"], successors: new Map() })
  })

  it("edited, unknown, manual, receipt-less and ambiguous quizzes on an obsolete group are retained", () => {
    const current = quiz("qz001", "pg001")
    const edited = quiz("qz002", "pg008"), unknown = { ...quiz("qz003", "pg008"), source: undefined }
    const manual = { ...quiz("qz004", "pg008"), source: "manual" as const }, bare = quiz("qz005", "pg008")
    const twinA = quiz("qz006", "pg009", "A"), twinB = quiz("qz007", "pg009", "B")
    receipt(current, recipe)
    receipt(edited, "f".repeat(64))
    receipt(unknown, "f".repeat(64))
    receipt(manual, "f".repeat(64))
    receipt(twinA, "f".repeat(64))
    receipt(twinB, "f".repeat(64))
    storage.putNodeData("quiz-generation", "book", { generatedAt: "t", language: "en", pagesPerQuiz: 1,
      quizzes: [current, { ...edited, question: "Edited outside a save" }, unknown, manual, bare, twinA, twinB] })
    const result = plan()
    expect(result.publish).toBe(false)
    expect(result.retention.retain).toEqual(["qz001", "qz002", "qz005", "qz006", "qz007"])
  })

  it("a captured group that is still a batch, even a protected one, is not obsolete", () => {
    const manual = { ...quiz("qz001", "pg001"), source: "manual" as const }, ai = quiz("qz002", "pg001", "AI beside")
    receipt(ai, recipe)
    storage.putNodeData("quiz-generation", "book", { generatedAt: "t", language: "en", pagesPerQuiz: 1, quizzes: [manual, ai] })
    const result = plan()
    expect(result.units).toEqual([expect.objectContaining({ outcome: "protected" })])
    expect(result.publish).toBe(false)
    expect(result.retention.retain).toEqual(["qz002"])
  })
})

describe("identity refusal and the run guard (B6.5 item 12, AC-38)", () => {
  const backend = "c".repeat(64)

  it("refuses unresolvable current identities with the typed identity error and writes nothing", () => {
    storage.putNodeData("quiz-generation", "book", { generatedAt: "t", language: "en", pagesPerQuiz: 1, quizzes: [quiz("qz001", "pg001"), quiz("qz001", "pg002")] })
    expect(() => prepareQuizRun(storage, [page("pg001")], config)).toThrow(QuizIdentityError)
    expect(storage.getAllNodeVersions("quiz-generation", "book")).toHaveLength(1)
    expect(storage.getNodeItemIds(QUIZ_GENERATION_EVIDENCE_NODE)).toEqual([])
  })

  it("a failing run guard (cancellation) stops both retain and publication before any write", () => {
    const recipe = quizGroupRecipe({ config, batch: [page("pg001")], prompt, backend })!
    const evidenced = quiz("qz001", "pg001")
    storage.putNodeData("quiz-generation", "book", { generatedAt: "t", language: "en", pagesPerQuiz: 1, quizzes: [evidenced] })
    receipt(evidenced, recipe)
    const source = captureSourceGeneration(storage, "quiz-generation", {})
    const cancelled = () => { throw new Error("cancelled") }
    const reuse = planQuizRun(storage, prepareQuizRun(storage, [page("pg001")], config), { config, prompt, backend })
    expect(reuse.publish).toBe(false)
    expect(() => retainQuizRun(storage, source, reuse, true, cancelled)).toThrow("cancelled")
    expect(storage.getLatestNodeData("source-generation-state", "quiz-generation")).toBeNull()
    const work = planQuizRun(storage, prepareQuizRun(storage, [page("pg001", "Changed")], config), { config, prompt, backend })
    expect(work.publish).toBe(true)
    expect(() => publishQuizRun(storage, source, work, { generatedAt: "t", language: "en", pagesPerQuiz: 1, quizzes: [quiz("qz002", "pg001")] }, true, cancelled)).toThrow("cancelled")
    expect(storage.getAllNodeVersions("quiz-generation", "book")).toHaveLength(1)
    expect(storage.getAllNodeVersions(QUIZ_GENERATION_EVIDENCE_NODE, "qz001")).toHaveLength(1)
    expect(storage.getNodeItemIds(QUIZ_GENERATION_EVIDENCE_NODE)).toEqual(["qz001"])
  })
})

describe("saveQuizOutput replace retention", () => {
  it("keeps its default behaviour without retention: protected kept, every AI quiz replaced", () => {
    storage.putNodeData("quiz-generation", "book", { generatedAt: "t", language: "en", pagesPerQuiz: 1, quizzes: [{ ...quiz("qz001", "pg001"), source: "manual" }, quiz("qz002", "pg002")] })
    const { output } = saveQuizOutput(storage, { generatedAt: "t", language: "en", pagesPerQuiz: 1, quizzes: [] }, "replace")
    expect(output.quizzes.map((q) => q.quizId)).toEqual(["qz001"])
  })
})
