import { z } from "zod"

/** Shared contract of the Look step's chat and `POST /setup-recommendation/:id/chat`: a limit changed here moves both sides. */

export const SETUP_CHAT_LAYOUT_IDS = ["fixed_layout", "two_column_story", "single_column", "llm", "llm-overlay"] as const
export const SetupChatLayoutId = z.enum(SETUP_CHAT_LAYOUT_IDS)
export type SetupChatLayoutId = z.infer<typeof SetupChatLayoutId>

/** Free questions per reading. */
export const SETUP_CHAT_QUESTION_LIMIT = 4
/** The most paid AI calls one question can make: the call and one retry. */
export const SETUP_CHAT_CALLS_PER_QUESTION = 2
/** Paid AI calls per reading. Failed questions are given back but their calls aren't, so failures can't repeat forever. */
export const SETUP_CHAT_CALL_LIMIT = SETUP_CHAT_QUESTION_LIMIT * SETUP_CHAT_CALLS_PER_QUESTION
/** Earlier question/reply pairs sent along with a new question. */
export const SETUP_CHAT_HISTORY_LIMIT = 3
export const SETUP_CHAT_QUESTION_MAX = 500
export const SETUP_CHAT_REPLY_MAX = 1200

const Text = (max: number) => z.string().trim().min(1).max(max)

export const SetupChatInput = z.object({
  candidates: z.array(z.object({ id: SetupChatLayoutId, pages: z.number().int().min(0).max(100_000).nullable() })).min(1).max(2),
  allowed: z.array(SetupChatLayoutId).min(1).max(SETUP_CHAT_LAYOUT_IDS.length),
  layoutNames: z.record(SetupChatLayoutId, Text(120)).default({}),
  answers: z.array(z.object({ question: Text(300), answer: Text(120) })).max(4).default([]),
  history: z.array(z.object({ question: Text(SETUP_CHAT_QUESTION_MAX), reply: Text(SETUP_CHAT_REPLY_MAX) })).max(SETUP_CHAT_HISTORY_LIMIT).default([]),
  question: Text(SETUP_CHAT_QUESTION_MAX),
  /** A locale code, never free text, so nothing but a language reaches the prompt. */
  locale: z.string().regex(/^[a-z]{2,3}(-[A-Z]{2})?$/).default("en"),
})
export type SetupChatInput = z.infer<typeof SetupChatInput>

export const SetupChatAnswer = z.object({
  reply: z.string().refine((reply) => reply.trim().length > 0),
  suggestion: SetupChatLayoutId.nullable(),
  followUps: z.array(z.string()),
})
export type SetupChatAnswer = z.infer<typeof SetupChatAnswer>
