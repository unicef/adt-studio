// @vitest-environment jsdom
import { act, cleanup, render } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import { Face } from "../../../shared/live/face"
import type { LookTurn } from "../../../shared/useAnswers"
import { LookChatTurns } from "./AskBox"

vi.mock("@lingui/core/macro", () => ({ msg: (s: TemplateStringsArray) => ({ id: s.join("") }) }))
vi.mock("@lingui/react", () => ({ useLingui: () => ({ i18n: { _: (d: { id: string }) => d.id } }) }))
vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({ t: (s: TemplateStringsArray) => s.join("") }),
  Trans: ({ children }: { children: React.ReactNode }) => children,
}))
vi.mock("@/components/wizard/core/pdf/usePageThumb", () => ({}))

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

it("AC-9: a delayed Look reply restarts one blink window on the same avatar", () => {
  vi.useFakeTimers()
  const blink = vi.spyOn(Face.prototype, "blink")
  const turn = (response?: LookTurn["response"]) => (
    <LookChatTurns
      index={0}
      chat={{ turns: [{ question: "Which layout?", position: 0, response }], busy: !response, limitReached: false, submit: vi.fn() }}
      name={String}
      selected=""
      onSelect={vi.fn()}
      allowed={[]}
    />
  )
  const view = render(turn())
  const face = view.container.querySelector(".gd-buddy svg")
  expect(face).not.toBeNull()
  act(() => void vi.advanceTimersByTime(8000))
  expect(blink).toHaveBeenCalledTimes(1)
  const answer = { reply: "Try a single column.", suggestion: null, followUps: [] }
  view.rerender(turn(answer))
  expect(view.container.querySelector(".gd-buddy svg")).toBe(face)
  act(() => void vi.advanceTimersByTime(5000))
  expect(blink).toHaveBeenCalledTimes(2)
  view.rerender(turn(answer))
  act(() => void vi.advanceTimersByTime(10000))
  expect(blink).toHaveBeenCalledTimes(2)
})
