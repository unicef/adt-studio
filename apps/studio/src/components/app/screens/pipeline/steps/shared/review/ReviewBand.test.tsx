// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import type { ReactNode } from "react"
import { useState } from "react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import type { OutputStatus } from "@adt/types"

const calls = vi.hoisted(() => ({ run: vi.fn(), review: vi.fn(), status: vi.fn(), outputs: [] as unknown[], dirty: false, running: false }))
vi.mock("@lingui/react/macro", () => ({
  Trans: ({ children }: { children: ReactNode }) => <>{children}</>,
  useLingui: () => ({ i18n: { locale: "en" }, t: (strings: TemplateStringsArray, ...values: unknown[]) => strings.reduce((text, part, index) => text + part + (values[index] ?? ""), "") }),
}))
vi.mock("@/hooks/use-api-key", () => ({ useApiKey: () => ({ apiKey: "key" }) }))
vi.mock("@/hooks/use-book-run", () => ({ useBookRun: () => ({ isRunning: calls.running }) }))
vi.mock("@/hooks/use-outputs", () => ({ useOutputs: () => ({ data: { outputs: calls.outputs, missingStages: [] } }) }))
vi.mock("@/components/pipeline/components/floating-save", () => ({ useFloatingSaveDirtyEntries: () => (calls.dirty ? [{ id: "draft" }] : []) }))
vi.mock("@/components/pipeline/pipeline-i18n", () => ({ getStageLabelI18n: (value: string) => value }))
vi.mock("@/api/client", () => ({ api: { runStages: calls.run, reviewOutput: calls.review, getStagesStatus: calls.status } }))
const { ReviewBand } = await import("./ReviewBand")
const { useStageReview } = await import("./useStageReview")

const caption = (id: string, overrides: Partial<OutputStatus> = {}): OutputStatus => ({
  identity: { kind: "caption", id }, text: `text ${id}`, signature: `inputs-${id}`, contentHash: `content-${id}`, usable: true, current: false,
  protected: false, manual: false, excluded: false, missing: false, updateNeeded: true, warnings: [], pageIds: ["pg001"], sectionIds: [], ...overrides,
})
const edit = (id: string) => caption(id, { protected: true, manual: true, updateNeeded: false, warnings: [{ reason: "source-changed" }] })
const fresh = (id: string) => caption(id, { updateNeeded: false, current: true })

const copy = {
  count: (count: number) => `${count} descriptions`,
  updating: (count: number) => `Updating ${count}`,
  updated: (count: number) => `${count} updated`,
  kept: (count: number) => `${count} marked current`,
  editsKept: () => "Your edit was kept",
}
function Screen() {
  const review = useStageReview("book", "captions")
  const [only, setOnly] = useState(false)
  return (
    <>
      <ReviewBand review={review} copy={copy} only={only} onOnly={setOnly} />
      <output data-testid="writing">{[...review.marks.writing].join()}</output>
      <output data-testid="attention">{[...review.marks.attention].join()}</output>
    </>
  )
}
let client: QueryClient
const ui = () => <QueryClientProvider client={client}><Screen /></QueryClientProvider>
const button = (name: string) => screen.queryByRole("button", { name })
const text = (id: string) => screen.getByTestId(id).textContent

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  calls.run.mockResolvedValue({ id: "r1" })
  calls.status.mockResolvedValue({ id: "r1", status: "running" })
})
afterEach(() => {
  cleanup()
  client.clear()
  vi.resetAllMocks()
  Object.assign(calls, { outputs: [], dirty: false, running: false })
})

it("shows nothing when nothing needs attention, whatever another stage has", () => {
  calls.outputs = [fresh("a"), caption("t", { identity: { kind: "translation", id: "t", language: "fr" } })]
  const { container } = render(ui())
  expect(container.querySelector("[data-review-band]")).toBeNull()
})

it("updates only out-of-sync items, marks them while they are written, then says what was kept", async () => {
  calls.outputs = [caption("a"), caption("b"), edit("c")]
  const view = render(ui())
  expect(screen.getByText("3 descriptions")).toBeTruthy()
  expect(text("attention")).toBe("a,b,c")
  expect(button("Replace edits…")).toBeNull()
  fireEvent.click(button("Update all")!)
  await waitFor(() => expect(screen.getByText("Updating 2")).toBeTruthy())
  expect(text("writing")).toBe("a,b")
  expect(calls.run.mock.calls[0][2]).toMatchObject({ fromStage: "captions", toStage: "captions", outputScope: { selection: { identities: [{ id: "a" }, { id: "b" }] } } })
  expect(calls.run.mock.calls[0][2].outputScope.replace).toBeUndefined()
  // The run ends: two are fresh, the edit still waits.
  calls.outputs = [fresh("a"), fresh("b"), edit("c")]
  calls.status.mockResolvedValue({ id: "r1", status: "completed" })
  await client.invalidateQueries()
  view.rerender(ui())
  await waitFor(() => expect(screen.getByText(/2 updated/).textContent).toContain("Your edit was kept"))
  expect(button("Update all")).toBeNull()
  expect(button("Replace edits…")).toBeTruthy()
  expect(text("writing")).toBe("")
})

it("keeps accept the content without a run and says so", async () => {
  calls.outputs = [edit("a"), edit("b")]
  const view = render(ui())
  fireEvent.click(button("Keep all existing content")!)
  await waitFor(() => expect(calls.review).toHaveBeenCalledTimes(2))
  calls.outputs = [fresh("a"), fresh("b")]
  view.rerender(ui())
  await waitFor(() => expect(screen.getByText("2 marked current")).toBeTruthy())
  expect(calls.run).not.toHaveBeenCalled()
})

it("asks before replacing edits", async () => {
  calls.outputs = [edit("a")]
  render(ui())
  fireEvent.click(button("Replace edits…")!)
  expect(screen.getByText("text a")).toBeTruthy()
  expect(calls.run).not.toHaveBeenCalled()
  fireEvent.click(button("Regenerate and replace edits")!)
  await waitFor(() => expect(calls.run.mock.calls[0][2].outputScope.replace).toHaveLength(1))
})

it("claims nothing when the run failed", async () => {
  calls.outputs = [caption("a")]
  calls.run.mockRejectedValue(new Error("no key"))
  render(ui())
  fireEvent.click(button("Update all")!)
  await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("no key"))
  expect(screen.queryByText(/updated$/)).toBeNull()
  expect(screen.getByText("May need attention")).toBeTruthy()
})

it("waits for a draft or another run", () => {
  calls.outputs = [caption("a"), edit("b")]
  calls.dirty = true
  render(ui())
  expect((button("Update all") as HTMLButtonElement).disabled).toBe(true)
  expect((button("Keep all existing content") as HTMLButtonElement).disabled).toBe(true)
})
