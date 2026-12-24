// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { useState } from "react"
import { afterEach, expect, it, vi } from "vitest"

vi.mock("@lingui/core/macro", async () => (await import("@/components/app/screens/pipeline/sharing/linguiMock")).coreMacro)
vi.mock("@lingui/react/macro", async () => (await import("@/components/app/screens/pipeline/sharing/linguiMock")).reactMacro)
vi.mock("@/components/publication-feedback/RelativeTime", () => ({ RelativeTime: () => null }))
vi.mock("@/components/ui/scroll-area", () => ({ ScrollArea: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }))
vi.mock("./commentParts", () => ({ AuthorDot: () => null, PinPlace: () => null }))
const { CommentReader } = await import("./CommentReader")

afterEach(cleanup)

type Props = Parameters<typeof CommentReader>[0]
const pin = { thread: { root: { id: "c1", author_name: "Ana", body: "Hm" }, replies: [], resolved: false } } as unknown as Props["pin"]

function Reader() {
  const [state, setState] = useState<"open" | "held" | "failed">("open")
  const held = { isHeld: () => state === "held", failed: new Set(state === "failed" ? ["c1"] : []), hold: () => setState("held"), undo: () => setState("open") }
  const comments = { pins: [pin], index: 0, held, drafts: new Map(), select: () => {}, reply: vi.fn(), reopen: vi.fn() } as unknown as Props["comments"]
  return (
    <>
      <CommentReader pin={pin} comments={comments} />
      <button onClick={() => setState("failed")}>the resolve fails</button>
    </>
  )
}
const button = (name: string) => screen.getByRole("button", { name })
const press = (name: string) => {
  button(name).focus()
  fireEvent.click(button(name))
}

it("keeps the keyboard on the button that takes the place of the one pressed", () => {
  render(<Reader />)
  press("Resolve")
  expect(document.activeElement).toBe(button("Undo"))
  press("Undo")
  expect(document.activeElement).toBe(button("Resolve"))
  press("Resolve")
  fireEvent.click(button("the resolve fails"))
  expect(document.activeElement).toBe(button("Try again"))
})

it("takes no focus from somewhere else", () => {
  render(<Reader />)
  press("Resolve")
  screen.getByRole("textbox").focus()
  fireEvent.click(button("the resolve fails"))
  expect(document.activeElement).toBe(screen.getByRole("textbox"))
})
