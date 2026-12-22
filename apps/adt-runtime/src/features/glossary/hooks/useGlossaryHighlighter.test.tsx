// @vitest-environment jsdom
import { afterEach, expect, it } from "vitest"
import { act, cleanup, render } from "@testing-library/react"
import { createStore, Provider } from "jotai"
import { glossaryModeAtom } from "@/shared/state/ui.atoms"
import { GlossaryTermPopover } from "@/features/glossary/components/GlossaryTermPopover"
import { useGlossaryHighlighter } from "./useGlossaryHighlighter"

afterEach(cleanup)

function Highlighter() {
  useGlossaryHighlighter()
  return null
}

it("switching Highlight words on and off keeps the glossary hooks working", () => {
  const store = createStore()
  store.set(glossaryModeAtom, false)
  const errors: unknown[] = []
  const onError = (event: ErrorEvent) => errors.push(event.error)
  window.addEventListener("error", onError)
  try {
    render(
      <Provider store={store}>
        <Highlighter />
        <GlossaryTermPopover />
      </Provider>,
    )
    act(() => store.set(glossaryModeAtom, true))
    act(() => store.set(glossaryModeAtom, false))
    act(() => store.set(glossaryModeAtom, true))
  } finally {
    window.removeEventListener("error", onError)
  }
  expect(errors).toEqual([])
})
