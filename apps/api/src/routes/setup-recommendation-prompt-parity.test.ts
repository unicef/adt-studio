// SPEC-0011 C4 (#1367): before a book exists, Add Book's auto mode reading the
// PDF (POST /api/setup-recommendation) resolves both readings' prompts from the
// supplied shared prompts root only — a global edit, else the bundled template —
// for the effective recommender model (ADT_SETUP_RECOMMENDER_MODEL, else the
// config's default_model), with no book root and no book state. Real: the route,
// PDF profiling and page rendering of a synthetic blank PDF, recommendSetup and
// both readings, the prompt engine, the LLM client/cache/render path. Isolated:
// the provider transport (an offline stub). Legacy precedence only.
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { Hono } from "hono"
import { z } from "zod"
import type { StructuredTextRequest } from "@adt/llm"

const transport = vi.hoisted(() => ({ calls: [] as Array<{ modelId: string; sent: string }> }))
vi.mock("@adt/llm", async (original) => {
  const real = await original<typeof import("@adt/llm")>()
  const answer = (a: string) => ({ answer: a, confidence: "high", evidencePages: [1], reason: "Seen on the pages." })
  // One object that parses under both readings' schemas (each keeps only its own keys).
  const object = {
    pages: [1, 2, 3, 4].map((page) => ({ page, type: "story", textPlacement: "on-art", meaningfulFigure: false })),
    bookGenre: "story",
    genre: answer("story"), exercises: answer("none"), composition: answer("text-in-art"), diagrams: answer("none"), language: "en",
  }
  // Keep the real client/prompt/cache path; replace only provider transport.
  return { ...real, createLLMModel: (options: Parameters<typeof real.createLLMModel>[0]) => real.createLLMModel({
    ...options,
    registry: real.createProviderRegistry().register({
      manifest: { id: "openai", displayName: "offline", modalities: ["structured-text"], credentialFields: [], defaultModels: { "structured-text": "gpt-6.1-sol" }, capabilities: { "structured-text": { strategies: ["native-schema"], recursiveSchemas: true, imageInput: true, temperature: false } } },
      credentialSchema: z.object({}),
      cacheFingerprint: () => ({ adapterVersion: "1", configurableOrigin: true }),
      createStructuredTextBackend: () => ({
        generateStructured: async <T>(request: StructuredTextRequest) => {
          const text = (content: unknown): string => typeof content === "string" ? content
            : Array.isArray(content) ? content.map(part => (part as { type: string; text?: string }).type === "text" ? (part as { text: string }).text : "").join("") : ""
          transport.calls.push({ modelId: options.modelId, sent: [request.system ?? "", ...request.messages.map(message => text(message.content))].join("\n") })
          return { object: object as T, usage: { inputTokens: 1, outputTokens: 1 } }
        },
      }),
    }).freeze(),
  }) }
})
import { errorHandler } from "../middleware/error-handler.js"
import { createSetupRecommendationRoutes } from "./setup-recommendation.js"

const QUESTIONS = "setup_recommender_questions"
const LABELS = "setup_recommender_page_labels"
const VARIANT_MARKER = "GLOBAL-VARIANT-RECOMMENDER-C4"
const BASE_MARKER = "GLOBAL-BASE-RECOMMENDER-C4"
const DECOY = "CWD-DECOY-RECOMMENDER-C4"
const RECOMMENDER_MODEL = "openai:gpt-6-luna"
const DEFAULT_MODEL = "openai:gpt-6.1-sol" // the config's default; its prompt would be the base edit
const VARIANT = `${QUESTIONS}__openai_gpt_6_luna`
const QUESTIONS_TEXT = "You describe a book from a few of its pages"
const LABELS_TEXT = "You label the pages of a book one by one"
const bundledRoot = path.resolve("prompts") // the repo's bundled templates (tests run from the repo root)
let workspace: string, books: string, supplied: string, envModel: string | undefined

/** A synthetic PDF of `pages` blank pages (mupdf has to open it). */
function blankPdf(pages: number): Uint8Array {
  const objs = ["<< /Type /Catalog /Pages 2 0 R >>", `<< /Type /Pages /Kids [${Array.from({ length: pages }, (_, i) => `${3 + i} 0 R`).join(" ")}] /Count ${pages} >>`]
  for (let i = 0; i < pages; i++) objs.push("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] >>")
  let out = "%PDF-1.4\n"
  const offsets: number[] = []
  objs.forEach((o, i) => {
    offsets.push(out.length)
    out += `${i + 1} 0 obj\n${o}\nendobj\n`
  })
  const xref = out.length
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return new TextEncoder().encode(out)
}

/** A legacy global edit as the API writes it (routes/prompts.ts): a version plus `.current`. */
function writeGlobalEdit(root: string, name: string, base: string, marker: string) {
  const bundled = fs.readFileSync(path.join(bundledRoot, `${base}.liquid`), "utf8")
  const edited = bundled.replace('{% chat role: "system" %}\n', `{% chat role: "system" %}\n${marker} `)
  expect(edited).not.toBe(bundled)
  const dir = path.join(root, ".versions", name)
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, "20261230T000000000Z.liquid"), edited)
  fs.writeFileSync(path.join(dir, ".current"), "20261230T000000000Z.liquid")
}

beforeEach(() => {
  workspace = fs.mkdtempSync(path.join(os.tmpdir(), "setup-recommendation-prompts-"))
  books = path.join(workspace, "books")
  fs.mkdirSync(books)
  // The supplied shared root: bundled templates plus global edits of the questions prompt.
  supplied = path.join(workspace, "shared", "prompts")
  fs.cpSync(bundledRoot, supplied, { recursive: true })
  writeGlobalEdit(supplied, VARIANT, QUESTIONS, VARIANT_MARKER)
  writeGlobalEdit(supplied, QUESTIONS, QUESTIONS, BASE_MARKER)
  // The working directory's own prompts carry decoy edits for both readings.
  const cwdPrompts = path.join(workspace, "prompts")
  fs.cpSync(bundledRoot, cwdPrompts, { recursive: true })
  for (const [name, base] of [[QUESTIONS, QUESTIONS], [VARIANT, QUESTIONS], [LABELS, LABELS], [`${LABELS}__openai_gpt_6_luna`, LABELS]]) writeGlobalEdit(cwdPrompts, name, base, DECOY)
  envModel = process.env.ADT_SETUP_RECOMMENDER_MODEL
  transport.calls = []
})
afterEach(() => {
  if (envModel === undefined) delete process.env.ADT_SETUP_RECOMMENDER_MODEL
  else process.env.ADT_SETUP_RECOMMENDER_MODEL = envModel
  vi.restoreAllMocks()
  fs.rmSync(workspace, { recursive: true, force: true })
})

it("both readings send the supplied root's global or bundled prompt for ADT_SETUP_RECOMMENDER_MODEL, without a book", async () => {
  const configPath = path.join(workspace, "config.yaml")
  fs.writeFileSync(configPath, `structure_types: {}\nrole_types: {}\ndefault_model: ${DEFAULT_MODEL}\n`)
  process.env.ADT_SETUP_RECOMMENDER_MODEL = RECOMMENDER_MODEL
  vi.spyOn(process, "cwd").mockReturnValue(workspace)
  const app = new Hono()
  app.onError(errorHandler)
  app.route("/", createSetupRecommendationRoutes(books, supplied, configPath))
  const form = new FormData()
  form.append("pdf", new Blob([blankPdf(4)], { type: "application/pdf" }), "book.pdf")

  const res = await app.request("/setup-recommendation", { method: "POST", body: form })
  expect(res.status).toBe(200)
  expect(await res.json()).toMatchObject({ model: RECOMMENDER_MODEL })

  // One call per reading, each with the effective recommender model.
  expect(transport.calls).toHaveLength(2)
  expect(transport.calls.map((call) => call.modelId)).toEqual([RECOMMENDER_MODEL, RECOMMENDER_MODEL])
  const questions = transport.calls.filter((call) => call.sent.includes(QUESTIONS_TEXT))
  const labels = transport.calls.filter((call) => call.sent.includes(LABELS_TEXT))
  expect(questions).toHaveLength(1)
  expect(labels).toHaveLength(1)
  // Questions: the global edit of this model's variant, not the base edit the default model would get.
  expect(questions[0].sent).toContain(VARIANT_MARKER)
  expect(questions[0].sent).not.toContain(BASE_MARKER)
  // Page labels: no global edit in the supplied root, so the bundled template.
  for (const marker of [VARIANT_MARKER, BASE_MARKER]) expect(labels[0].sent).not.toContain(marker)
  for (const call of transport.calls) expect(call.sent).not.toContain(DECOY)

  // No book root and no book state: only the shared setup cache, which holds the answers.
  expect(fs.readdirSync(books)).toEqual([".cache"])
  expect(fs.readdirSync(path.join(books, ".cache", "setup-recommender")).length).toBeGreaterThan(0)
})
