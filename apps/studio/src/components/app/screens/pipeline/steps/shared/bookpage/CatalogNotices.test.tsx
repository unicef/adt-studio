// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react"
import type { ReactNode } from "react"
import { afterEach, expect, it, vi } from "vitest"

const state = vi.hoisted(() => ({ data: undefined as unknown }))
vi.mock("@lingui/core/macro", () => ({ msg: (strings: TemplateStringsArray) => ({ id: strings.join("") }), plural: (count: number, forms: { one: string; other: string }) => (count === 1 ? forms.one : forms.other).replace("#", String(count)) }))
vi.mock("@lingui/react/macro", () => ({
  Trans: ({ children }: { children: ReactNode }) => <>{children}</>,
  useLingui: () => ({ i18n: { locale: "en", _: (m: { id: string }) => m.id }, t: (strings: TemplateStringsArray, ...values: unknown[]) => strings.reduce((text, part, index) => text + part + (values[index] ?? ""), "") }),
}))
vi.mock("@/hooks/use-outputs", () => ({ useOutputs: () => ({ data: state.data }) }))
vi.mock("@/hooks/use-pages", () => ({ usePages: () => ({ data: [{ pageId: "pg002", pageNumber: 2, sections: [] }, { pageId: "pg003", pageNumber: 3, sections: [] }] }) }))
const { CatalogNotices } = await import("./CatalogNotices")
afterEach(cleanup)

const output = (kind: string, id: string) => ({ identity: { kind, id }, excluded: false })

it("says nothing while the book's texts are sound", () => {
  state.data = { outputs: [output("caption", "a")] }
  const { container } = render(<CatalogNotices label="book" stage="captions" />)
  expect(container.innerHTML).toBe("")
})

it("names the pages whose sections are left out, each once", () => {
  state.data = { outputs: [], ownershipWarnings: [{ pageId: "pg002" }, { pageId: "pg002" }, { pageId: "pg003" }] }
  render(<CatalogNotices label="book" stage="captions" />)
  expect(screen.getByText(/Some rendered sections on Pages 2, 3 have no verified section owner/)).toBeTruthy()
})

it("shows a repeated ID only on the step whose text it is", () => {
  state.data = { outputs: [output("caption", "pic")], conflicts: [{ id: "pic", pageIds: ["pg002", "pg003"] }, { id: "other", pageIds: ["pg002"] }] }
  render(<CatalogNotices label="book" stage="captions" />)
  expect(screen.getByText("Duplicate source ID: pic")).toBeTruthy()
  expect(screen.getByText(/Pages 2, 3$/)).toBeTruthy()
  expect(screen.queryByText(/other/)).toBeNull()
})
