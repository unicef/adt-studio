import { useSyncExternalStore } from "react"

/**
 * Which assistant Add Book shows, on this machine: the classic ADT Wizard or another book from the
 * cast (each wears the wizard hat in its own colours). The classic wizard is the default.
 */
export const ASSISTANT_IDS = ["wizard", "nerdy", "emo", "rocker", "singer", "skater", "painter", "pirate", "karateka"] as const
export type AssistantId = (typeof ASSISTANT_IDS)[number]

export interface AssistantPrefs {
  assistant: AssistantId
}

const STORAGE_KEY = "adt.assistant"

const DEFAULTS: AssistantPrefs = { assistant: "wizard" }

function isAssistantId(value: unknown): value is AssistantId {
  return typeof value === "string" && (ASSISTANT_IDS as readonly string[]).includes(value)
}

function read(): AssistantPrefs {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return DEFAULTS
    const parsed = JSON.parse(raw) as { assistant?: unknown }
    // Anything else (an unknown id, the retired calm light "orb", or the old `serious` switch) falls back to the wizard.
    return isAssistantId(parsed.assistant) ? { assistant: parsed.assistant } : DEFAULTS
  } catch {
    return DEFAULTS
  }
}

let current = read()
const listeners = new Set<() => void>()

function emit() {
  for (const listener of listeners) listener()
}

if (typeof window !== "undefined") {
  window.addEventListener("storage", (event) => {
    if (event.key !== STORAGE_KEY) return
    current = read()
    emit()
  })
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function getAssistantPrefs(): AssistantPrefs {
  return current
}

export function setAssistantPrefs(patch: Partial<AssistantPrefs>) {
  current = { ...current, ...patch }
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(current))
  } catch {
    /* ignore */
  }
  emit()
}

export function useAssistantPrefs() {
  return [useSyncExternalStore(subscribe, getAssistantPrefs), setAssistantPrefs] as const
}
