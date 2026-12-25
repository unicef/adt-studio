// @vitest-environment jsdom
import React, { type ReactNode } from "react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import type { ExtractRerunDiscards, ExtractRerunStatus } from "@adt/types"

const state = vi.hoisted(() => ({
  config: { data: { config: {} } }, active: { data: { merged: {} } },
  save: vi.fn(), queue: vi.fn(), refresh: vi.fn(), toastError: vi.fn(), navigate: vi.fn(), proceed: vi.fn(), reset: vi.fn(), blocked: false, provider: true,
  pages: [] as Array<{ pageId: string }>, rerun: undefined as ExtractRerunStatus | undefined, discards: null as ExtractRerunDiscards | null,
}))
const interpolate = (strings: TemplateStringsArray, ...values: unknown[]) => strings.reduce((text, part, index) => text + part + (values[index] ?? ""), "")
vi.mock("@lingui/react/macro", () => ({ Trans: ({ children }: { children: ReactNode }) => <>{children}</>, useLingui: () => ({ t: interpolate, i18n: { _: (d: { id?: string }) => d.id ?? "" } }) }))
vi.mock("@lingui/core/macro", () => ({ msg: (strings: TemplateStringsArray, ...values: unknown[]) => ({ id: interpolate(strings, ...values) }) }))
vi.mock("@tanstack/react-router", () => ({ useNavigate: () => state.navigate, useBlocker: () => ({ status: state.blocked ? "blocked" : "idle", proceed: state.proceed, reset: state.reset }) }))
vi.mock("@/components/close-guard/CloseGuard", () => ({ useCloseIntent: () => {} }))
vi.mock("@/hooks/use-book-config", () => ({ useBookConfig: () => state.config, useUpdateBookConfig: () => ({ mutateAsync: state.save, isPending: false }) }))
vi.mock("@/hooks/use-debug", () => ({ useActiveConfig: () => state.active }))
vi.mock("@/hooks/use-book-run", () => ({ useBookRun: () => ({ queueRun: state.queue, isRunning: false, stageState: () => "done", extractRerun: state.rerun, extractRerunDiscards: state.discards, refreshExtractRerun: state.refresh }) }))
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { error: state.toastError, success: vi.fn(), info: vi.fn(), dismiss: vi.fn() }) }))
vi.mock("@/hooks/use-api-key", () => ({ useApiKey: () => ({ apiKey: "test-only" }), useBookStructuredTextAvailability: () => state.provider }))
vi.mock("@/hooks/use-pages", () => ({ usePages: () => ({ data: state.pages }) }))
vi.mock("@/components/pipeline/pipeline-i18n", () => ({ getStageLabelI18n: (slug: string) => slug }))
vi.mock("@/components/pipeline/settings-tabs", () => ({ getSettingsTabLabel: (_stage: string, tab: string) => tab }))
vi.mock("@/components/pipeline/components/PromptViewer", () => ({ PromptViewer: () => null, savePromptDraft: vi.fn(), toPromptDraft: vi.fn() }))
vi.mock("@/components/LanguagePicker", () => ({ LanguagePicker: () => null }))
vi.mock("@/api/client", () => ({ api: { getStepStatus: vi.fn() } }))
const { i18n } = await import("@lingui/core")
i18n.load("en", {})
i18n.activate("en")
const { ExtractSettings } = await import("./ExtractSettings")
const { FloatingSaveProvider } = await import("@/components/pipeline/components/floating-save")
const { UnsavedChangesGuard } = await import("@/components/pipeline/components/UnsavedChangesGuard")
const { SettingsDirtyTabsProvider } = await import("@/hooks/use-settings-dirty-tabs")
const { TooltipProvider } = await import("@/components/ui/tooltip")

const attemptId = "7b0e9d4c-52a1-4a43-9c0e-2f6f3f1f8a11"
const contentToken = "c".repeat(64)
/** As step-status reports it: the token comes with an action that discards content. */
const offers = (...actions: ExtractRerunStatus["actions"]): ExtractRerunStatus => ({
  actions, attemptId, blockedReason: null, contentToken: actions.some((action) => action !== "resume") ? contentToken : null,
})
const requestFor = (action: ExtractRerunStatus["actions"][number]) => action === "resume" ? { action, attemptId } : { action, attemptId, contentToken }
const twoPages = [{ pageId: "pg001" }, { pageId: "pg002" }]
/** The bar's save-and-run button is named after the action it starts (RAC-24). */
const SAVE_AND = { resume: "Save & finish Extract", retry: "Save & retry Extract", replace: "Save & extract again" } as const
const rerunName = () => {
  // After a settings change the bar runs the action that applies every setting.
  const action = (["replace", "retry", "resume"] as const).find(offered => state.rerun?.actions.includes(offered))
  return action ? SAVE_AND[action] : "Save & Re-run"
}
let client: QueryClient
beforeEach(() => {
  vi.clearAllMocks()
  Object.assign(state, { blocked: false, provider: true, pages: twoPages, rerun: offers("replace"), discards: { pages: 2, extractedImages: 7, addedImages: 1 } })
  state.save.mockResolvedValue({})
  // The server still describes the book as this screen shows it.
  state.refresh.mockImplementation(async () => state.rerun)
  client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} })
})
afterEach(() => { cleanup(); client.clear(); vi.unstubAllGlobals() })

const tree = () => <QueryClientProvider client={client}><TooltipProvider><SettingsDirtyTabsProvider><FloatingSaveProvider>
  <ExtractSettings bookLabel="book" tab="general" />
  <UnsavedChangesGuard />
</FloatingSaveProvider></SettingsDirtyTabsProvider></TooltipProvider></QueryClientProvider>
/** Mount the General tab and change an image filter, which makes the bar appear. */
async function editGeneral() {
  const view = render(tree())
  fireEvent.change(screen.getAllByRole("spinbutton")[0], { target: { value: "120" } })
  await screen.findByRole("button", { name: rerunName() })
  return view
}
const button = (name: string) => screen.getByRole("button", { name }) as HTMLButtonElement
const click = async (name: string) => { await act(async () => { fireEvent.click(button(name)) }) }
const replaceDialog = () => screen.findByRole("dialog", { name: "Extract this book again?" })

it("RAC-24: the General tab saves without starting a run", async () => {
  await editGeneral()
  expect(button("Save").disabled).toBe(false)
  await click("Save")
  await waitFor(() => expect(state.save).toHaveBeenCalledTimes(1))
  expect(state.save.mock.calls[0][0]).toMatchObject({ label: "book", config: { image_filters: { min_side: 120 } } })
  expect(state.queue).not.toHaveBeenCalled()
  expect(state.navigate).not.toHaveBeenCalled()
  expect(screen.queryByRole("dialog")).toBeNull()
  // Saved: nothing is pending any more.
  await waitFor(() => expect(screen.queryByRole("button", { name: rerunName() })).toBeNull())
})

const confirmReplace = async (dialog: HTMLElement) => { await act(async () => { fireEvent.click(within(dialog).getByRole("button", { name: "Discard and extract again" })) }) }

it("RAC-23: Save & Re-run asks for confirmation first, then saves and sends the replace request", async () => {
  await editGeneral()
  await click(rerunName())
  const dialog = await replaceDialog()
  // Nothing is saved or sent until the replace is confirmed.
  expect(state.save).not.toHaveBeenCalled()
  expect(state.queue).not.toHaveBeenCalled()
  expect(document.activeElement).toBe(within(dialog).getByRole("button", { name: "Cancel" }))
  expect(within(dialog).getAllByRole("term")[0].nextElementSibling?.textContent).toBe("2")
  await confirmReplace(dialog)
  await waitFor(() => expect(state.queue).toHaveBeenCalledTimes(1))
  expect(state.save).toHaveBeenCalledTimes(1)
  expect(state.save.mock.calls[0][0]).toMatchObject({ label: "book", config: { image_filters: { min_side: 120 } } })
  // The settings are saved only after the server confirmed the replace is still offered for this content.
  expect(state.refresh.mock.invocationCallOrder[0]).toBeLessThan(state.save.mock.invocationCallOrder[0])
  expect(state.save.mock.invocationCallOrder[0]).toBeLessThan(state.queue.mock.invocationCallOrder[0])
  expect(state.queue).toHaveBeenCalledExactlyOnceWith({
    fromStage: "extract", toStage: "extract", apiKey: "test-only",
    extraction: { action: "replace", attemptId, contentToken }, viewAfterStart: true,
  })
  // The view follows the run only once the server accepted it, which queueRun owns.
  expect(state.navigate).not.toHaveBeenCalled()
  expect(screen.queryByRole("dialog")).toBeNull()
})

const changed: Array<[string, () => Promise<ExtractRerunStatus | undefined>]> = [
  ["its content changed (an edit, an image decision or an upload in another window)", async () => ({ ...offers("replace"), contentToken: "d".repeat(64) })],
  ["it was extracted again", async () => ({ ...offers("replace"), attemptId: "00000000-0000-4000-8000-000000000000" })],
  ["the action is no longer offered", async () => ({ actions: [], attemptId, contentToken: null, blockedReason: "downstream-output" })],
  ["a run is active", async () => ({ actions: [], attemptId, contentToken: null, blockedReason: "run-active" })],
  ["its status cannot be read", async () => { throw new Error("Network error") }],
]

it.each(changed)("RAC-23: a replace the server would refuse leaves the settings unsaved: %s", async (_name, fresh) => {
  await editGeneral()
  await click(rerunName())
  const dialog = await replaceDialog()
  // The book changes while the confirmation is open.
  state.refresh.mockImplementationOnce(fresh)
  await confirmReplace(dialog)
  await waitFor(() => expect(state.toastError).toHaveBeenCalledTimes(1))
  expect(state.toastError.mock.calls[0][0]).toMatch(/^Could not start extract/)
  // Nothing was saved and nothing was sent: the changes are still pending.
  expect(state.save).not.toHaveBeenCalled()
  expect(state.queue).not.toHaveBeenCalled()
  expect(state.navigate).not.toHaveBeenCalled()
  expect(screen.queryByRole("dialog")).toBeNull()
  expect(button(rerunName()).disabled).toBe(false)
  expect(button("Save").disabled).toBe(false)
})

it.each(["retry", "resume"] as const)("RAC-24: a %s the server would refuse leaves the settings unsaved", async action => {
  state.rerun = offers(action)
  state.discards = null
  await editGeneral()
  // Another window finished the extraction: only a replace is offered now.
  state.refresh.mockResolvedValueOnce({ ...offers("replace"), attemptId: "00000000-0000-4000-8000-000000000000" })
  await click(rerunName())
  await waitFor(() => expect(state.toastError).toHaveBeenCalledTimes(1))
  expect(state.save).not.toHaveBeenCalled()
  expect(state.queue).not.toHaveBeenCalled()
  expect(button(rerunName()).disabled).toBe(false)
})

it("RAC-22: a retry is checked against the content it discards, a resume only against its extraction", async () => {
  // The content changed since this screen loaded.
  const fresh = (action: "retry" | "resume"): ExtractRerunStatus => ({ ...offers(action), contentToken: action === "retry" ? "d".repeat(64) : null })
  state.rerun = offers("retry")
  state.discards = null
  const view = await editGeneral()
  state.refresh.mockResolvedValueOnce(fresh("retry"))
  await click(rerunName())
  await waitFor(() => expect(state.toastError).toHaveBeenCalledTimes(1))
  expect(state.save).not.toHaveBeenCalled()
  expect(state.queue).not.toHaveBeenCalled()
  view.unmount()

  // A resume discards nothing, so the same change does not refuse it.
  state.rerun = offers("resume")
  await editGeneral()
  await click(rerunName())
  await waitFor(() => expect(state.queue).toHaveBeenCalledTimes(1))
  expect(state.save).toHaveBeenCalledTimes(1)
  expect(state.refresh.mock.invocationCallOrder.at(-1)!).toBeLessThan(state.save.mock.invocationCallOrder[0])
})

it("RAC-23: cancelling the confirmation saves nothing, sends nothing and keeps the changes pending", async () => {
  await editGeneral()
  await click(rerunName())
  fireEvent.click(within(await replaceDialog()).getByRole("button", { name: "Cancel" }))
  expect(screen.queryByRole("dialog")).toBeNull()
  expect(state.save).not.toHaveBeenCalled()
  expect(state.queue).not.toHaveBeenCalled()
  expect(state.navigate).not.toHaveBeenCalled()
  expect(button(rerunName()).disabled).toBe(false)
})

it("RAC-23: a save that fails on confirm sends nothing and says so in the dialog", async () => {
  state.save.mockRejectedValueOnce(new Error("Config could not be saved"))
  await editGeneral()
  await click(rerunName())
  const dialog = await replaceDialog()
  await confirmReplace(dialog)
  expect((await within(dialog).findByRole("alert")).textContent).toContain("Config could not be saved")
  expect(state.queue).not.toHaveBeenCalled()
  // The user can try again from the same dialog.
  await confirmReplace(dialog)
  await waitFor(() => expect(state.queue).toHaveBeenCalledTimes(1))
  expect(state.save).toHaveBeenCalledTimes(2)
  expect(screen.queryByRole("dialog")).toBeNull()
})

it.each(["retry", "resume"] as const)("RAC-24: Save & Re-run sends %s directly when a replace is not offered", async action => {
  state.rerun = offers(action)
  state.discards = null
  await editGeneral()
  await click(rerunName())
  await waitFor(() => expect(state.queue).toHaveBeenCalledTimes(1))
  expect(state.queue).toHaveBeenCalledWith({ fromStage: "extract", toStage: "extract", apiKey: "test-only", extraction: requestFor(action), viewAfterStart: true })
  expect(state.save).toHaveBeenCalledTimes(1)
  expect(screen.queryByRole("dialog")).toBeNull()
})

it("RAC-24: with nothing offered the re-run is disabled with the reason and Save still works", async () => {
  state.rerun = { actions: [], attemptId, contentToken: null, blockedReason: "downstream-output" }
  state.discards = null
  await editGeneral()
  const rerun = button(rerunName())
  expect(rerun.disabled).toBe(true)
  fireEvent.click(rerun)
  fireEvent.focus(rerun.parentElement!)
  expect((await screen.findAllByText(/already has work from Sectioning or later stages/)).length).toBeGreaterThan(0)
  expect(button("Save").disabled).toBe(false)
  await click("Save")
  await waitFor(() => expect(state.save).toHaveBeenCalledTimes(1))
  expect(state.queue).not.toHaveBeenCalled()
  expect(screen.queryByRole("dialog")).toBeNull()
})

it.each([
  { name: "a replace needs its confirmation", rerun: offers("replace") },
  { name: "nothing is offered", rerun: { actions: [], attemptId, contentToken: null, blockedReason: "part-book" } satisfies ExtractRerunStatus },
])("RAC-24: saving while leaving the page starts no run when $name", async ({ rerun }) => {
  state.rerun = rerun
  const view = await editGeneral()
  state.blocked = true
  view.rerender(tree())
  // Worded as a plain save: no re-run is promised.
  const leave = await screen.findByRole("button", { name: "Save & leave" })
  await act(async () => { fireEvent.click(leave) })
  await waitFor(() => expect(state.proceed).toHaveBeenCalledTimes(1))
  expect(state.save).toHaveBeenCalledTimes(1)
  expect(state.queue).not.toHaveBeenCalled()
  expect(screen.queryByRole("dialog", { name: "Extract this book again?" })).toBeNull()
})

it("RAC-24: saving while leaving the page still retries an unfinished extraction, without following it", async () => {
  state.rerun = offers("retry")
  const view = await editGeneral()
  state.blocked = true
  view.rerender(tree())
  const leave = await within(await screen.findByRole("alertdialog")).findByRole("button", { name: rerunName() })
  await act(async () => { fireEvent.click(leave) })
  await waitFor(() => expect(state.proceed).toHaveBeenCalledTimes(1))
  expect(state.save).toHaveBeenCalledTimes(1)
  expect(state.queue).toHaveBeenCalledExactlyOnceWith({ fromStage: "extract", toStage: "extract", apiKey: "test-only", extraction: requestFor("retry"), viewAfterStart: false })
})

it.each([
  { offered: ["replace"], name: "Save & extract again" },
  { offered: ["retry"], name: "Save & retry Extract" },
  { offered: ["resume"], name: "Save & finish Extract" },
  { offered: ["resume", "replace"], name: "Save & extract again" },
] as const)("RAC-24: the save-and-run button is named after what it starts ($offered -> $name)", async ({ offered, name }) => {
  state.rerun = offers(...offered)
  await editGeneral()
  expect(button(name).disabled).toBe(false)
  expect(screen.queryByRole("button", { name: "Save & Re-run" })).toBeNull()
})

it("RAC-24: with a resume and a replace offered, the bar asks before replacing, so every saved setting is applied", async () => {
  // A resume would skip the steps that already finished and leave their new settings unused.
  state.rerun = offers("resume", "replace")
  await editGeneral()
  await click("Save & extract again")
  const dialog = await replaceDialog()
  expect(state.save).not.toHaveBeenCalled()
  expect(state.queue).not.toHaveBeenCalled()
  await act(async () => { fireEvent.click(within(dialog).getByRole("button", { name: "Discard and extract again" })) })
  await waitFor(() => expect(state.queue).toHaveBeenCalledTimes(1))
  expect(state.queue).toHaveBeenCalledWith({ fromStage: "extract", toStage: "extract", apiKey: "test-only", extraction: requestFor("replace"), viewAfterStart: true })
  expect(state.save).toHaveBeenCalledTimes(1)
})

it("a book that was never extracted keeps today's Save & Re-run", async () => {
  Object.assign(state, { pages: [], rerun: { actions: [], attemptId: null, contentToken: null, blockedReason: null }, discards: null })
  await editGeneral()
  await click(rerunName())
  await waitFor(() => expect(state.queue).toHaveBeenCalledTimes(1))
  expect(state.queue).toHaveBeenCalledWith({ fromStage: "extract", toStage: "extract", apiKey: "test-only" })
  expect(state.save).toHaveBeenCalledTimes(1)
  expect(state.navigate).toHaveBeenCalledTimes(1)
  expect(screen.queryByRole("dialog")).toBeNull()
})

it("a failed save starts no run and keeps the user on the page", async () => {
  state.rerun = offers("retry")
  state.save.mockRejectedValueOnce(new Error("Save failed"))
  const view = await editGeneral()
  state.blocked = true
  view.rerender(tree())
  const leave = await within(await screen.findByRole("alertdialog")).findByRole("button", { name: rerunName() })
  await act(async () => { fireEvent.click(leave) })
  await waitFor(() => expect(state.save).toHaveBeenCalledTimes(1))
  await waitFor(() => expect((leave as HTMLButtonElement).disabled).toBe(false))
  expect(state.queue).not.toHaveBeenCalled()
  expect(state.proceed).not.toHaveBeenCalled()
})
