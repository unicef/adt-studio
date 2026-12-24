// @vitest-environment jsdom
import { useState } from "react"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"

vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({ t: (parts: TemplateStringsArray) => parts.join("") }),
  Trans: ({ children }: { children: React.ReactNode }) => children,
}))
vi.mock("@/hooks/use-platform", () => ({ usePlatform: () => "linux" }))
vi.mock("@/hooks/use-window-controls", () => ({ useWindowControls: () => ({ available: false }) }))
import { ImageCropDialog } from "./ImageCropDialog"
afterEach(cleanup)

const leave = vi.fn()
function Page() {
  const [open, setOpen] = useState(false)
  return (
    <div style={{ transform: "translate(0)" }}>
      <button onClick={() => setOpen(true)}>Recrop</button>
      <button onClick={leave}>Sectioning</button>
      {open && <ImageCropDialog imageSrc="page.png" onApply={async () => {}} onClose={() => setOpen(false)} />}
    </div>
  )
}

it("covers the page, keeps the focus inside, and gives it back to what opened it", async () => {
  const { container } = render(<Page />)
  const opener = screen.getByRole("button", { name: "Recrop" })
  opener.focus()
  fireEvent.click(opener)
  const dialog = screen.getByRole("dialog", { name: "Crop Image" })
  // Outside the screen it was opened from: nothing there can be drawn over it, and nothing there can be reached.
  expect(container.contains(dialog)).toBe(false)
  expect(screen.queryByRole("button", { name: "Sectioning" })).toBeNull()
  await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true))
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
  await waitFor(() => expect(document.activeElement).toBe(opener))
})

it("closes with Escape", () => {
  render(<Page />)
  fireEvent.click(screen.getByRole("button", { name: "Recrop" }))
  fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" })
  expect(screen.queryByRole("dialog")).toBeNull()
})
