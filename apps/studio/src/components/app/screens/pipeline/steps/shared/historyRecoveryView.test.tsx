// @vitest-environment jsdom
import React from "react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"

vi.mock("@lingui/react/macro", () => ({ Trans: ({ children }: { children: React.ReactNode }) => <>{children}</> }))
vi.mock("@tanstack/react-router", () => ({ Link: ({ children }: { children: React.ReactNode }) => <a href="#history">{children}</a> }))
vi.mock("./StepShell", () => ({ FULL_BODY_CLASSNAME: "full" }))

const { ApiError } = await import("@/api/client")
const { historyRecoveryView } = await import("./historyRecoveryView")

const props = { label: "lab-triste" } as Parameters<typeof historyRecoveryView>[0]
const historyError = new ApiError("Saved book history is unreadable.", 409, "HISTORY_REPAIR_REQUIRED")

afterEach(cleanup)

describe("historyRecoveryView", () => {
  it("shows the message, Inspect history and Retry for unreadable history", () => {
    const retry = vi.fn()
    const view = historyRecoveryView(props, historyError, retry)
    render(<>{view?.children}</>)
    expect(screen.getByRole("alert").textContent).toContain("Saved book history is unreadable.")
    expect(screen.getByText("Inspect history")).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: "Retry" }))
    expect(retry).toHaveBeenCalledOnce()
  })

  it("leaves every other state to the screen", () => {
    expect(historyRecoveryView(props, null, vi.fn())).toBeNull()
    expect(historyRecoveryView(props, new ApiError("busy", 409, "BOOK_BUSY"), vi.fn())).toBeNull()
    expect(historyRecoveryView(props, new Error("network"), vi.fn())).toBeNull()
  })
})
