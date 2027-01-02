/**
 * Reads the held recommendation by id, not a browser copy, and logs its calls into that
 * recommendation's log so they reach the book's LLM log (principle 4).
 */
import path from "node:path"
import { Hono } from "hono"
import { bodyLimit } from "hono/body-limit"
import { z } from "zod"
import { assertModelCredentials, captureTaskPromptInput, createLLMModel, formatProviderError, type LLMModel, type LlmLogEntry } from "@adt/llm"
import { loadConfig } from "@adt/pipeline"
import { SETUP_CHAT_LOG_STEP } from "@adt/storage"
import {
  DEFAULT_BASE_PROMPT_MODEL_ID,
  DEFAULT_LLM_MODEL_ID,
  SETUP_CHAT_CALL_LIMIT,
  SETUP_CHAT_CALLS_PER_QUESTION,
  SETUP_CHAT_LAYOUT_IDS,
  SETUP_CHAT_QUESTION_LIMIT,
  SetupChatInput,
  SetupChatLayoutId,
  type SetupChatAnswer,
  type SetupRecommendation,
} from "@adt/types"
import { readProviderCredentials } from "../middleware/provider-credentials.js"
import { heldRecommendation, setupCacheDir } from "./setup-recommendation.js"

export const SETUP_CHAT_PROMPT = "setup_look_chat"

/** Bounded so a reply fits back into `SetupChatInput.history`; a longer one is retried. */
const Reply = z.object({
  reply: z.string().trim().min(1).max(900),
  suggestion: SetupChatLayoutId.nullable(),
  followUps: z.array(z.string().trim().min(1).max(120)).max(2),
})
type Reply = z.infer<typeof Reply>

/** Room for the JSON reply plus a thinking model's reasoning, which comes out of the same budget. */
const CHAT_MAX_TOKENS = 2048

const CHAT_BODY_MAX_BYTES = 16 * 1024

/** Swaps a layout id the model let slip for its name; whole ids only, so a word like "LLM" in prose stays. */
export function nameLayouts(text: string, names: Partial<Record<string, string>>): string {
  const ids = [...SETUP_CHAT_LAYOUT_IDS].sort((a, b) => b.length - a.length)
  return text.replace(new RegExp(String.raw`(?<![\w-])(?:${ids.join("|")})(?![\w-])`, "g"), (id) => names[id] ?? id)
}

export function languageName(locale: string): string {
  try {
    return new Intl.DisplayNames(["en"], { type: "language" }).of(locale) ?? "English"
  } catch {
    return "English"
  }
}

const GENRE_WORDS: Partial<Record<string, string>> = { story: "a story book", textbook: "a school book", reference: "a reference book" }

function contextOf(rec: SetupRecommendation, input: SetupChatInput) {
  const labels = rec.readings?.labels
  const placement = labels ? Object.entries(labels.counts.placement).map(([k, n]) => `${n} ${k.replace("-", " ")}`).join(", ") : "unknown"
  const composition = rec.facts.find((f) => f.id === "composition")
  const genre = rec.facts.find((f) => f.id === "genre")?.value ?? "unknown"
  const name = (id: string) => input.layoutNames[id as keyof typeof input.layoutNames] ?? id
  return {
    language: languageName(input.locale),
    layouts: SETUP_CHAT_LAYOUT_IDS.map((id) => ({ id, name: name(id) })),
    book: {
      genre: GENRE_WORDS[genre] ?? "a book",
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

export async function askSetupChat(model: LLMModel, rec: SetupRecommendation, input: SetupChatInput, signal?: AbortSignal): Promise<SetupChatAnswer> {
  const res = await model.generateObject<Reply>({
    schema: Reply,
    prompt: SETUP_CHAT_PROMPT,
    context: contextOf(rec, input),
    maxRetries: SETUP_CHAT_CALLS_PER_QUESTION - 1,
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

type Config = ReturnType<typeof loadConfig>
type Credentials = ReturnType<typeof readProviderCredentials>

const chatModelOf = (config: Config) => config.setup_assistant_model || config.default_model || DEFAULT_LLM_MODEL_ID

export function setupChatModelId(configPath: string | undefined, booksRoot: string | null): string {
  return chatModelOf(loadConfig(configPath, booksRoot))
}

/**
 * One question's model. Its prompt is captured once here (SPEC-0011's frozen
 * per-operation input): the shared prompts root alone, since no book exists yet,
 * with legacy precedence. The question's retries render those captured bytes; the
 * next question captures again. A prompt that cannot be read throws here, before
 * any provider call, inside the route's existing failure path.
 */
function createChatModel(opts: { config: Config; booksDir: string; promptsDir: string; providerCredentials?: Credentials; onLog: (e: LlmLogEntry) => void }) {
  const { config } = opts
  const frozen = captureTaskPromptInput({
    name: SETUP_CHAT_PROMPT,
    task: SETUP_CHAT_LOG_STEP,
    // Its own setting (Settings → Models → Add Book assistant), else the default model.
    model: { effective: chatModelOf(config), source: config.setup_assistant_model ? { kind: "own" } : { kind: "default" } },
    basePromptModelId: config.base_prompt_model ?? DEFAULT_BASE_PROMPT_MODEL_ID,
    roots: { book: null, prompts: path.resolve(opts.promptsDir) },
    precedence: { mode: "legacy" },
  })
  return createLLMModel({
    modelId: chatModelOf(config),
    cacheDir: setupCacheDir(opts.booksDir),
    promptEngine: frozen.engine,
    onLog: opts.onLog,
    providerCredentials: opts.providerCredentials,
    logLevel: "silent",
  })
}

export function createSetupChatRoutes(
  booksDir: string,
  promptsDir: string,
  configPath?: string,
  deps: { createModel?: typeof createChatModel; assertModel?: (credentials: Credentials) => void } = {},
) {
  const makeModel = deps.createModel ?? createChatModel
  const assertModel = deps.assertModel ?? ((credentials: Credentials) => assertModelCredentials("structured-text", setupChatModelId(configPath, booksDir), credentials))
  const app = new Hono()
  app.get("/setup-recommendation/:id/chat", (c) => {
    if (!heldRecommendation(c.req.param("id"))) return c.json({ available: false })
    try {
      assertModel(readProviderCredentials(c))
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
      // A model that can't be used (no key) is refused before a question is taken: nothing was billed.
      try {
        assertModel(readProviderCredentials(c))
      } catch (err) {
        return c.json({ error: formatProviderError(err) }, 502)
      }
      const question = held.startQuestion({ questions: SETUP_CHAT_QUESTION_LIMIT, calls: SETUP_CHAT_CALL_LIMIT, callsPerQuestion: SETUP_CHAT_CALLS_PER_QUESTION })
      if (!question) return c.json({ error: "You've reached the question limit for this reading.", code: "limit" }, 429)
      try {
        const model = makeModel({ config: loadConfig(configPath, booksDir), booksDir, promptsDir, providerCredentials: readProviderCredentials(c), onLog: question.log })
        const answer = await askSetupChat(model, held.recommendation, parsed.data, c.req.raw.signal)
        question.end("answered")
        return c.json(answer)
      } catch (err) {
        const cancelled = c.req.raw.signal.aborted
        question.end(cancelled ? "cancelled" : "failed")
        if (cancelled) throw err
        return c.json({ error: formatProviderError(err) }, 502)
      }
    },
  )
  return app
}
