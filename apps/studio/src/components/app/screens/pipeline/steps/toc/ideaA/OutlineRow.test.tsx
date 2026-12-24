// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import type { ReactNode } from "react"
import { afterEach, beforeAll, expect, it, vi } from "vitest"

vi.mock("@lingui/react/macro", () => ({
  Trans: ({ children }: { children: ReactNode }) => <>{children}</>,
  useLingui: () => ({ t: (strings: TemplateStringsArray, ...values: unknown[]) => strings.reduce((text, part, index) => text + part + (values[index] ?? ""), "") }),
}))
vi.mock("@/components/app/screens/pipeline/shared/showNearest", () => ({ showNearest: () => {} }))
const { OutlineRow } = await import("./OutlineRow")
beforeAll(() => {
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver
  Element.prototype.scrollIntoView ??= () => {}
})
afterEach(cleanup)

const places = [
  { value: "pg012_sec001", name: "Start", detail: "Section 1" },
  { value: "pg012_sec002", name: "Exercises", detail: "Section 2" },
]
function show(more: Partial<Parameters<typeof OutlineRow>[0]> = {}) {
  const on = vi.fn()
  render(
    <OutlineRow
      entry={{ id: "e1", title: "Chapter 1", level: 1, sectionId: "pg012_sec001", href: "a.html", chapterId: "c1" }}
      page={12} pagesFailed={false} selected locked={false} save={undefined} focus={null}
      onSelect={on} onTitle={on} onShift={on} onRemove={on} onAddBelow={on} onChangePage={on} onStep={on} onRetry={on}
      places={places} onPlace={on} {...more}
    />,
  )
}

it("lets the entry open at another section of its page", () => {
  const onPlace = vi.fn()
  show({ onPlace })
  fireEvent.click(screen.getByRole("button", { name: /^Where on the page Chapter 1 opens/ }))
  fireEvent.click(screen.getByText("Exercises"))
  expect(onPlace).toHaveBeenCalledWith("pg012_sec002")
})

it("shows no choice on a page with one section", () => {
  show({ places: places.slice(0, 1) })
  expect(screen.queryByRole("button", { name: /^Where on the page/ })).toBeNull()
})
