// @vitest-environment jsdom
import type { ReactNode } from "react"
import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"

const state = vi.hoisted(() => ({ waiting: 0, running: false }))
vi.mock("@lingui/core/macro", async () => (await import("@/components/app/screens/pipeline/sharing/linguiMock")).coreMacro)
vi.mock("@lingui/react/macro", async () => (await import("@/components/app/screens/pipeline/sharing/linguiMock")).reactMacro)
vi.mock("@tanstack/react-router", () => ({ Link: ({ children, to, params, search: _search, ...rest }: { children: ReactNode; to: string; params: { label: string }; search: object }) => <a href={to.replace("$label", params.label)} {...rest}>{children}</a> }))
vi.mock("@/components/publication-feedback/use-feedback-badge", () => ({ useFeedbackBadge: () => ({ unresolvedCount: state.waiting }) }))
vi.mock("@/hooks/use-publish-run-notice", () => ({ useShareRunning: () => state.running }))
const { ShareButton } = await import("./ShareButton")

afterEach(cleanup)
const show = (more: Partial<typeof state> = {}, current = false) => {
  Object.assign(state, { waiting: 0, running: false }, more)
  render(<ShareButton label="raven" current={current} />)
  return screen.getByRole("link")
}

it("opens the book's Sharing screen", () => {
  const link = show()
  expect([link.getAttribute("href"), link.getAttribute("aria-label"), link.getAttribute("aria-current")]).toEqual(["/pipeline/raven/sharing", "Share the book", null])
  expect(link.querySelector("[data-comment-count]")).toBeNull()
})

it("counts the comments waiting for the author, in the badge and in words", () => {
  const link = show({ waiting: 120 }, true)
  expect(link.querySelector("[data-comment-count]")?.textContent).toBe("99+")
  expect(link.getAttribute("aria-label")).toBe("Share the book. 120 comments waiting for you")
  expect(link.getAttribute("aria-current")).toBe("page")
})

it("says a share is on its way", () => {
  expect(show({ running: true }).getAttribute("aria-label")).toBe("Share the book. Sharing is in progress")
})
