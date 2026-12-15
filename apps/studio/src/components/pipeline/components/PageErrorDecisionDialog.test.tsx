// @vitest-environment jsdom
import React from "react"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
vi.mock("@lingui/react/macro", () => ({ Trans: ({ children }: { children: React.ReactNode }) => <>{children}</> }))
vi.mock("@lingui/react", () => ({ useLingui: () => ({ i18n: { _: () => "label" } }) }))
vi.mock("@lingui/core/macro", () => ({ msg: () => ({ message: "label" }) }))
vi.mock("../pipeline-i18n", () => ({ getStepLabelI18n: () => "Sectioning" }))
const run = vi.hoisted(() => ({
  pendingDecisions: [{ decisionId: "d1", pageId: "pg001", step: "page-sectioning", error: "SECTIONING_INPUT_UNREADABLE: saved page" }],
  resolveDecision: vi.fn(),
}))
vi.mock("@/hooks/use-book-run", () => ({ useBookRun: () => run }))
const translate = vi.hoisted(() => vi.fn(() => "Translated recovery guidance"))
vi.mock("@/lib/sectioning-error", () => ({ sectioningErrorMessage: translate }))
const { PageErrorDecisionDialog } = await import("./PageErrorDecisionDialog")
afterEach(cleanup)
it("presents the common translated error for live or reconnected pending decisions", () => {
  render(<PageErrorDecisionDialog />)
  expect(translate).toHaveBeenCalledWith("SECTIONING_INPUT_UNREADABLE: saved page")
  expect(screen.getByText("Translated recovery guidance")).toBeTruthy()
  expect(screen.queryByText(/SECTIONING_INPUT_UNREADABLE/)).toBeNull()
})
it("skips all failed pages of the shown step only", () => {
  run.pendingDecisions = [
    { decisionId: "d1", pageId: "pg001", step: "web-rendering", error: "x" },
    { decisionId: "d2", pageId: "pg002", step: "image-captioning", error: "x" },
    { decisionId: "d3", pageId: "pg003", step: "web-rendering", error: "x" },
  ]
  render(<PageErrorDecisionDialog />)
  fireEvent.click(screen.getByText(/Skip all failed pages/).closest("button")!)
  expect(run.resolveDecision.mock.calls).toEqual([["d1", "skip"], ["d3", "skip"]])
})
