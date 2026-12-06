/**
 * The Add Book assistant's free questions (issue #333): the "Ask something else…" box in the Look
 * step's chat (Studio's LookDecision/AskBox), shown when the engine is unsure of the layout. A
 * question about choosing between two page layouts goes to the AI with facts the app controls (the
 * layouts, what the engine read in this book, the person's answers so far) and comes back as a short
 * reply, an optional suggested layout from the allowed list, and up to two follow-ups.
 *
 * It asks about a recommendation the server still holds (setup-recommendation.ts), read by id, not
 * a copy sent by the browser. Its AI calls are cached with the setup recommender's (pruned by age)
 * and added to that recommendation's log, so they are saved into the book's LLM log with the rest
 * (principle 4). The model is the config's `setup_assistant_model`, else `default_model`.
 */
import path from "node:path"
import { Hono } from "hono"
import { bodyLimit } from "hono/body-limit"
import { z } from "zod"
import { assertModelCredentials, createLLMModel, createPromptEngine, formatProviderError, type LLMModel, type LlmLogEntry } from "@adt/llm"
import { loadConfig } from "@adt/pipeline"
import { SETUP_CHAT_LOG_STEP } from "@adt/storage"
import { DEFAULT_LLM_MODEL_ID, type SetupRecommendation } from "@adt/types"
import { readProviderCredentials } from "../middleware/provider-credentials.js"
import { heldRecommendation, setupCacheDir } from "./setup-recommendation.js"

export const SETUP_CHAT_PROMPT = "setup_look_chat"

/** The page layouts the chat can talk about. */
export const LAYOUT_IDS = ["fixed_layout", "two_column_story", "single_column", "llm", "llm-overlay"] as const
const LayoutId = z.enum(LAYOUT_IDS)

/** Bounded so a reply always fits back into the chat's history (`SetupChatInput.history`): one too long is retried. */
const Reply = z.object({
  reply: z.string().trim().min(1).max(900),
  suggestion: LayoutId.nullable(),
  followUps: z.array(z.string().trim().min(1).max(120)).max(2),
})
type Reply = z.infer<typeof Reply>

const Text = (max: number) => z.string().trim().min(1).max(max)

export const SetupChatInput = z.object({
  /** The two layouts the chat is between, each with how many pages read fit it. */
  candidates: z.array(z.object({ id: LayoutId, pages: z.number().int().min(0).max(100_000).nullable() })).min(1).max(2),
  /** The layouts the book's kind allows; a suggestion must be one of them. */
  allowed: z.array(LayoutId).min(1).max(LAYOUT_IDS.length),
  /** Each layout's name as the screen shows it, in the person's language. */
  layoutNames: z.record(LayoutId, Text(120)).default({}),
  answers: z.array(z.object({ question: Text(300), answer: Text(120) })).max(4).default([]),
  history: z.array(z.object({ question: Text(500), reply: Text(1200) })).max(3).default([]),
  question: Text(500),
  /** The app's locale ("en", "pt-BR"): a code, never free text, so nothing but a language reaches the prompt. */
  locale: z.string().regex(/^[a-z]{2,3}(-[A-Z]{2})?$/).default("en"),
})
export type SetupChatInput = z.infer<typeof SetupChatInput>

export type SetupChatAnswer = { reply: string; suggestion: string | null; followUps: string[] }

/** At most this many free questions per reading (Studio shows the same limit). */
export const CHAT_QUESTION_LIMIT = 4

/**
 * At most this many paid AI calls per reading: each question can take two (one retry). A failed or
 * cut-short question is given back, but its calls are not, so failures can't be repeated forever.
 */
export const CHAT_CALL_LIMIT = CHAT_QUESTION_LIMIT * 2

/** Room for the JSON reply plus a thinking model's reasoning, which comes out of the same budget. */
const CHAT_MAX_TOKENS = 2048

/** The request body is a few kilobytes of text at most. */
const CHAT_BODY_MAX_BYTES = 16 * 1024

/**
 * The reply names layouts as the screen does: an id the model let slip ("two_column_story", matched
 * exactly, so a word like "LLM" in the prose stays) becomes the layout's name.
 */
export function nameLayouts(text: string, names: Partial<Record<string, string>>): string {
  const ids = [...LAYOUT_IDS].sort((a, b) => b.length - a.length)
  return text.replace(new RegExp(String.raw`(?<![\w-])(?:${ids.join("|")})(?![\w-])`, "g"), (id) => names[id] ?? id)
}

/** The locale's language in English ("Brazilian Portuguese"), the way the prompt names it. */
export function languageName(locale: string): string {
  try {
    return new Intl.DisplayNames(["en"], { type: "language" }).of(locale) ?? "English"
  } catch {
    return "English"
  }
}

function contextOf(rec: SetupRecommendation, input: SetupChatInput) {
  const labels = rec.readings?.labels
  const placement = labels ? Object.entries(labels.counts.placement).map(([k, n]) => `${n} ${k.replace("-", " ")}`).join(", ") : "unknown"
  const composition = rec.facts.find((f) => f.id === "composition")
  const genre = rec.facts.find((f) => f.id === "genre")?.value ?? "unknown"
  const name = (id: string) => input.layoutNames[id as keyof typeof input.layoutNames] ?? id
  return {
    language: languageName(input.locale),
    layouts: LAYOUT_IDS.map((id) => ({ id, name: name(id) })),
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
    candidates: input.candidates.map((c) => ({ id: c.id, name: name(c.id), pages: c.pages })),
    allowed: input.allowed,
    changeable_later: !rec.lockedSettings.includes("renderStrategy"),
    answers: input.answers,
    history: input.history,
    question: input.question,
  }
}

/** Asks once. The reply is trimmed to the shape the screen shows; a suggestion outside the allowed list is dropped. */
export async function askSetupChat(model: LLMModel, rec: SetupRecommendation, input: SetupChatInput, signal?: AbortSignal): Promise<SetupChatAnswer> {
  const res = await model.generateObject<Reply>({
    schema: Reply,
    prompt: SETUP_CHAT_PROMPT,
    context: contextOf(rec, input),
    maxRetries: 1,
    maxTokens: CHAT_MAX_TOKENS,
    signal,
    validate: (raw) => {
      const r = Reply.safeParse(raw)
      if (!r.success) return { valid: false, errors: [r.error.message] }
      if (r.data.suggestion && !input.allowed.includes(r.data.suggestion)) return { valid: false, errors: [`suggestion must be one of: ${input.allowed.join(", ")} (or null)`] }
      return { valid: true, errors: [] }
    },
    log: { taskType: SETUP_CHAT_LOG_STEP, promptName: SETUP_CHAT_PROMPT },
  })
  const out = res.object
  return {
    reply: nameLayouts(out.reply.trim(), input.layoutNames),
    suggestion: out.suggestion && input.allowed.includes(out.suggestion) ? out.suggestion : null,
    followUps: out.followUps.map((f) => nameLayouts(f.trim(), input.layoutNames)).filter(Boolean).slice(0, 2),
  }
}

/** The model the assistant answers with: the config's setup_assistant_model, else its default model. */
export function setupChatModelId(configPath?: string): string {
  const config = loadConfig(configPath)
  return config.setup_assistant_model || config.default_model || DEFAULT_LLM_MODEL_ID
}

function createChatModel(opts: { modelId: string; booksDir: string; promptsDir: string; configPath?: string; providerCredentials?: ReturnType<typeof readProviderCredentials>; onLog: (e: LlmLogEntry) => void }) {
  const config = loadConfig(opts.configPath)
  return createLLMModel({
    modelId: opts.modelId,
    cacheDir: setupCacheDir(opts.booksDir),
    promptEngine: createPromptEngine([path.resolve(opts.promptsDir)], { basePromptModelId: config.base_prompt_model }),
    onLog: opts.onLog,
    providerCredentials: opts.providerCredentials,
    logLevel: "silent",
  })
}

/**
 * GET  /setup-recommendation/:id/chat — whether the assistant can answer (its model has credentials).
 * POST /setup-recommendation/:id/chat — one question; 404 "expired" when the recommendation is gone.
 */
export function createSetupChatRoutes(booksDir: string, promptsDir: string, configPath?: string, deps: { createModel?: typeof createChatModel } = {}) {
  const makeModel = deps.createModel ?? createChatModel
  const app = new Hono()
  app.get("/setup-recommendation/:id/chat", (c) => {
    if (!heldRecommendation(c.req.param("id"))) return c.json({ available: false })
    try {
      assertModelCredentials("structured-text", setupChatModelId(configPath), readProviderCredentials(c))
      return c.json({ available: true })
    } catch {
      return c.json({ available: false })
    }
  })
  app.post(
    "/setup-recommendation/:id/chat",
    bodyLimit({ maxSize: CHAT_BODY_MAX_BYTES, onError: (c) => c.json({ error: "The question is too long" }, 413) }),
    async (c) => {
      const parsed = SetupChatInput.safeParse(await c.req.json().catch(() => null))
      if (!parsed.success) return c.json({ error: parsed.error.issues[0]?.message ?? "bad input" }, 400)
      const held = heldRecommendation(c.req.param("id"))
      if (!held) return c.json({ error: "This reading has expired; read the PDF again.", code: "expired" }, 404)
      // Counted before the AI call, so questions sent at once can't pass the limit; one that fails is given back.
      if (held.calls() >= CHAT_CALL_LIMIT || !held.takeQuestion(CHAT_QUESTION_LIMIT)) return c.json({ error: "You've reached the question limit for this reading.", code: "limit" }, 429)
      try {
        const model = makeModel({ modelId: setupChatModelId(configPath), booksDir, promptsDir, configPath, providerCredentials: readProviderCredentials(c), onLog: held.log })
        const answer = await askSetupChat(model, held.recommendation, parsed.data, c.req.raw.signal)
        return c.json(answer)
      } catch (err) {
        held.giveBackQuestion()
        if (c.req.raw.signal.aborted) throw err
        return c.json({ error: formatProviderError(err) }, 502)
      }
    },
  )
  return app
}
