// @vitest-environment jsdom
import { createRef, type RefObject } from "react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import type { StoryboardDrafts } from "./storyboardDrafts"

const state = vi.hoisted(() => ({ queueRun: vi.fn(), preview: vi.fn(), put: vi.fn(), toast: vi.fn() }))
vi.mock("@lingui/core/macro", async () => (await import("@/components/app/screens/pipeline/sharing/linguiMock")).coreMacro)
vi.mock("@lingui/react/macro", async () => (await import("@/components/app/screens/pipeline/sharing/linguiMock")).reactMacro)
vi.mock("@/api/client", () => ({ api: { getBookConfig: async () => ({ config: { language: "pt" } }), previewStoryboardSettingsDraft: state.preview } }))
vi.mock("@/components/ui/sonner", () => ({ toast: { error: state.toast } }))
vi.mock("@/hooks/use-book-config", () => ({ useUpdateBookConfig: () => ({ mutateAsync: state.put }) }))
vi.mock("@/hooks/use-api-key", () => ({ useApiKey: () => ({ apiKey: "" }), useBookStructuredTextAvailability: () => true }))
vi.mock("@/hooks/use-book-run", () => ({ useBookRun: () => ({ stageState: () => "done" }) }))
vi.mock("@/components/pipeline/pipeline-i18n", () => ({ getStageLabelI18n: (slug: string) => slug }))
vi.mock("@/components/pipeline/stages/extract/use-extract-rerun", () => ({ useExtractRerun: () => ({}) }))
vi.mock("@/components/app/screens/pipeline/runs/ProtectedRunConsent", () => ({ useConsentedQueueRun: () => state.queueRun, useManualWorkCheck: () => async () => false }))
vi.mock("@/components/app/screens/pipeline/runs/useStageRerun", () => ({ useStageRerun: () => ({}) }))
vi.mock("@/components/app/screens/pipeline/runs/useStoryboardRerun", () => ({ useStoryboardRerun: () => ({ canRun: true, isRunning: false, disabledReason: null, downstreamToReset: [], warning: null }) }))
vi.mock("@/components/app/screens/pipeline/steps/shared/review/useAgainWords", () => ({ useAgainWords: () => ({ upToDate: () => "" }) }))
vi.mock("@/components/app/screens/pipeline/steps/shared/review/useStageReview", () => ({ useStageReview: () => ({ rerun: {}, recheck: async () => false }) }))
vi.mock("./RerunQuestion", () => ({
  RerunQuestion: ({ open, onConfirm }: { open: boolean; onConfirm: () => void }) => (open ? <button onClick={onConfirm}>agree</button> : null),
  NothingToRun: () => null,
}))

const { useStoryboardSettingsRerun } = await import("./useSettingsRerun")

const protection = (more = {}) => ({ protection: { layoutSwitch: false, pages: [], ...more } })
const tab = (dirty: boolean) => ({ dirty, draft: { config: { spread_mode: true }, prompts: [{ name: "p", content: "x" }], templates: [] }, save: vi.fn(async () => ({ saved: "tab" })), acknowledge: vi.fn() })
let drafts: RefObject<StoryboardDrafts>

function Window() {
  const rerun = useStoryboardSettingsRerun("raven", drafts)
  return (
    <>
      <button onClick={() => rerun.request(async () => {})}>run</button>
      {rerun.dialogs}
    </>
  )
}
const start = (held: unknown) => {
  drafts = createRef() as RefObject<StoryboardDrafts>
  drafts.current = held as StoryboardDrafts
  render(<Window />)
  fireEvent.click(screen.getByRole("button", { name: "run" }))
}

beforeEach(() => {
  for (const mock of Object.values(state)) mock.mockReset()
  state.preview.mockResolvedValue(protection())
  state.put.mockResolvedValue({ saved: "config" })
  // As develop's confirmation: saves what was agreed to, then runs.
  state.queueRun.mockImplementation(async (_run, _save, settings) => void (settings.isCurrent() && (await settings.save(settings.draft, "ticket"))))
})
afterEach(cleanup)

it("asks about the new settings, then saves both tabs in one go and lets both drafts go", async () => {
  const settings = tab(true)
  const choices = { patch: { default_render_strategy: "two_column" }, acknowledge: vi.fn() }
  start({ settings, choices })
  fireEvent.click(await screen.findByRole("button", { name: "agree" }))
  const both = { config: { spread_mode: true, default_render_strategy: "two_column" }, prompts: settings.draft.prompts, templates: [] }
  await waitFor(() => expect(settings.save).toHaveBeenCalledWith(settings.draft, "ticket", both))
  expect(state.preview).toHaveBeenCalledWith("raven", both)
  expect(state.put).not.toHaveBeenCalled()
  await waitFor(() => expect(choices.acknowledge).toHaveBeenCalledWith(choices.patch))
  expect(settings.acknowledge).toHaveBeenCalledWith(settings.draft)
})

it("saves only the main choices on top of the book's saved settings", async () => {
  start({ settings: tab(false), choices: { patch: { default_render_strategy: "fixed" }, acknowledge: vi.fn() } })
  fireEvent.click(await screen.findByRole("button", { name: "agree" }))
  await waitFor(() => expect(state.put).toHaveBeenCalled())
  expect(state.put.mock.calls[0][0]).toMatchObject({ label: "raven", config: { language: "pt", default_render_strategy: "fixed" }, storyboardSettingsConfirmation: "ticket" })
})

it.each([
  ["a new layout", { layoutSwitch: true }],
  ["pages edited by hand", { pages: [{ pageId: "pg001", pageNumber: 1, exists: true, classification: "manual", sectionIds: [] }] }],
])("asks one question, develop's own: %s", async (_, more) => {
  state.preview.mockResolvedValue(protection(more))
  start({ settings: tab(true) })
  await waitFor(() => expect(state.queueRun).toHaveBeenCalled())
  expect(screen.queryByRole("button", { name: "agree" })).toBeNull()
})

it("saves nothing when a tab changed after the question, and keeps the drafts", async () => {
  const settings = tab(true)
  const choices = { patch: { default_render_strategy: "two_column" }, acknowledge: vi.fn() }
  start({ settings, choices })
  const agree = await screen.findByRole("button", { name: "agree" })
  drafts.current.choices = { ...choices, patch: { default_render_strategy: "other" } }
  fireEvent.click(agree)
  await waitFor(() => expect(state.queueRun).toHaveBeenCalled())
  expect(settings.save).not.toHaveBeenCalled()
  expect(settings.acknowledge).not.toHaveBeenCalled()
})

it("says so when the book can't be checked, and runs nothing", async () => {
  state.preview.mockRejectedValue(new Error("offline"))
  start({ settings: tab(true) })
  await waitFor(() => expect(state.toast).toHaveBeenCalled())
  expect(state.queueRun).not.toHaveBeenCalled()
})
