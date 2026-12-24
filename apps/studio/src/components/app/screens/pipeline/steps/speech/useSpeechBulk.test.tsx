// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import type { ReactNode } from "react"
import { afterEach, expect, it, vi } from "vitest"

vi.mock("@lingui/react/macro", () => ({
  Trans: ({ children }: { children: ReactNode }) => <>{children}</>,
  useLingui: () => ({ t: (strings: TemplateStringsArray, ...values: unknown[]) => strings.reduce((text, part, index) => text + part + (values[index] ?? ""), "") }),
}))
const { useSpeechBulk } = await import("./useSpeechBulk")
afterEach(cleanup)

const action = (more = {}) => ({ onConfirm: vi.fn(), disabled: false, reason: null as string | null, ...more })
function Screen({ timing, remove }: { timing: ReturnType<typeof action>; remove: ReturnType<typeof action> }) {
  const bulk = useSpeechBulk({ transcribeAll: timing, deleteAll: remove, languageName: "English", hex: "#e11d48" })
  return (
    <>
      {bulk.note}
      {bulk.items.map((item, index) => ("separator" in item ? null : <button key={index} disabled={item.disabled} onClick={item.onClick}>{item.label}</button>))}
      {bulk.dialog}
    </>
  )
}

it("deletes the audio only after the question", () => {
  const timing = action()
  const remove = action()
  render(<Screen timing={timing} remove={remove} />)
  fireEvent.click(screen.getByText("Delete all audio"))
  expect(remove.onConfirm).not.toHaveBeenCalled()
  expect(screen.getByRole("alertdialog").textContent).toContain("every language and voice in this book")
  fireEvent.click(screen.getByRole("button", { name: "Delete all audio" }))
  expect(remove.onConfirm).toHaveBeenCalledOnce()
  expect(timing.onConfirm).not.toHaveBeenCalled()
})

it("says why word timing can't be added", () => {
  render(<Screen timing={action({ disabled: true, reason: "Word timing needs an OpenAI key in AI access." })} remove={action()} />)
  expect(screen.getByText("Word timing needs an OpenAI key in AI access.")).toBeTruthy()
  expect(screen.getByText("Add word timing to every clip in English").closest("button")?.disabled).toBe(true)
})
