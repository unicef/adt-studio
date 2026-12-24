// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import type { BookSummary } from "@/api/client"

const mocks = vi.hoisted(() => ({ navigate: vi.fn(), ui: "new" as "new" | "classic" }))
vi.mock("@lingui/react/macro", async () => (await import("@/components/parts/testing/linguiMock")).linguiMock)
vi.mock("@lingui/core/macro", async () => (await import("@/components/parts/testing/linguiMock")).linguiCoreMock)
vi.mock("@tanstack/react-router", () => ({ useNavigate: () => mocks.navigate }))
vi.mock("@/hooks/use-pipeline-ui", () => ({ getPipelineUi: () => mocks.ui }))
vi.mock("../../BookCover", () => ({ BookCover: () => null }))
vi.mock("../../data", () => ({ toBookVM: (book: BookSummary) => ({ displayTitle: book.label, authors: "", hasStages: true }) }))
import { ContributionRow } from "./ContributionRow"

afterEach(cleanup)

it.each([
  ["new", { to: "/pipeline/$label/export", params: { label: "raven-p1" } }],
  ["classic", { to: "/books/$label/$step", params: { label: "raven-p1", step: "export" } }],
] as const)("exports a part on the %s screens", (ui, route) => {
  mocks.ui = ui
  render(<ContributionRow book={{ label: "raven-p1", part: { sourceLabel: "raven", range: { startPage: 1, endPage: 3 } } } as BookSummary} locale="en" />)
  fireEvent.click(screen.getByRole("button", { name: /Export & return/ }))
  expect(mocks.navigate).toHaveBeenLastCalledWith(route)
})
