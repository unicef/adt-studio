/**
 * LAB ONLY (branch design/look-ask-lab, never shipped): the "Ask something else…" box on the asked
 * Look screen. A question about choosing between two page layouts goes to the AI with facts we
 * control (the layouts, what the engine read in this book, the person's answers so far) and comes
 * back as a short reply, an optional suggested layout from the allowed list, and up to two
 * follow-ups. Calls go through @adt/llm, so they are cached and logged (to a lab folder: there is
 * no book yet). Mounted in the local lab and opted-in staging builds.
 */
import fs from "node:fs"
import path from "node:path"
import { Hono } from "hono"
import { z } from "zod"
import { assertModelCredentials, createLLMModel, createPromptEngine, formatProviderError, type LLMModel, type LlmLogEntry } from "@adt/llm"
import { loadConfig } from "@adt/pipeline"
import { DEFAULT_LLM_MODEL_ID, SetupRecommendation } from "@adt/types"
import { readProviderCredentials } from "../middleware/provider-credentials.js"

export const LOOK_CHAT_PROMPT = "lab_look_chat"

const LAYOUT_NAME: Record<string, string> = {
  fixed_layout: "Keep the printed page",
  two_column_story: "Picture beside the words",
  single_column: "One column",
  llm: "Rebuilt to fit the screen",
  "llm-overlay": "Printed page, words rebuilt on top",
}
export const LAYOUT_IDS = Object.keys(LAYOUT_NAME) as [string, ...string[]]

export const LookChatReply = z.object({
  reply: z.string(),
  suggestion: z.enum(LAYOUT_IDS).nullable(),
  followUps: z.array(z.string()),
})
export type LookChatReply = z.infer<typeof LookChatReply>

export const LookChatInput = z.object({
  rec: SetupRecommendation,
  /** The two layouts the chat is between, each with how many pages read fit it. */
  candidates: z.array(z.object({ id: z.string(), pages: z.number().nullable() })).min(1).max(2),
  allowed: z.array(z.string()).min(1),
  layoutNames: z.record(z.enum(LAYOUT_IDS), z.string().trim().min(1).max(120)).default({}),
  answers: z.array(z.object({ question: z.string(), answer: z.string() })).max(3).default([]),
  history: z.array(z.object({ question: z.string(), reply: z.string() })).max(3).default([]),
  question: z.string().trim().min(1).max(500),
  /** The app's language, as a name the model knows ("English", "Portuguese (Brazil)"). */
  language: z.string().max(60).default("English"),
})
export type LookChatInput = z.infer<typeof LookChatInput>

function layoutNames(input: LookChatInput) {
  return { ...LAYOUT_NAME, ...input.layoutNames }
}

function localizeLayoutMentions(text: string, names: Record<string, string>) {
  const replacements = new Map<string, string>()
  for (const [id, english] of Object.entries(LAYOUT_NAME)) {
    replacements.set(id, names[id])
    if (names[id] !== english) replacements.set(english.toLowerCase(), names[id])
  }
  const alternatives = [...replacements.keys()].sort((a, b) => b.length - a.length)
  return text.replace(new RegExp(String.raw`\b(?:${alternatives.join("|")})\b`, "gi"), (mention) =>
    replacements.get(mention.toLowerCase()) ?? mention)
}

export function contextOf(input: LookChatInput) {
  const { rec } = input
  const labels = rec.readings?.labels
  const placement = labels ? Object.entries(labels.counts.placement).map(([k, n]) => `${n} ${k.replace("-", " ")}`).join(", ") : "unknown"
  const composition = rec.facts.find((f) => f.id === "composition")
  const genre = rec.facts.find((f) => f.id === "genre")?.value ?? "unknown"
  const names = layoutNames(input)
  return {
    language: input.language,
    layouts: Object.entries(names).map(([id, name]) => ({ id, name })),
    book: {
      genre: genre === "story" ? "a story book" : genre === "textbook" ? "a school book" : genre === "reference" ? "a reference book" : "a book",
      page_count: rec.pageCount,
      page_storage: rec.measured.pageStorage,
      text_layer: {
        digital: "its words can be selected",
        scanned: "a scan without selectable text",
        "scanned-with-ocr": "a scan with a recognized text layer",
        mixed: "a mix of pages with and without selectable text",
      }[rec.measured.textLayer],
      pages_read: labels ? Object.values(labels.counts.placement).reduce((a, b) => a + b, 0) : 0,
      placement,
      second_reason: composition?.secondOpinion !== composition?.value ? composition?.reason : null,
    },
    candidates: input.candidates.map((c) => ({ id: c.id, name: names[c.id] ?? c.id, pages: c.pages })),
    allowed: input.allowed,
    changeable_later: !rec.lockedSettings.includes("renderStrategy"),
    answers: input.answers,
    history: input.history.slice(-3),
    question: input.question,
  }
}

/** Asks once. The reply is trimmed to the shape the screen shows; a suggestion outside the allowed list is dropped. */
export async function askLookChat(model: LLMModel, input: LookChatInput, signal?: AbortSignal) {
  const started = performance.now()
  const res = await model.generateObject<LookChatReply>({
    schema: LookChatReply,
    prompt: LOOK_CHAT_PROMPT,
    context: contextOf(input),
    maxRetries: 1,
    maxTokens: 400,
    signal,
    validate: (raw) => {
      const r = LookChatReply.safeParse(raw)
      if (!r.success) return { valid: false, errors: [r.error.message] }
      if (r.data.suggestion && !input.allowed.includes(r.data.suggestion)) return { valid: false, errors: [`suggestion must be one of: ${input.allowed.join(", ")} (or null)`] }
      return { valid: true, errors: [] }
    },
    log: { taskType: "lab-look-chat", promptName: LOOK_CHAT_PROMPT },
  })
  const out = res.object
  const names = layoutNames(input)
  return {
    reply: localizeLayoutMentions(out.reply.trim(), names),
    suggestion: out.suggestion && input.allowed.includes(out.suggestion) ? out.suggestion : null,
    followUps: out.followUps.map((f) => localizeLayoutMentions(f.trim(), names)).filter(Boolean).slice(0, 2),
    usage: res.usage ?? { inputTokens: 0, outputTokens: 0 },
    cached: !!res.cached,
    ms: Math.round(performance.now() - started),
  }
}

export function createLookChatModel(opts: { modelId: string; booksDir: string; promptsDir: string; configPath?: string; providerCredentials?: ReturnType<typeof readProviderCredentials>; onLog?: (e: LlmLogEntry) => void }) {
  const config = loadConfig(opts.configPath)
  return createLLMModel({
    modelId: opts.modelId,
    cacheDir: path.join(path.resolve(opts.booksDir), ".cache", "lab-look-chat"),
    promptEngine: createPromptEngine([opts.promptsDir], { basePromptModelId: config.base_prompt_model }),
    onLog: opts.onLog,
    providerCredentials: opts.providerCredentials,
    logLevel: "silent",
  })
}

/** POST /api/lab/look-chat (lab and opted-in staging builds). Its log goes to <booksDir>/.lab/look-chat-log.jsonl. */
export function createLookChatRoutes(booksDir: string, promptsDir: string, configPath?: string) {
  const app = new Hono()
  const logFile = path.join(path.resolve(booksDir), ".lab", "look-chat-log.jsonl")
  const resolveModelId = () => process.env.ADT_LAB_CHAT_MODEL || loadConfig(configPath).default_model || DEFAULT_LLM_MODEL_ID
  app.get("/lab/look-chat", (c) => {
    try {
      assertModelCredentials("structured-text", resolveModelId(), readProviderCredentials(c))
      return c.json({ available: true })
    } catch {
      return c.json({ available: false })
    }
  })
  app.post("/lab/look-chat", async (c) => {
    const parsed = LookChatInput.safeParse(await c.req.json().catch(() => null))
    if (!parsed.success) return c.json({ error: parsed.error.issues[0]?.message ?? "bad input" }, 400)
    try {
      const modelId = resolveModelId()
      fs.mkdirSync(path.dirname(logFile), { recursive: true })
      const model = createLookChatModel({ modelId, booksDir, promptsDir, configPath, providerCredentials: readProviderCredentials(c), onLog: (e) => fs.appendFileSync(logFile, JSON.stringify(e) + "\n") })
      return c.json({ ...(await askLookChat(model, parsed.data, c.req.raw.signal)), modelId })
    } catch (err) {
      return c.json({ error: formatProviderError(err) }, 502)
    }
  })
  return app
}
