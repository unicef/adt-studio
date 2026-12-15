import { createLocalPrefs } from "./local-prefs"

/** Which assistant Add Book shows, saved on this machine. The classic wizard is the default. */
export const ASSISTANT_IDS = ["wizard", "nerdy", "emo", "rocker", "singer", "skater", "painter", "pirate", "karateka", "player"] as const
export type AssistantId = (typeof ASSISTANT_IDS)[number]

export interface AssistantPrefs {
  assistant: AssistantId
}

const STORAGE_KEY = "adt.assistant"

const DEFAULTS: AssistantPrefs = { assistant: "wizard" }

function isAssistantId(value: unknown): value is AssistantId {
  return typeof value === "string" && (ASSISTANT_IDS as readonly string[]).includes(value)
}

// Unknown or retired values (e.g. "orb", the old `serious` flag) fall back to the wizard.
const prefs = createLocalPrefs<AssistantPrefs>(STORAGE_KEY, DEFAULTS, (parsed) => (isAssistantId(parsed.assistant) ? { assistant: parsed.assistant } : DEFAULTS))

export const getAssistantPrefs = prefs.get
export const setAssistantPrefs = prefs.set

export function useAssistantPrefs() {
  return prefs.use()
}
