import { useSyncExternalStore } from "react"

/**
 * How Add Book's assistant looks, on this machine. `serious`: a calm orb of light instead of the
 * cartoon book wizard (no confetti, no hop, a neutral name). Off by default: the wizard is the default.
 */
export interface AssistantPrefs {
  serious: boolean
}

const STORAGE_KEY = "adt.assistant"

const DEFAULTS: AssistantPrefs = { serious: false }

function read(): AssistantPrefs {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return DEFAULTS
    const parsed = JSON.parse(raw) as Partial<AssistantPrefs>
    return { serious: typeof parsed.serious === "boolean" ? parsed.serious : DEFAULTS.serious }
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
