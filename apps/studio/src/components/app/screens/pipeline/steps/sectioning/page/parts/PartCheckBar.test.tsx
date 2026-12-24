// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"

vi.mock("@lingui/react/macro", () => ({ useLingui: () => ({ t: (strings: TemplateStringsArray, ...values: unknown[]) => strings.reduce((text, part, index) => text + part + (values[index] ?? ""), "") }) }))
vi.mock("@lingui/core/macro", () => ({ plural: (count: number, forms: { one: string; other: string }) => (count === 1 ? forms.one : forms.other).replace("#", String(count)) }))
vi.mock("../partWords", () => ({ usePartWords: () => ({ pageInText: () => "page 12", undoRestores: "" }) }))
const { PartCheckBar } = await import("./PartCheckBar")
type Props = Parameters<typeof PartCheckBar>[0]
afterEach(cleanup)

const nav = { nextToCheck: { pageId: "pg012" }, goTo: vi.fn(), remaining: 1, scope: "all", failed: null } as unknown as Props["nav"]
const show = (edits: object) =>
  render(<PartCheckBar pageName="Page 3" short nav={nav} data={{ checked: false, openQuestions: 0, recent: null, saving: false, edits: { saving: false, structuralBusy: false, pendingOp: null, saveError: null, conflict: null, structuralFailure: null, drafts: null, ...edits } } as unknown as Props["data"]} />)

it("waits for the person while a conflict is open, without a way on", () => {
  show({ conflict: { resolve: () => {} }, saveError: "x" })
  expect(screen.getByText("Waiting for you")).toBeTruthy()
  expect(screen.getByText("Nothing is saved until you answer.")).toBeTruthy()
  expect(screen.queryByRole("button")).toBeNull()
})

it("stays as it was after a refused split: nothing waits", () => {
  show({ structuralFailure: { changed: true, loadLatest: () => {} }, saveError: "x" })
  expect(screen.getByText("Nothing to check here")).toBeTruthy()
  expect(screen.getByRole("button", { name: /page 12/ })).toBeTruthy()
})
