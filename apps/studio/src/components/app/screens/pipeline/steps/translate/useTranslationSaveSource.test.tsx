// @vitest-environment jsdom
import { cleanup, renderHook } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import type { RowSave, TranslationSave } from "./useTranslationSave"
import { useTranslationSaveSource } from "./useTranslationSaveSource"

afterEach(cleanup)

const undo = vi.fn()
const saved = (at: number): RowSave => ({ state: "saved", previous: "", text: "", at })
const saves = (...rows: Array<[string, RowSave]>) => ({ rows: new Map(rows), error: null, undo, failedAnywhere: null }) as unknown as TranslationSave

it("offers Undo for the text saved last, with the time of that save", () => {
  const { result, rerender } = renderHook((save: TranslationSave) => useTranslationSaveSource(save), { initialProps: saves(["a", saved(1)]) })
  expect(result.current.lastChange?.at).toBe(1)
  rerender(saves(["a", saved(1)], ["b", saved(2)]))
  // The first text again, while the second still shows Saved.
  rerender(saves(["b", saved(2)], ["a", saved(3)]))
  expect(result.current.lastChange?.at).toBe(3)
  result.current.lastChange?.undo()
  expect(undo).toHaveBeenCalledExactlyOnceWith("a")
  rerender(saves())
  expect(result.current.lastChange).toBeNull()
  rerender(saves(["a", saved(4)]))
  expect(result.current.lastChange?.at).toBe(4)
})
