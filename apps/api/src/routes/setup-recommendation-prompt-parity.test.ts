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
import type { CapturedPromptInput } from "@adt/types"

const transport = vi.hoisted(() => ({
  calls: [] as Array<{ modelId: string; sent: string }>,
  onCall: undefined as undefined | ((call: number) => void),
  // The real producer's records, each with the provider calls already made when it was captured.
  captures: [] as Array<{ input: CapturedPromptInput; callsBefore: number }>,
}))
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
  return { ...real, captureTaskPromptInput: (options: Parameters<typeof real.captureTaskPromptInput>[0]) => {
    const frozen = real.captureTaskPromptInput(options)
    transport.captures.push({ input: frozen.input, callsBefore: transport.calls.length })
    return frozen
  }, createLLMModel: (options: Parameters<typeof real.createLLMModel>[0]) => real.createLLMModel({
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
          transport.onCall?.(transport.calls.length)
          return { object: object as T, usage: { inputTokens: 1, outputTokens: 1 } }
        },
      }),
    }).freeze(),
  }) }
})
import { errorHandler } from "../middleware/error-handler.js"
import { SETUP_RECOMMENDER_LOG_STEP } from "@adt/storage"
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
function writeGlobalEdit(root: string, name: string, base: string, marker: string, version = "20261230T000000000Z.liquid") {
  const bundled = fs.readFileSync(path.join(bundledRoot, `${base}.liquid`), "utf8")
  const edited = bundled.replace('{% chat role: "system" %}\n', `{% chat role: "system" %}\n${marker} `)
  expect(edited).not.toBe(bundled)
  const dir = path.join(root, ".versions", name)
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, version), edited)
  fs.writeFileSync(path.join(dir, ".current"), version)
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
  transport.onCall = undefined
  transport.captures = []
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
  // Both prompts captured once, at admission, before any provider call, without a book.
  expect(transport.captures.map((c) => [c.input.name, c.callsBefore])).toEqual([[QUESTIONS, 0], [LABELS, 0]])
  for (const { input } of transport.captures) {
    expect(input).toMatchObject({
      task: SETUP_RECOMMENDER_LOG_STEP, precedence: "legacy", namespace: { status: "no-book-root" },
      model: { effective: RECOMMENDER_MODEL, source: { kind: "own" } }, selection: { tier: "prompts-dir" }, projection: null,
    })
  }

  // No book root and no book state: only the shared setup cache, which holds the answers.
  expect(fs.readdirSync(books)).toEqual([".cache"])
  expect(fs.readdirSync(path.join(books, ".cache", "setup-recommender")).length).toBeGreaterThan(0)
})

async function post(app: Hono) {
  const form = new FormData()
  form.append("pdf", new Blob([blankPdf(4)], { type: "application/pdf" }), "book.pdf")
  return app.request("/setup-recommendation", { method: "POST", body: form })
}
function routes(configPath: string) {
  const app = new Hono()
  app.onError(errorHandler)
  app.route("/", createSetupRecommendationRoutes(books, supplied, configPath))
  return app
}

it("captures each POST's prompts at admission: an edit during the POST waits for the next POST, which captures again", async () => {
  const configPath = path.join(workspace, "config.yaml")
  fs.writeFileSync(configPath, `structure_types: {}\nrole_types: {}\ndefault_model: ${DEFAULT_MODEL}\n`)
  process.env.ADT_SETUP_RECOMMENDER_MODEL = RECOMMENDER_MODEL
  writeGlobalEdit(supplied, LABELS, LABELS, "LABELS-FIRST-C4")
  // During POST 1's first provider call, a newer global version of the page-labels prompt is saved.
  transport.onCall = (call) => { if (call === 1) writeGlobalEdit(supplied, LABELS, LABELS, "LABELS-SECOND-C4", "20261231T000000000Z.liquid") }
  const app = routes(configPath)

  expect((await post(app)).status).toBe(200)
  expect(transport.calls).toHaveLength(2)
  const first = transport.captures.find((c) => c.input.name === LABELS)!
  expect(first).toMatchObject({ callsBefore: 0, input: { selection: { version: "20261230T000000000Z.liquid" }, model: { source: { kind: "own" } } } })
  const labels1 = transport.calls.find((call) => call.sent.includes(LABELS_TEXT))!
  expect(labels1.sent).toContain("LABELS-FIRST-C4")
  expect(labels1.sent).not.toContain("LABELS-SECOND-C4")

  // POST 2, with no recommender model set: captured again, from the newer version, for the default model.
  delete process.env.ADT_SETUP_RECOMMENDER_MODEL
  expect((await post(app)).status).toBe(200)
  expect(transport.calls).toHaveLength(4)
  expect(transport.captures.map((c) => [c.input.name, c.callsBefore])).toEqual([[QUESTIONS, 0], [LABELS, 0], [QUESTIONS, 2], [LABELS, 2]])
  const second = transport.captures[3]
  expect(second.input).toMatchObject({ model: { effective: DEFAULT_MODEL, source: { kind: "default" } }, selection: { version: "20261231T000000000Z.liquid" } })
  expect(second.input.revision).not.toBe(first.input.revision)
  const labels2 = transport.calls.slice(2).find((call) => call.sent.includes(LABELS_TEXT))!
  expect(labels2.sent).toContain("LABELS-SECOND-C4")
  expect(labels2.sent).not.toContain("LABELS-FIRST-C4")
  expect(fs.readdirSync(books)).toEqual([".cache"])
})

it("a reading whose prompt is missing fails alone, before its provider call; the other reading still answers", async () => {
  const configPath = path.join(workspace, "config.yaml")
  fs.writeFileSync(configPath, `structure_types: {}\nrole_types: {}\ndefault_model: ${DEFAULT_MODEL}\n`)
  delete process.env.ADT_SETUP_RECOMMENDER_MODEL
  fs.rmSync(path.join(supplied, `${LABELS}.liquid`))

  const res = await post(routes(configPath))
  expect(res.status).toBe(200)
  const body = await res.json() as { readings?: { errors?: { labels?: string; questions?: string } } }
  expect(body.readings?.errors?.labels).toContain(LABELS)
  expect(body.readings?.errors?.questions).toBeUndefined()
  // Only the questions reading reached the provider.
  expect(transport.calls).toHaveLength(1)
  expect(transport.calls[0].sent).toContain(QUESTIONS_TEXT)
  // The questions prompt was captured before that call; the missing one left no record.
  expect(transport.captures.map((c) => [c.input.name, c.callsBefore])).toEqual([[QUESTIONS, 0]])
  expect(fs.readdirSync(books)).toEqual([".cache"])
})
