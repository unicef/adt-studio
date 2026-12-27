// @vitest-environment jsdom
import React from "react"
import { afterEach, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { StoryboardProtectionSnapshot as SnapshotSchema, type StoryboardPageProtection, type StoryboardProtectionSnapshot } from "@adt/types"
vi.mock("@lingui/react/macro", () => ({ Trans: ({ children }: { children: React.ReactNode }) => <>{children}</>, useLingui: () => ({ t: (s: TemplateStringsArray, ...v: unknown[]) => s.reduce((a, x, i) => a + x + (v[i] ?? ""), ""), i18n: { _: (d: { id: string }) => d.id } }) }))
vi.mock("@lingui/core/macro", () => ({ msg: (s: TemplateStringsArray) => ({ id: s.join("") }) }))
vi.mock("@lingui/core", () => ({ i18n: { _: (d: { id: string }) => d.id } }))
vi.mock("@tanstack/react-router", () => ({ Link: ({ children }: { children: React.ReactNode }) => <span>{children}</span> }))
vi.mock("@/hooks/use-book-run", () => ({ useBookRun: () => ({ isCancelling: false, cancelRun() {} }) }))
vi.mock("@/hooks/use-downstream-with-output", () => ({ useDownstreamWithOutput: () => [] }))
vi.mock("@/components/parts/PartialMergeNotice", () => ({ PartialMergeNotice: () => null }))
vi.mock("@/components/wizard/core/previews/PreviewShell", () => ({ PreviewShell: () => null }))
vi.mock("../pipeline-i18n", () => ({ getStageLabelI18n: (slug: string) => slug }))
import { api } from "@/api/client"
import { LandingPageShell } from "./LandingPageShell"
import { useStageRunConfirmation } from "./use-stage-run-confirmation"
const page = (id: number, classification: StoryboardPageProtection["classification"], exists = true): StoryboardPageProtection => ({ pageId: `p${id}`, pageNumber: id, exists, classification, sourceVersion: 2, renderingVersion: exists ? 3 : 0, treeVersion: 0, activityVersion: 0, sectionIds: [`s${id}`], receipt: "a".repeat(64), contentReceipt: "b".repeat(64) })
const snapshot = (workCount = 0): StoryboardProtectionSnapshot => ({ targetLayout: "reflowable", layoutSwitch: false, inputReceipt: "c".repeat(64), configurationReceipt: "d".repeat(64), pages: [page(3, "manual"), page(7, "unknown"), page(9, "ai", false)], workCount })
const clients: QueryClient[] = []
afterEach(() => { cleanup(); clients.splice(0).forEach(c => c.clear()); vi.unstubAllGlobals(); window.localStorage.clear() })
function setup(initial = snapshot(), pendingPrepare?: Promise<Response>) {
  const calls: { path: string; body?: Record<string, unknown> }[] = []
  const fetch = vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
    const path = String(url); calls.push({ path, body: options?.body ? JSON.parse(options.body as string) : undefined })
    const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } })
    if (path.endsWith("/providers")) return json({ providers: [] })
    if (path.endsWith("/storyboard-protection")) return pendingPrepare ?? json({ ...initial, inputReceipt: "e".repeat(64), pages: [], contextClosures: [{ definition: "storyboard-context-closure-v1", pageId: "p7", requestDigest: "f".repeat(64), closureDigest: "0".repeat(64) }] })
    if (path.includes("/step-status")) return json(path.includes("storyboardProtection=true") ? { storyboardProtection: initial } : { protectedWork: [] })
    if (path.endsWith("/stages/run")) return json({ id: "accepted" })
    throw new Error(`Unexpected fixture request ${path}`)
  })
  vi.stubGlobal("fetch", fetch)
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } }); clients.push(client)
  const run = vi.fn((options: Record<string, unknown>) => api.runStages("book", "", { fromStage: "storyboard", toStage: "storyboard", ...options }))
  const tree = (bookLabel = "book", retry = false, available = true, confirmationStageSlug = "storyboard") => <QueryClientProvider client={client}><LandingPageShell bookLabel={bookLabel} stageSlug="storyboard" confirmationStageSlug={confirmationStageSlug} colorClass="bg-violet-600" isRunning={false} isCompleted hasError={retry} canRun={available} runLabel="Run" rerunLabel={retry ? "Retry" : "Re-run"} previewLabel="Preview" onRun={run} preview={null}>{null}</LandingPageShell></QueryClientProvider>
  const mounted = render(tree())
  return { calls, client, run, mounted, tree }
}
async function open(label = "Re-run") {
  await waitFor(() => expect((screen.getByRole("button", { name: label }) as HTMLButtonElement).disabled).toBe(false))
  fireEvent.click(screen.getByRole("button", { name: label }))
  return screen.findByRole("dialog")
}
const prepareCalls = (calls: { path: string; body?: Record<string, unknown> }[]) => calls.filter(c => c.path.endsWith("/storyboard-protection"))
const runCalls = (calls: { path: string; body?: Record<string, unknown> }[]) => calls.filter(c => c.path.endsWith("/stages/run"))
it("keeps legacy unknown unchecked/no-work disabled, then sends exact selected original authority through preparation and Run HTTP", async () => {
  const initial = snapshot(), { calls } = setup(initial)
  const dialog = await open()
  expect((within(dialog).getByLabelText("Also regenerate pages made before edits were tracked") as HTMLInputElement).checked).toBe(false)
  expect((within(dialog).getByRole("button", { name: "Re-run" }) as HTMLButtonElement).disabled).toBe(true)
  expect(runCalls(calls)).toEqual([]); expect(prepareCalls(calls)).toEqual([])
  fireEvent.click(within(dialog).getByLabelText("Also regenerate pages made before edits were tracked"))
  fireEvent.click(within(dialog).getByRole("button", { name: "Re-run" }))
  await waitFor(() => expect(runCalls(calls)).toHaveLength(1))
  const original = { action: "stage", inputReceipt: initial.inputReceipt, configurationReceipt: initial.configurationReceipt, pages: [initial.pages[1]], sectionIds: [] }
  expect(prepareCalls(calls)[0].body).toEqual({ intent: { kind: "stage", priorConsent: original } })
  expect(runCalls(calls)[0].body).toEqual({ fromStage: "storyboard", toStage: "storyboard", storyboardConsent: { ...original, contextClosures: [{ definition: "storyboard-context-closure-v1", pageId: "p7", requestDigest: "f".repeat(64), closureDigest: "0".repeat(64) }] } })
})
it("allows missing ordinary work with both protected groups unchecked and never mints empty replacement consent", async () => {
  const { calls } = setup(snapshot(1)), dialog = await open()
  expect(within(dialog).queryByText("No pages will be regenerated with these choices.")).toBeNull()
  fireEvent.click(within(dialog).getByRole("button", { name: "Re-run" }))
  await waitFor(() => expect(runCalls(calls)).toHaveLength(1))
  expect(prepareCalls(calls)).toEqual([])
  expect(runCalls(calls)[0].body).toEqual({ fromStage: "storyboard", toStage: "storyboard" })
})
it("keeps full original page-window authority for a layout switch without replacement checkboxes", async () => {
  const initial = { ...snapshot(4), pages: [...snapshot().pages, { ...page(170, "unknown"), legacyBlank: "no-content" as const }], targetLayout: "fixed" as const, layoutSwitch: true }, { calls } = setup(initial)
  const dialog = await open()
  expect(within(dialog).queryByRole("checkbox")).toBeNull()
  expect(within(dialog).getByText(/Switching layout rebuilds every page/)).toBeTruthy()
  fireEvent.click(within(dialog).getByRole("button", { name: "Re-run" }))
  await waitFor(() => expect(runCalls(calls)).toHaveLength(1))
  expect(prepareCalls(calls)[0].body).toEqual({ intent: { kind: "stage", priorConsent: { action: "layout-switch", inputReceipt: initial.inputReceipt, configurationReceipt: initial.configurationReceipt, pages: initial.pages, sectionIds: [] } } })
  expect(runCalls(calls)[0].body?.storyboardConsent).toMatchObject({ action: "layout-switch", pages: initial.pages, inputReceipt: initial.inputReceipt })
})
it("resets both controlled choices after Cancel and Retry uses the same original snapshot confirmation", async () => {
  const { calls, mounted, tree } = setup(snapshot(1))
  const first = await open()
  fireEvent.click(within(first).getByLabelText("Also regenerate pages edited manually"))
  fireEvent.click(within(first).getByLabelText("Also regenerate pages made before edits were tracked"))
  fireEvent.click(within(first).getByRole("button", { name: "Cancel" }))
  mounted.rerender(tree("book", true))
  const second = await open("Retry")
  expect((within(second).getByLabelText("Also regenerate pages edited manually") as HTMLInputElement).checked).toBe(false)
  expect((within(second).getByLabelText("Also regenerate pages made before edits were tracked") as HTMLInputElement).checked).toBe(false)
  fireEvent.click(within(second).getByLabelText("Also regenerate pages edited manually"))
  fireEvent.click(within(second).getByRole("button", { name: "Retry" }))
  await waitFor(() => expect(runCalls(calls)).toHaveLength(1))
  expect((runCalls(calls)[0].body?.storyboardConsent as { pages: StoryboardPageProtection[] }).pages.map(p => p.pageId)).toEqual(["p3"])
})
it("does not enqueue after a final stale-input refusal or silently refresh the original choice", async () => {
  const response = Promise.resolve(new Response(JSON.stringify({ error: "STORYBOARD_INPUT_CHANGED: stale" }), { status: 409, headers: { "Content-Type": "application/json" } }))
  const { calls } = setup(snapshot(), response), dialog = await open()
  fireEvent.click(within(dialog).getByLabelText("Also regenerate pages made before edits were tracked"))
  fireEvent.click(within(dialog).getByRole("button", { name: "Re-run" }))
  await screen.findByRole("alert")
  expect(prepareCalls(calls)).toHaveLength(1); expect(runCalls(calls)).toEqual([])
})
it("does not enqueue a late prepared choice across book A-B-A scopes even when transport ignores abort", async () => {
  let resolve!: (value: Response) => void
  const pending = new Promise<Response>(r => { resolve = r })
  const { calls, mounted, tree } = setup(snapshot(), pending), dialog = await open()
  fireEvent.click(within(dialog).getByLabelText("Also regenerate pages edited manually"))
  fireEvent.click(within(dialog).getByRole("button", { name: "Re-run" }))
  await waitFor(() => expect(prepareCalls(calls)).toHaveLength(1))
  mounted.rerender(tree("other")); mounted.rerender(tree("book"))
  await act(async () => resolve(new Response(JSON.stringify(snapshot()), { headers: { "Content-Type": "application/json" } })))
  expect(runCalls(calls)).toEqual([])
})
it("excludes intentional no-content legacy pages and does not invent a replacement checkbox", async () => {
  const empty = { ...page(7, "unknown"), legacyBlank: "no-content" as const }
  const { calls } = setup({ ...snapshot(1), pages: [empty, page(9, "ai", false)] })
  // With no protected group or downstream reset there is no extra dialog.
  await waitFor(() => expect((screen.getByRole("button", { name: "Re-run" }) as HTMLButtonElement).disabled).toBe(false))
  fireEvent.click(screen.getByRole("button", { name: "Re-run" }))
  await waitFor(() => expect(runCalls(calls)).toHaveLength(1))
  expect(screen.queryByRole("dialog")).toBeNull(); expect(prepareCalls(calls)).toEqual([])
})
it("keeps Settings/default beforeRun outside current-input preparation and grants no Storyboard authority", async () => {
  const save = vi.fn().mockResolvedValue(undefined), run = vi.fn()
  const fetch = vi.fn(); vi.stubGlobal("fetch", fetch)
  function SettingsDefault() {
    const confirmation = useStageRunConfirmation({ bookLabel: "book", stage: "storyboard", available: true, colorClass: "bg-violet-600" })
    return <><button onClick={() => { void confirmation.requestRun(run, save) }}>Save then run</button>{confirmation.dialog}</>
  }
  const client = new QueryClient(); clients.push(client)
  render(<QueryClientProvider client={client}><SettingsDefault /></QueryClientProvider>)
  fireEvent.click(screen.getByRole("button", { name: "Save then run" }))
  await waitFor(() => expect(run).toHaveBeenCalled())
  expect(save).toHaveBeenCalledTimes(1); expect(fetch).not.toHaveBeenCalled()
  expect(run.mock.calls[0][0]).toEqual({})
})
it("uses the server work projection for visible groups and actual replacement eligibility", async () => {
  const initial = snapshot(1)
  initial.workProjection = { work: [{ pageId: "p9" }], manual: [], unknown: [initial.pages[1]], workCount: 1, replacementWork: { manual: [], unknown: [{ pageId: "p7" }] } }
  const { calls } = setup(initial), dialog = await open()
  expect(within(dialog).queryByLabelText("Also regenerate pages edited manually")).toBeNull()
  fireEvent.click(within(dialog).getByLabelText("Also regenerate pages made before edits were tracked"))
  fireEvent.click(within(dialog).getByRole("button", { name: "Re-run" }))
  await waitFor(() => expect(runCalls(calls)).toHaveLength(1))
  expect((runCalls(calls)[0].body?.storyboardConsent as { pages: StoryboardPageProtection[] }).pages).toEqual([initial.pages[1]])
})
it("handles 169 unknown pages and three proved no-content blanks with exact off-by-default selection", async () => {
  const unknown = Array.from({ length: 169 }, (_, index) => page(index + 1, "unknown"))
  const blanks = [170, 171, 172].map(id => ({ ...page(id, "unknown"), legacyBlank: "no-content" as const }))
  const initial = { ...snapshot(), pages: [...unknown, ...blanks], workProjection: { work: [], manual: [], unknown, workCount: 0, replacementWork: { manual: [], unknown: unknown.map(p => ({ pageId: p.pageId })) } } }
  const { calls } = setup(initial), dialog = await open()
  expect(within(dialog).getByText("1–169")).toBeTruthy()
  expect(within(dialog).queryByText("170–172")).toBeNull()
  expect(within(dialog).getByText("No pages will be regenerated with these choices.")).toBeTruthy()
  expect(within(dialog).getByText("Tick a box above to regenerate those pages.")).toBeTruthy()
  expect((within(dialog).getByRole("button", { name: "Re-run" }) as HTMLButtonElement).disabled).toBe(true)
  expect((within(dialog).getByRole("checkbox") as HTMLInputElement).checked).toBe(false)
  fireEvent.click(within(dialog).getByRole("checkbox"))
  fireEvent.click(within(dialog).getByRole("button", { name: "Re-run" }))
  await waitFor(() => expect(runCalls(calls)).toHaveLength(1))
  const chosen = (prepareCalls(calls)[0].body?.intent as { priorConsent: { pages: StoryboardPageProtection[] } }).priorConsent.pages
  expect(chosen.map(p => p.pageId)).toEqual(unknown.map(p => p.pageId))
  expect(chosen).toHaveLength(169)
})
it("does not queue prepared consent if the current action becomes unavailable during preparation", async () => {
  let resolve!: (response: Response) => void
  const { calls, mounted, tree } = setup(snapshot(), new Promise<Response>(r => { resolve = r })), dialog = await open()
  fireEvent.click(within(dialog).getByRole("checkbox", { name: "Also regenerate pages edited manually" }))
  fireEvent.click(within(dialog).getByRole("button", { name: "Re-run" }))
  await waitFor(() => expect(prepareCalls(calls)).toHaveLength(1))
  mounted.rerender(tree("book", false, false))
  await act(async () => resolve(new Response(JSON.stringify(snapshot()), { headers: { "Content-Type": "application/json" } })))
  expect(runCalls(calls)).toEqual([])
})
it("does not borrow current Storyboard authority for a landing run that starts at Sectioning", async () => {
  const { calls, mounted, tree } = setup(snapshot())
  mounted.rerender(tree("book", false, true, "sectioning"))
  await waitFor(() => expect((screen.getByRole("button", { name: "Re-run" }) as HTMLButtonElement).disabled).toBe(false))
  const start = calls.length
  fireEvent.click(screen.getByRole("button", { name: "Re-run" }))
  await waitFor(() => expect(runCalls(calls)).toHaveLength(1))
  expect(calls.slice(start).some(call => call.path.includes("storyboardProtection=true"))).toBe(false)
  expect(prepareCalls(calls)).toEqual([])
  expect(runCalls(calls)[0].body?.storyboardConsent).toBeUndefined()
})

it("opens and submits full-window layout-switch consent for an all-AI book without protected groups", async () => {
  const pages = [3, 7, 9].map(id => page(id, "ai"))
  const initial: StoryboardProtectionSnapshot = { ...snapshot(3), pages, targetLayout: "fixed", layoutSwitch: true,
    workProjection: { work: pages.map(page => ({ pageId: page.pageId })), manual: [], unknown: [], workCount: 3, replacementWork: { manual: [], unknown: [] } } }
  expect(SnapshotSchema.parse(initial)).toEqual(initial)
  expect(initial.pages.every(page => page.classification === "ai" && page.exists)).toBe(true)
  const { calls } = setup(initial)
  const dialog = await open()
  expect(within(dialog).queryByRole("checkbox")).toBeNull()
  expect(within(dialog).getByText(/Switching layout rebuilds every page/)).toBeTruthy()
  expect(prepareCalls(calls)).toEqual([]); expect(runCalls(calls)).toEqual([])
  fireEvent.click(within(dialog).getByRole("button", { name: "Re-run" }))
  await waitFor(() => expect(runCalls(calls)).toHaveLength(1))
  const original = { action: "layout-switch", inputReceipt: initial.inputReceipt, configurationReceipt: initial.configurationReceipt, pages, sectionIds: [] }
  expect(prepareCalls(calls)).toHaveLength(1)
  expect(prepareCalls(calls)[0].body).toEqual({ intent: { kind: "stage", priorConsent: original } })
  expect(runCalls(calls)[0].body).toEqual({ fromStage: "storyboard", toStage: "storyboard", storyboardConsent: { ...original, contextClosures: [{ definition: "storyboard-context-closure-v1", pageId: "p7", requestDigest: "f".repeat(64), closureDigest: "0".repeat(64) }] } })
})
