// @vitest-environment jsdom
import React from "react"
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
vi.mock("@lingui/react/macro", () => ({ Trans: ({ children }: { children: React.ReactNode }) => <>{children}</>, useLingui: () => ({ t: (s: TemplateStringsArray, ...v: unknown[]) => s.reduce((a, x, i) => a + x + (v[i] ?? ""), "") }) }))
vi.mock("@lingui/core/macro", () => ({ msg: (strings: TemplateStringsArray) => ({ id: strings[0] }) }))
vi.mock("@/components/pipeline/pipeline-i18n", () => ({ getStageLabelI18n: (slug: string) => slug }))
const calls = vi.hoisted(() => ({ status: vi.fn(), resume: vi.fn(), error: vi.fn() }))
vi.mock("@/api/client", () => ({ api: { getStepStatus: calls.status } }))
vi.mock("./use-book-run", () => ({ useBookRun: () => ({ resumePages: calls.resume }) }))
vi.mock("sonner", () => ({ toast: { error: calls.error } }))
import { useStoryboardPageRetry } from "./use-storyboard-page-retry"
let client: QueryClient
const page = (id: string, classification: string) => ({ pageId: id, pageNumber: Number(id.slice(1)), exists: true, classification, receipt: `receipt-${id}`, contentReceipt: `content-${id}`, sourceVersion: 1, renderingVersion: 2, treeVersion: 0, activityVersion: 0, sectionIds: [`${id}_sec001`] })
function Harness({ id = "p1", running = false, book = "book" }: { id?: string; running?: boolean; book?: string }) {
  const retry = useStoryboardPageRetry(book, id, running, true)
  return <><button disabled={retry.busy} onClick={() => void retry.retry()}>Retry page</button>{retry.notice}{retry.dialog}</>
}
function mount(id = "p1", running = false) {
  return render(<QueryClientProvider client={client}><Harness id={id} running={running} /></QueryClientProvider>)
}
beforeEach(() => {
  vi.resetAllMocks()
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  calls.status.mockResolvedValue({ storyboardProtection: { targetLayout: "reflowable", layoutSwitch: false, inputReceipt: "input", configurationReceipt: "config", pages: [page("p1", "manual"), page("p2", "unknown"), page("p3", "ai")], workCount: 1, workPageIds: ["p3"] } })
})
afterEach(() => { cleanup(); client.clear() })
it.each(["p1", "p2"])("SB-AC-3; SB-AC-4: retry %s uses only its default-off group and frozen consent", async id => {
  mount(id)
  fireEvent.click(screen.getByText("Retry page"))
  const dialog = await screen.findByRole("dialog")
  const choice = within(dialog).getByRole("checkbox") as HTMLInputElement
  expect(choice.checked).toBe(false)
  expect(calls.resume).not.toHaveBeenCalled()
  expect(within(dialog).getByText("No pages will be regenerated with these choices.")).toBeTruthy()
  fireEvent.click(choice)
  fireEvent.click(within(dialog).getByRole("button", { name: "Re-run" }))
  await waitFor(() => expect(calls.resume).toHaveBeenCalledWith([id], expect.objectContaining({ action: "stage", inputReceipt: "input", pages: [page(id, id === "p1" ? "manual" : "unknown")] })))
})
it("SB-AC-5: Cancel or unchecked confirmation leaves the saved protected retry untouched", async () => {
  mount(); fireEvent.click(screen.getByText("Retry page"))
  fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Cancel" }))
  expect(calls.resume).not.toHaveBeenCalled()
  await waitFor(() => expect((screen.getByText("Retry page") as HTMLButtonElement).disabled).toBe(false))
  fireEvent.click(screen.getByText("Retry page"))
  fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Re-run" }))
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
  expect(calls.resume).not.toHaveBeenCalled()
})
it("SB-AC-10.3: actual layout switch retains the full window and no replacement checkboxes", async () => {
  calls.status.mockResolvedValue({ storyboardProtection: { targetLayout: "fixed", layoutSwitch: true, inputReceipt: "input", configurationReceipt: "config", pages: [page("p1", "manual"), page("p2", "unknown")], workCount: 2 } })
  mount(); fireEvent.click(screen.getByText("Retry page"))
  const dialog = await screen.findByRole("dialog")
  expect(within(dialog).queryByRole("checkbox")).toBeNull()
  expect(within(dialog).getByText(/Switching layout rebuilds every page/)).toBeTruthy()
  fireEvent.click(within(dialog).getByRole("button", { name: "Re-run" }))
  await waitFor(() => expect(calls.resume).toHaveBeenCalledWith(["p1"], expect.objectContaining({ action: "layout-switch", pages: [page("p1", "manual"), page("p2", "unknown")] })))
})
it("SB-AC-5: changing page dismisses a retry receipt instead of authorizing the new page", async () => {
  const view = mount(); fireEvent.click(screen.getByText("Retry page")); await screen.findByRole("dialog")
  await act(async () => view.rerender(<QueryClientProvider client={client}><Harness id="p2" /></QueryClientProvider>))
  expect(screen.queryByRole("dialog")).toBeNull(); expect(calls.resume).not.toHaveBeenCalled()
})
it("SB-AC-5: same-run resume supplies no new consent; server retains the original admitted scope", async () => {
  mount("p1", true); fireEvent.click(screen.getByText("Retry page"))
  expect(calls.resume).toHaveBeenCalledExactlyOnceWith(["p1"])
  expect(screen.queryByRole("dialog")).toBeNull()
})
it("SB-AC-3: AI retry requires no replacement dialog", async () => {
  mount("p3"); fireEvent.click(screen.getByText("Retry page"))
  await waitFor(() => expect(calls.resume).toHaveBeenCalledExactlyOnceWith(["p3"], undefined))
  expect(screen.queryByRole("dialog")).toBeNull()
})

it("AC-17: AC-27g: current AI retry acknowledges zero generation work without replacement permission", async () => {
  calls.status.mockResolvedValue({ storyboardProtection: { targetLayout: "reflowable", layoutSwitch: false, inputReceipt: "input", configurationReceipt: "config", pages: [page("p3", "ai")], workCount: 0, workPageIds: [] } })
  mount("p3"); fireEvent.click(screen.getByText("Retry page"))
  await waitFor(() => expect(calls.resume).toHaveBeenCalledExactlyOnceWith(["p3"], undefined))
  expect(calls.error).not.toHaveBeenCalled()
  expect(screen.queryByRole("dialog")).toBeNull()
})

it("SB-AC-5: a protected retry missing Sectioning uses existing recovery guidance without offering invalid consent", async () => {
  calls.status.mockResolvedValue({ storyboardProtection: { targetLayout: "reflowable", layoutSwitch: false, inputReceipt: "input", configurationReceipt: "config", pages: [{ ...page("p1", "manual"), sourceVersion: 0 }], workCount: 0 } })
  mount(); fireEvent.click(screen.getByText("Retry page"))
  await waitFor(() => expect(calls.error).toHaveBeenCalledWith("This page has no Sectioning source. Run Sectioning first, then retry the page. Its saved Storyboard stays unchanged."))
  expect(calls.resume).not.toHaveBeenCalled(); expect(screen.queryByRole("dialog")).toBeNull()
})

it("SB-AC-5: protection read immediately disables Retry and duplicate clicks share no extra admission", async () => {
  let release!: (value: unknown) => void
  const held = new Promise(resolve => { release = resolve })
  const snapshot = { storyboardProtection: { targetLayout: "reflowable", layoutSwitch: false, inputReceipt: "input", configurationReceipt: "config", pages: [page("p1", "manual")], workCount: 0, workPageIds: [] } }
  calls.status.mockImplementation((_book, _signal, protection) => protection ? held : Promise.resolve(snapshot))
  mount(); const button = screen.getByText("Retry page") as HTMLButtonElement
  fireEvent.click(button)
  expect(button.disabled).toBe(true)
  fireEvent.click(button)
  expect(calls.status.mock.calls.filter(call => call[2] === true)).toHaveLength(1)
  expect(calls.resume).not.toHaveBeenCalled()
  await act(async () => release(snapshot))
  await screen.findByRole("dialog")
  expect(button.disabled).toBe(true)
})
it.each(["page", "book", "running"])("SB-AC-5: %s ABA during a delayed protection read cannot reopen the old retry dialog", async dimension => {
  let release!: (value: unknown) => void
  const held = new Promise(resolve => { release = resolve })
  const snapshot = { storyboardProtection: { targetLayout: "reflowable", layoutSwitch: false, inputReceipt: "input", configurationReceipt: "config", pages: [page("p1", "manual")], workCount: 0, workPageIds: [] } }
  calls.status.mockImplementation((_book, _signal, protection) => protection ? held : Promise.resolve(snapshot))
  const view = mount(); fireEvent.click(screen.getByText("Retry page"))
  view.rerender(<QueryClientProvider client={client}><Harness id={dimension === "page" ? "p2" : "p1"} book={dimension === "book" ? "other" : "book"} running={dimension === "running"} /></QueryClientProvider>)
  view.rerender(<QueryClientProvider client={client}><Harness id="p1" /></QueryClientProvider>)
  await act(async () => release(snapshot))
  expect(screen.queryByRole("dialog")).toBeNull(); expect(calls.resume).not.toHaveBeenCalled()
  expect((screen.getByText("Retry page") as HTMLButtonElement).disabled).toBe(false)
})

it("SB-AC-10.3: missing source on an AI page under a layout switch gives recovery instead of doomed consent", async () => {
  calls.status.mockResolvedValue({ storyboardProtection: { targetLayout: "reflowable", layoutSwitch: true, inputReceipt: "input", configurationReceipt: "config", pages: [{ ...page("p1", "ai"), sourceVersion: 0 }], workCount: 1 } })
  mount(); fireEvent.click(screen.getByText("Retry page"))
  await waitFor(() => expect(calls.error).toHaveBeenCalledWith("Sectioning source is missing for pages 1. Run Sectioning first, then re-run Storyboard. Saved Storyboard stays unchanged."))
  expect(calls.resume).not.toHaveBeenCalled(); expect(screen.queryByRole("dialog")).toBeNull()
})
it("retry does not mount an incidental status query or show a polling loading notice", async () => {
  calls.status.mockImplementation(() => new Promise(() => {}))
  mount()
  await act(async () => { await Promise.resolve() })
  expect(calls.status).not.toHaveBeenCalled()
  let complete!: (value: object) => void
  const polled = client.fetchQuery({ queryKey: ["books", "book", "step-status"], queryFn: () => new Promise<object>(resolve => { complete = resolve }) })
  await waitFor(() => expect(client.isFetching({ queryKey: ["books", "book", "step-status"] })).toBe(1))
  expect(screen.queryByText("Loading saved content…")).toBeNull()
  expect(calls.status).not.toHaveBeenCalled()
  await act(async () => { complete({}); await polled })
})

it("SB-AC-10.2; SB-AC-10.3: a sibling missing reflowable source refuses whole-window retry consent", async () => {
  calls.status.mockResolvedValue({ storyboardProtection: { targetLayout: "reflowable", layoutSwitch: true, inputReceipt: "input", configurationReceipt: "config", pages: [page("p1", "ai"), { ...page("p2", "ai"), sourceVersion: 0 }], workCount: 2 } })
  mount(); fireEvent.click(screen.getByText("Retry page"))
  await waitFor(() => expect(calls.error).toHaveBeenCalledWith("Sectioning source is missing for pages 2. Run Sectioning first, then re-run Storyboard. Saved Storyboard stays unchanged."))
  expect(calls.resume).not.toHaveBeenCalled(); expect(screen.queryByRole("dialog")).toBeNull()
})

it("SB-AC-10.3: fixed-target retry may confirm the full window when a sibling lacks semantic Sectioning", async () => {
  const pages = [page("p1", "ai"), { ...page("p2", "ai"), sourceVersion: 0 }]
  calls.status.mockResolvedValue({ storyboardProtection: { targetLayout: "fixed", layoutSwitch: true, inputReceipt: "input", configurationReceipt: "config", pages, workCount: 2 } })
  mount(); fireEvent.click(screen.getByText("Retry page"))
  fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Re-run" }))
  await waitFor(() => expect(calls.resume).toHaveBeenCalledWith(["p1"], expect.objectContaining({ action: "layout-switch", pages })))
  expect(calls.error).not.toHaveBeenCalled()
})
