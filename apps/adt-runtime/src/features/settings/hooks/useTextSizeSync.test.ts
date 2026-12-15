// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest"
import { createStore } from "jotai"
import { appConfigAtom } from "@/shared/state/config.atoms"
import { embedModeAtom, textSizeAtom } from "@/shared/state/ui.atoms"
import type { TextScale, TextSize } from "@/features/settings/lib/text-scale"
import { effectiveTextSize, setTextScaleForTests, syncTextSize } from "./useTextSizeSync"

const CONFIG = { languages: { available: ["en"], default: "en" }, features: {} }

function watchedScale() {
  let size: TextSize = 100
  const scale = {
    apply: vi.fn((next: TextSize) => {
      size = next
    }),
    refresh: vi.fn(),
    flush: vi.fn(),
    get size() {
      return size
    },
    usedSize: 100 as TextSize,
    corrections: { straightened: 0, grown: 0 },
  } satisfies TextScale
  setTextScaleForTests(scale)
  return scale
}

afterEach(() => {
  setTextScaleForTests(null)
  localStorage.clear()
})

describe("which text size a book is shown at", () => {
  it("AC-10: the page follows the choice, and is measured again after a page turn", () => {
    const scale = watchedScale()
    const store = createStore()
    store.set(textSizeAtom, 150)

    syncTextSize(store, { remeasure: true })
    expect(scale.apply).toHaveBeenCalledExactlyOnceWith(150)
    expect(scale.refresh).not.toHaveBeenCalled()

    // The next page: the same size, new content to measure.
    syncTextSize(store, { remeasure: true })
    expect(scale.apply).toHaveBeenCalledTimes(1)
    expect(scale.refresh).toHaveBeenCalledTimes(1)

    // The setting's own hook, with nothing changed: nothing to do.
    syncTextSize(store)
    expect(scale.refresh).toHaveBeenCalledTimes(1)

    store.set(textSizeAtom, 100)
    syncTextSize(store)
    expect(scale.apply).toHaveBeenLastCalledWith(100)
  })

  it("AC-12: a stored value outside the five sizes is read as 100", () => {
    localStorage.setItem("textSize", "130")
    const store = createStore()
    expect(store.get(textSizeAtom)).toBe(100)
    expect(effectiveTextSize(store)).toBe(100)
  })

  it("AC-13: nothing is scaled in a fixed-layout book, whatever is stored", () => {
    const scale = watchedScale()
    const store = createStore()
    store.set(textSizeAtom, 200)
    store.set(appConfigAtom, { ...CONFIG, fixedLayout: true })

    syncTextSize(store, { remeasure: true })
    expect(effectiveTextSize(store)).toBe(100)
    expect(scale.apply).not.toHaveBeenCalled()
    // The choice itself is kept for the reader's other books.
    expect(store.get(textSizeAtom)).toBe(200)
  })

  it("an embedded section preview is not scaled", () => {
    const store = createStore()
    store.set(textSizeAtom, 200)
    store.set(embedModeAtom, true)
    expect(effectiveTextSize(store)).toBe(100)
  })
})
