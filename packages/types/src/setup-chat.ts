import { z } from "zod"

/**
 * The Add Book assistant's free questions (issue #333): the contract between the Look step's chat
 * (Studio's LookDecision/AskBox) and the API's `POST /setup-recommendation/:id/chat`. One
 * definition, so a limit changed here moves both sides.
 */

/** The page layouts the chat can talk about. */
export const SETUP_CHAT_LAYOUT_IDS = ["fixed_layout", "two_column_story", "single_column", "llm", "llm-overlay"] as const
export const SetupChatLayoutId = z.enum(SETUP_CHAT_LAYOUT_IDS)
export type SetupChatLayoutId = z.infer<typeof SetupChatLayoutId>

/** At most this many free questions per reading. */
export const SETUP_CHAT_QUESTION_LIMIT = 4
/**
 * At most this many paid AI calls per reading: each question can take two (one retry). A failed or
 * cut-short question is given back, but its calls are not, so failures can't be repeated forever.
 */
export const SETUP_CHAT_CALL_LIMIT = SETUP_CHAT_QUESTION_LIMIT * 2
/** How many earlier questions and replies go along with a new question. */
export const SETUP_CHAT_HISTORY_LIMIT = 3
/** The longest question, in characters. */
export const SETUP_CHAT_QUESTION_MAX = 500
/** The longest earlier reply sent back as history, in characters. */
export const SETUP_CHAT_REPLY_MAX = 1200

const Text = (max: number) => z.string().trim().min(1).max(max)

export const SetupChatInput = z.object({
  /** The two layouts the chat is between, each with how many pages read fit it. */
  candidates: z.array(z.object({ id: SetupChatLayoutId, pages: z.number().int().min(0).max(100_000).nullable() })).min(1).max(2),
  /** The layouts the book's kind allows; a suggestion must be one of them. */
  allowed: z.array(SetupChatLayoutId).min(1).max(SETUP_CHAT_LAYOUT_IDS.length),
  /** Each layout's name as the screen shows it, in the person's language. */
  layoutNames: z.record(SetupChatLayoutId, Text(120)).default({}),
  answers: z.array(z.object({ question: Text(300), answer: Text(120) })).max(4).default([]),
  history: z.array(z.object({ question: Text(SETUP_CHAT_QUESTION_MAX), reply: Text(SETUP_CHAT_REPLY_MAX) })).max(SETUP_CHAT_HISTORY_LIMIT).default([]),
  question: Text(SETUP_CHAT_QUESTION_MAX),
  /** The app's locale ("en", "pt-BR"): a code, never free text, so nothing but a language reaches the prompt. */
  locale: z.string().regex(/^[a-z]{2,3}(-[A-Z]{2})?$/).default("en"),
})
export type SetupChatInput = z.infer<typeof SetupChatInput>

/** The assistant's answer: a short reply, an optional layout to confirm, and up to two follow-ups. */
export const SetupChatAnswer = z.object({
  reply: z.string().refine((reply) => reply.trim().length > 0),
  suggestion: SetupChatLayoutId.nullable(),
  followUps: z.array(z.string()),
})
export type SetupChatAnswer = z.infer<typeof SetupChatAnswer>
