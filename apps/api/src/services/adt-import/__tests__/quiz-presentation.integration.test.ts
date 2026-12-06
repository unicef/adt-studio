import fs from "node:fs"
import os from "node:os"
import path from "node:path"

import { afterEach, describe, expect, it } from "vitest"
import { Hono } from "hono"
import { unzipSync } from "fflate"
import { createBookStorage } from "@adt/storage"
import { saveQuizOutput } from "@adt/pipeline"
import { QUIZ_PRESENTATION_NODE, QuizGenerationOutput, withResolvedQuizIds } from "@adt/types"

import { errorHandler } from "../../../middleware/error-handler.js"
import { createPackageRoutes } from "../../../routes/package.js"
import { createQuizPresentationRoutes } from "../../../routes/quiz-presentations.js"
import { createAdtPreviewRoutes } from "../../../routes/adt-preview.js"
import { exportAdt } from "../../export-service.js"
import { readAdtBundle } from "../bundle-reader.js"
import { importAdtProject } from "../project-import.js"
import { listQuizDesigns, setQuizDesigns } from "../quiz-presentation.js"
import { CUSTOM_QUIZ_CSS, makeBundleWithQuizDesign, temporaryRoots } from "./fixtures.js"

// SPEC-0030: keep an imported quiz's design (CSS and classes on Studio's quiz
// markup) through export, with the question, answers and key from Studio.

afterEach(() => {
  for (const root of temporaryRoots.splice(0)) fs.rmSync(root, { recursive: true, force: true })
})

function createWebAssets(dir: string): void {
  fs.mkdirSync(path.join(dir, "libs", "fontawesome", "css"), { recursive: true })
  fs.writeFileSync(path.join(dir, "base.bundle.min.js"), "window.__ADT_TEST__ = true;\n")
  fs.writeFileSync(path.join(dir, "base.bundle.local.js"), "window.__ADT_TEST__ = true;\n")
  fs.writeFileSync(path.join(dir, "base.bundle.min.js.map"), '{"version":3,"sources":[],"mappings":""}')
  fs.writeFileSync(path.join(dir, "fonts.css"), "body { font-family: serif; }")
  fs.writeFileSync(path.join(dir, "libs", "fontawesome", "css", "all.min.css"), "/* test icons */")
  fs.writeFileSync(path.join(dir, "tailwind_css.css"), "@tailwind base;\n@tailwind components;\n@tailwind utilities;\n")
  fs.writeFileSync(path.join(dir, "auto-fit.js"), "window.__ADT_AUTO_FIT__ = true;\n")
}

function workspace() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "adt-quiz-design-"))
  temporaryRoots.push(root)
  const webAssetsDir = path.join(root, ".web-assets")
  createWebAssets(webAssetsDir)
  const app = new Hono().onError(errorHandler)
    .route("/api", createPackageRoutes(root, webAssetsDir))
    .route("/api", createQuizPresentationRoutes(root))
    .route("/api", createAdtPreviewRoutes(root, webAssetsDir))
  return { root, app }
}

async function packageAndExport(ws: ReturnType<typeof workspace>, label: string) {
  const response = await ws.app.request(`/api/books/${label}/package-adt`, { method: "POST" })
  expect(response.status, await response.clone().text()).toBe(200)
  const body = await response.json() as { warnings?: Array<{ kind: string; pageId: string; reference?: string }> }
  const archive = Buffer.from(await new Response((await exportAdt(label, ws.root)).stream).arrayBuffer())
  return { archive, quizPage: readAdtBundle(archive).pageHtml["qz001.html"] ?? "", warnings: body.warnings ?? [] }
}

function readQuizzes(root: string, label: string): QuizGenerationOutput {
  const storage = createBookStorage(label, root)
  try {
    return withResolvedQuizIds(storage.getLatestNodeData("quiz-generation", "book")!.data as QuizGenerationOutput)
  } finally {
    storage.close()
  }
}

function saveQuizzes(root: string, label: string, output: QuizGenerationOutput, mode: "edit" | "replace" = "edit") {
  const storage = createBookStorage(label, root)
  try {
    saveQuizOutput(storage, output, mode)
  } finally {
    storage.close()
  }
}

describe("SPEC-0030: an imported quiz's design", () => {
  it("AC-1: exports quiz pages with Studio's design without the opt-in", async () => {
    const ws = workspace()
    const { label } = importAdtProject(makeBundleWithQuizDesign({ custom: true }), ws.root)
    const { quizPage } = await packageAndExport(ws, label)
    expect(quizPage).not.toContain("data-adt-imported-quiz-presentation")
    expect(quizPage).not.toContain("data-adt-presentation")
    expect(quizPage).not.toContain("quiz-frame")
  })

  it("AC-14: keeps the design from the stored source archive, with Studio's content", async () => {
    const ws = workspace()
    const { label } = importAdtProject(makeBundleWithQuizDesign({ custom: true }), ws.root)
    const before = listQuizDesigns(label, ws.root)
    expect(before.available).toBe(true)
    expect(before.quizzes).toMatchObject([{ quizId: "qz001", state: "none", keepable: true }])

    const response = await ws.app.request(`/api/books/${label}/quiz-presentations`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ keep: true }),
    })
    expect(response.status).toBe(200)
    expect((await response.json() as { quizzes: Array<{ state: string }> }).quizzes[0].state).toBe("kept")

    const { quizPage } = await packageAndExport(ws, label)
    expect(quizPage).toContain("data-adt-imported-quiz-presentation")
    expect(quizPage).toContain("grid-template-columns: repeat(3, 1fr)")
    expect(quizPage).toContain('class="quiz-frame w-full"')
    expect(quizPage).toContain('class="quiz-answers"')
    expect(quizPage).toContain('data-adt-presentation="keep"')
    // Studio's theme block is replaced, not stacked under the design.
    expect(quizPage).not.toContain("box-shadow: 0 14px 0 rgba(29, 78, 216, 0.35)")
    // Functional classes are Studio's.
    expect(quizPage).toMatch(/class="activity-option [^"]*"/)
    expect(quizPage).toContain("2) Lava")
  })

  it("AC-11, AC-12: Preview renders a kept quiz as the export does, and both compile its classes", async () => {
    const ws = workspace()
    const { label } = importAdtProject(makeBundleWithQuizDesign({ custom: true }), ws.root)
    setQuizDesigns(label, ws.root, true)
    const { archive, quizPage } = await packageAndExport(ws, label)
    const section = (html: string) => /<section[\s\S]*?<\/section>/.exec(html)?.[0]
    const preview = await ws.app.request(`/api/books/${label}/adt-preview/qz001.html`)
    expect(preview.status, await preview.clone().text()).toBe(200)
    const previewSection = section(await preview.text())
    expect(previewSection).toContain("tracking-[0.3em]")
    expect(previewSection).toBe(section(quizPage))

    const exportedCss = new TextDecoder().decode(unzipSync(archive)["content/tailwind_output.css"])
    expect(exportedCss).toContain("tracking-\\[0\\.3em\\]")
    const previewCss = await (await ws.app.request(`/api/books/${label}/adt-preview/content/tailwind_output.css`)).text()
    expect(previewCss).toContain("tracking-\\[0\\.3em\\]")
  })

  it("AC-20: returns the kept design read-only", () => {
    const ws = workspace()
    const { label } = importAdtProject(makeBundleWithQuizDesign({ custom: true }), ws.root)
    const listed = setQuizDesigns(label, ws.root, true)
    expect(listed.quizzes[0].design?.styles.join("\n")).toContain("grid-template-columns: repeat(3, 1fr)")
    expect(listed.quizzes[0].design?.slots.card?.classes).toEqual(["quiz-frame", "w-full"])
  })

  it("AC-3, AC-4: shows the question, answers and key edited in Studio, never the imported ones", async () => {
    const ws = workspace()
    const { label } = importAdtProject(makeBundleWithQuizDesign({ custom: true }), ws.root)
    setQuizDesigns(label, ws.root, true)
    const quizzes = readQuizzes(ws.root, label)
    const quiz = quizzes.quizzes[0]
    saveQuizzes(ws.root, label, {
      ...quizzes,
      quizzes: [{
        ...quiz,
        question: "Which rock flows?",
        options: quiz.options.map((option, index) => index === 0 ? { ...option, text: "1) Basalt" } : option),
        answerIndex: 0,
      }],
    })
    const { quizPage } = await packageAndExport(ws, label)
    expect(quizPage).toContain("Which rock flows?")
    expect(quizPage).toContain("1) Basalt")
    expect(quizPage).not.toContain("Which rock is molten?")
    expect(quizPage).not.toContain("1) Granite")
    expect(quizPage).toContain("quiz-frame")
    const key = JSON.parse(/<script type="application\/json" id="quiz-correct-answers">\s*([\s\S]*?)\s*<\/script>/.exec(quizPage)![1]) as Record<string, boolean>
    expect(Object.values(key)).toEqual([true, false, false])
    expect(quizPage).toMatch(/window\.correctAnswers = JSON\.parse\('\{"qz001_o0":true/)
  })

  it("AC-7, AC-8: keeps the design when answers are reordered or get new ids", async () => {
    const ws = workspace()
    const { label } = importAdtProject(makeBundleWithQuizDesign({ custom: true }), ws.root)
    setQuizDesigns(label, ws.root, true)
    const quizzes = readQuizzes(ws.root, label)
    const quiz = quizzes.quizzes[0]
    // New answer text without ids: the save gives them new ids.
    saveQuizzes(ws.root, label, {
      ...quizzes,
      quizzes: [{
        ...quiz,
        options: [quiz.options[2], { text: "Pumice", explanation: "" }, quiz.options[0]].map(({ text, explanation }) => ({ text, explanation })),
        answerIndex: 1,
      }],
    })
    const { quizPage } = await packageAndExport(ws, label)
    expect(quizPage).toContain("quiz-frame")
    expect(quizPage.indexOf("3) Slate")).toBeLessThan(quizPage.indexOf("Pumice"))
    expect(quizPage.indexOf("Pumice")).toBeLessThan(quizPage.indexOf("1) Granite"))
  })

  it("AC-15: a kept design survives a second round trip unchanged", async () => {
    const ws = workspace()
    const { label } = importAdtProject(makeBundleWithQuizDesign({ custom: true }), ws.root)
    setQuizDesigns(label, ws.root, true)
    const first = await packageAndExport(ws, label)

    // Re-import the re-export: its marker keeps the design without asking again.
    const second = importAdtProject(first.archive, ws.root)
    expect(listQuizDesigns(second.label, ws.root).quizzes[0].state).toBe("kept")
    const again = await packageAndExport(ws, second.label)
    expect(again.quizPage).toBe(first.quizPage)
  })

  it("AC-5: an unedited Studio quiz page has no design to keep (Studio's own theme block is dropped)", () => {
    const ws = workspace()
    const { label } = importAdtProject(makeBundleWithQuizDesign(), ws.root)
    expect(listQuizDesigns(label, ws.root).quizzes[0]).toMatchObject({ keepable: false, reason: "nothing-to-keep" })
  })

  it("AC-5: lists a quiz whose elements were changed as not kept, with its reason", () => {
    const ws = workspace()
    const edited = makeBundleWithQuizDesign({
      custom: true,
      edit: (html) => html.replace('<header class="text-center">', '<div class="extra"><header class="text-center">').replace("</header>", "</header></div>"),
    })
    const { label } = importAdtProject(edited, ws.root)
    expect(listQuizDesigns(label, ws.root).quizzes[0]).toMatchObject({ keepable: false, reason: "markup-changed" })
  })

  it("AC-10: Studio's design is a new version that can be rolled back", async () => {
    const ws = workspace()
    const { label } = importAdtProject(makeBundleWithQuizDesign({ custom: true }), ws.root)
    setQuizDesigns(label, ws.root, true)
    setQuizDesigns(label, ws.root, false, ["qz001"])
    expect((await packageAndExport(ws, label)).quizPage).not.toContain("quiz-frame")
    const storage = createBookStorage(label, ws.root)
    try {
      expect(storage.getLatestNodeData(QUIZ_PRESENTATION_NODE, "qz001")?.version).toBe(2)
      expect(storage.setCurrentNodeVersion(QUIZ_PRESENTATION_NODE, "qz001", 1)).toBe(true)
    } finally {
      storage.close()
    }
    expect((await packageAndExport(ws, label)).quizPage).toContain("quiz-frame")
  })

  it("AC-9: warns and offers the design when a kept quiz is regenerated", async () => {
    const ws = workspace()
    const { label } = importAdtProject(makeBundleWithQuizDesign({ custom: true }), ws.root)
    setQuizDesigns(label, ws.root, true)
    const quizzes = readQuizzes(ws.root, label)
    const { quizId: _old, ...regenerated } = quizzes.quizzes[0]
    // The quiz is removed and a new one generated in its place.
    saveQuizzes(ws.root, label, { ...quizzes, quizzes: [] })
    saveQuizzes(ws.root, label, {
      ...quizzes,
      quizzes: [{ ...regenerated, question: "A new question?", options: regenerated.options.map(({ text, explanation }) => ({ text, explanation })) }],
    })
    const newId = readQuizzes(ws.root, label).quizzes[0].quizId!
    expect(newId).not.toBe("qz001")

    const exported = await packageAndExport(ws, label)
    expect(exported.warnings).toContainEqual({ kind: "quiz-design-not-used", pageId: newId, reference: "qz001" })
    const listed = listQuizDesigns(label, ws.root)
    expect(listed.quizzes[0]).toMatchObject({ quizId: newId, state: "none", replacedDesignOf: "qz001" })

    const applied = await ws.app.request(`/api/books/${label}/quiz-presentations/apply`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ quizId: newId, fromQuizId: "qz001" }),
    })
    expect(applied.status).toBe(200)
    const after = await packageAndExport(ws, label)
    expect(after.warnings.filter((warning) => warning.kind === "quiz-design-not-used")).toEqual([])
    expect(readAdtBundle(after.archive).pageHtml[`${newId}.html`]).toContain("quiz-frame")
  })

  it("AC-6: a hand-edited stored design is refused at render, with a warning", async () => {
    const ws = workspace()
    const { label } = importAdtProject(makeBundleWithQuizDesign({ custom: true }), ws.root)
    setQuizDesigns(label, ws.root, true)
    const storage = createBookStorage(label, ws.root)
    try {
      const row = storage.getLatestNodeData(QUIZ_PRESENTATION_NODE, "qz001")!.data as { styles: string[] }
      storage.putNodeData(QUIZ_PRESENTATION_NODE, "qz001", { ...row, styles: ["body { background: url(https://example.com/x.png) }"] })
    } finally {
      storage.close()
    }
    const { quizPage, warnings } = await packageAndExport(ws, label)
    expect(quizPage).not.toContain("example.com")
    expect(quizPage).not.toContain("quiz-frame")
    expect(warnings).toContainEqual({ kind: "quiz-design-not-used", pageId: "qz001" })
  })

  it("keeps CUSTOM_QUIZ_CSS scoped (fixture self-check)", () => {
    expect(CUSTOM_QUIZ_CSS).toContain("#simple-main")
  })
})
