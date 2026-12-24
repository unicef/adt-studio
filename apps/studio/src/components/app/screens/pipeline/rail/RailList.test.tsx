// @vitest-environment jsdom
import { StrictMode, type ReactNode } from "react"
import { cleanup, render } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { RailEntry } from "./railModel"

vi.mock("@lingui/react/macro", () => ({
  Trans: ({ children }: { children: ReactNode }) => <>{children}</>,
  useLingui: () => ({ t: (strings: TemplateStringsArray) => strings.join("") }),
}))

const { RailList } = await import("./RailList")
const entries = Array.from({ length: 30 }, (_, index) => ({ key: `pg${index + 1}`, kind: "page" })) as unknown as RailEntry[]

describe("RailList", () => {
  const scrolls: number[] = []
  beforeEach(() => {
    scrolls.length = 0
    globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(600)
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(600)
    vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(2600)
    Element.prototype.scrollTo = vi.fn((to: ScrollToOptions) => { scrolls.push(to.top ?? 0) }) as never
  })
  afterEach(() => { cleanup(); vi.restoreAllMocks() })

  it.each([["as built", ({ children }: { children: ReactNode }) => <>{children}</>], ["in development, where React mounts twice", StrictMode]])(
    "opens with the open page in view, %s",
    (_, Wrapper) => {
      render(
        <Wrapper>
          <RailList entries={entries} layout="rows" pitch={86} rowHeight={78} selectedKey="pg21" onSelect={vi.fn()} commitDelayMs={null} ariaLabel="Pages" renderItem={(entry) => <span>{entry.key}</span>} />
        </Wrapper>,
      )
      expect(scrolls.at(-1)).toBeGreaterThan(1000)
    },
  )
})
