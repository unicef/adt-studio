// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react"
import type { ReactNode } from "react"
import { afterEach, expect, it, vi } from "vitest"

vi.mock("@/components/a11y/LiveRegionAnnouncer", () => ({ useAnnouncer: () => ({ announce: () => {} }) }))
const { usePageTitle } = await import("./use-page-title")

function Screen({ title, children }: { title: string | null; children?: ReactNode }) {
  usePageTitle(title)
  return <>{children}</>
}

afterEach(cleanup)

it("leaves the title to the screen inside when the layout gives none", () => {
  render(
    <Screen title={null}>
      <Screen title="Extract · Raven" />
    </Screen>,
  )
  expect(document.title).toMatch(/^Extract · Raven · ADT Studio/)
})
