// @vitest-environment jsdom
import { renderHook } from "@testing-library/react"
import { expect, it, vi } from "vitest"
import { usePageWords } from "./pageWords"

vi.mock("@lingui/react/macro", () => {
  const t = (strings: TemplateStringsArray, ...values: unknown[]) => strings.reduce((text, part, index) => text + part + (values[index] ?? ""), "")
  return { useLingui: () => ({ t }) }
})

it("names a spread by its two pages, and a page without an id by its number", () => {
  const words = renderHook(() => usePageWords()).result.current
  const spread = { pageId: "pg006007", pageNumber: 6 }
  expect([words.page(spread), words.pageInText(spread), words.size(spread)]).toEqual(["Pages 6–7", "pages 6–7", 2])
  const single = { pageId: "", pageNumber: 6 }
  expect([words.page(single), words.pageInText(single), words.size(single)]).toEqual(["Page 6", "page 6", 1])
})
