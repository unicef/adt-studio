// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest"
import { focusOpener } from "./settingsOpener"

const button = (id: string) => Object.assign(document.createElement("button"), { id })
afterEach(() => document.body.replaceChildren())

it("finds the button again when its screen was drawn again, a moment later", async () => {
  const opener = button("settings")
  focusOpener(opener, "settings")
  await new Promise((resolve) => setTimeout(resolve, 40))
  const again = button("settings")
  document.body.append(again)
  await vi.waitFor(() => expect(document.activeElement).toBe(again))
})

it("leaves the focus where the person put it meanwhile", async () => {
  const other = button("other")
  document.body.append(other)
  focusOpener(null, "settings")
  other.focus()
  document.body.append(button("settings"))
  await new Promise((resolve) => setTimeout(resolve, 60))
  expect(document.activeElement).toBe(other)
})
