import { useSyncExternalStore } from "react"

/**
 * Preferences saved on this machine under one localStorage key, shared by every hook that reads them
 * and kept in step with other windows. `parse` turns what was saved into valid prefs, falling back
 * to `defaults` field by field; nothing saved, or a value that isn't JSON, gives `defaults`.
 */
export function createLocalPrefs<T extends object>(key: string, defaults: T, parse: (saved: Partial<T>) => T) {
  function read(): T {
    try {
      const raw = localStorage.getItem(key)
      return raw ? parse(JSON.parse(raw) as Partial<T>) : defaults
    } catch {
      return defaults
    }
  }

  let current = read()
  const listeners = new Set<() => void>()
  const emit = () => {
    for (const listener of listeners) listener()
  }

  if (typeof window !== "undefined") {
    window.addEventListener("storage", (event) => {
      // A null key is localStorage.clear() in another window: that resets these too.
      if (event.key !== null && event.key !== key) return
      current = read()
      emit()
    })
  }

  const subscribe = (listener: () => void) => {
    listeners.add(listener)
    return () => listeners.delete(listener)
  }
  const get = (): T => current
  const set = (patch: Partial<T>) => {
    current = { ...current, ...patch }
    try {
      localStorage.setItem(key, JSON.stringify(current))
    } catch {
      /* ignore */
    }
    emit()
  }
  const use = () => [useSyncExternalStore(subscribe, get), set] as const
  return { get, set, use }
}
