import { createLocalPrefs } from "./local-prefs"

/** Which personality ADT has in Add Book, saved on this machine. Each id matches the name people see; Classic is the default. */
export const ASSISTANT_IDS = ["classic", "scientist", "emo", "rocker", "singer", "painter", "pirate", "sensei", "hooper"] as const
export type AssistantId = (typeof ASSISTANT_IDS)[number]

export interface AssistantPrefs {
  assistant: AssistantId
}

const STORAGE_KEY = "adt.assistant"

const DEFAULTS: AssistantPrefs = { assistant: "classic" }

function isAssistantId(value: unknown): value is AssistantId {
  return typeof value === "string" && (ASSISTANT_IDS as readonly string[]).includes(value)
}

/** Ids saved by earlier test builds, before each id was renamed to match its personality's name. */
const RENAMED = new Map<string, AssistantId>([
  ["wizard", "classic"],
  ["nerdy", "scientist"],
  ["karateka", "sensei"],
  ["player", "hooper"],
])

// Old ids move to their new names; unknown or retired values (e.g. "orb", "skater", the old `serious` flag) fall back to Classic.
const prefs = createLocalPrefs<AssistantPrefs>(STORAGE_KEY, DEFAULTS, (parsed) => {
  const saved = typeof parsed.assistant === "string" ? (RENAMED.get(parsed.assistant) ?? parsed.assistant) : parsed.assistant
  return isAssistantId(saved) ? { assistant: saved } : DEFAULTS
})

export const getAssistantPrefs = prefs.get
export const setAssistantPrefs = prefs.set

export function useAssistantPrefs() {
  return prefs.use()
}
