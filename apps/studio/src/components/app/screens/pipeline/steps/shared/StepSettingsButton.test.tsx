// @vitest-environment jsdom
import React from "react"
import { afterEach, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"

const bar = vi.hoisted(() => ({ settings: null as { label: string; onOpen: () => void } | null }))
vi.mock("@lingui/react/macro", () => ({
  Trans: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
  useLingui: () => ({ t: (parts: TemplateStringsArray) => parts.join("") }),
}))
vi.mock("@/components/app/screens/pipeline/chrome/PipelineChrome", () => ({ useBarSettings: () => bar.settings }))
import { StepSettingsButton } from "./StepSettingsButton"

afterEach(cleanup)

it.each(["tile", "row"] as const)("opens the step's own settings dialog (%s header)", (look) => {
  const onOpen = vi.fn()
  bar.settings = { label: "Extract settings", onOpen }
  render(<StepSettingsButton look={look} />)
  fireEvent.click(screen.getByRole("button", { name: "Settings" }))
  expect(onOpen).toHaveBeenCalledTimes(1)
})

it("shows nothing on a step without settings", () => {
  bar.settings = null
  const { container } = render(<StepSettingsButton look="row" />)
  expect(container.innerHTML).toBe("")
})
