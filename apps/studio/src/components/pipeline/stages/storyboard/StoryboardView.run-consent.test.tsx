// @vitest-environment jsdom
import React from "react"
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
const state = vi.hoisted(() => ({
  status: "error", provider: true, fixed: false, stale: false, queue: vi.fn(),
  ids: ["pg001_sec002", "pg001_sec001"],
  detailIds: null as string[] | null,
  search: {} as { section?: number; sectionId?: string; comment?: string },
  comments: [{ id: "c1", page_section_id: "pg001_sec001", deleted_at: null }],
  dirty: false, pending: false,
  navigate: vi.fn(), open: vi.fn(), header: vi.fn(),
}))
vi.mock("@lingui/react/macro", () => ({ Trans: ({ children }: {children: React.ReactNode}) => <>{children}</>, useLingui: () => ({ t: (s: TemplateStringsArray, ...values: unknown[]) => s.reduce((a, p, i) => a + p + (values[i] ?? ""), "") }) }))
vi.mock("../../pipeline-i18n", () => ({ getStageLabelI18n: (stage: string) => stage === "storyboard" ? "Storyboard" : stage, getStageRunningLabelI18n: (stage: string) => stage, getStageDescriptionI18n: () => "", getStepLabelI18n: (step: string) => step }))
vi.mock("@tanstack/react-router", () => ({ useSearch: () => state.search, useNavigate: () => state.navigate }))
vi.mock("@/hooks/use-pages", () => ({
  usePages: () => ({ data: [{ pageId: "pg001", pageNumber: 1, hasRendering: state.stale, sectionCount: state.stale ? state.ids.length : 0, sections: state.ids.map((sectionId, sectionIndex) => ({ sectionId, sectionIndex })) }] }),
  usePage: () => ({ data: { pageId: "pg001", sectioningTree: { sections: (state.detailIds ?? state.ids).map(sectionId => ({ sectionId, nodes: [] })) }, rendering: { sections: [] }, versions: {} } }),
}))
vi.mock("@/hooks/use-publication-feedback", () => ({ usePublicationComments: () => ({ data: state.pending ? undefined : { comments: state.comments }, isPending: state.pending }) }))
vi.mock("./components/feedback/use-comments-mode", () => ({ useCommentsMode: () => ({ open: state.open }) }))
vi.mock("@/hooks/use-book-run", () => ({ useBookRun: () => ({ stageState: (stage: string) => stage === "sectioning" ? "done" : state.status, queueRun: state.queue, storyboardCoverage: state.stale ? { complete: false } : undefined, stepState: () => "error", stepProgress: () => undefined, stepError: () => null, stepWarnings: () => [] }) }))
vi.mock("@/hooks/use-api-key", () => ({ useApiKey: () => ({}), useBookStructuredTextAvailability: () => state.provider }))
vi.mock("@/hooks/use-books", () => ({ useBook: () => ({ data: { workingSource: "pdf" } }) }))
vi.mock("../../components/StepViewRouter", () => ({ useStepHeader: () => ({ setExtra: state.header, setOnLabelClick: state.header }) }))
vi.mock("../../components/floating-save", () => ({ useHasUnsavedChanges: () => state.dirty }))
vi.mock("@/routes/books.$label", async () => {
  const { useState, useRef } = await import("react")
  return { useSectionNav: () => { const [sectionIndex, setSectionIndex] = useState(0); return { sectionIndex, setSectionIndex, skipNextResetRef: useRef(false) } } }
})
vi.mock("./components/StoryboardSectionDetail", () => ({ StoryboardSectionDetail: ({ sectionIndex, page }: {sectionIndex: number; page: {sectioningTree: {sections: {sectionId: string}[]}}}) => <div data-testid="editor-owner">{page.sectioningTree.sections[sectionIndex]?.sectionId}</div> }))
vi.mock("./components/StoryboardQuizDetail", () => ({ StoryboardQuizDetail: () => null }))
vi.mock("./components/SectioningOverview", () => ({ SectioningOverview: () => null }))
vi.mock("./components/BookOutlineAudit", () => ({ BookOutlineAudit: () => null }))
vi.mock("@/hooks/use-debug", () => ({ useActiveConfig: () => ({ data: { merged: { default_render_strategy: state.fixed ? "fixed" : "text", render_strategies: { fixed: { render_type: "fixed_layout" }, text: { render_type: "auto" } } } } }) }))
vi.mock("../../components/LoadingState", () => ({ LoadingState: () => <div>Loading</div> }))
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { StoryboardView } from "./StoryboardView"
import { api } from "@/api/client"
vi.mock("@/api/client", () => ({ api: { getStepStatus: vi.fn(), prepareStoryboardContext: vi.fn() } }))

const original = { pageId: "pg007", pageNumber: 7, classification: "unknown", exists: true, sourceVersion: 2, renderingVersion: 3, treeVersion: 0, activityVersion: 0, sectionIds: ["s7"], receipt: "a".repeat(64), contentReceipt: "b".repeat(64) }
let client: QueryClient
beforeEach(() => { state.status = "error"; state.stale = false; state.provider = true; state.fixed = false; state.search = {}; state.queue.mockClear(); state.comments = []; state.dirty = false; vi.mocked(api.getStepStatus).mockResolvedValue({ storyboardProtection: { targetLayout: "reflowable", layoutSwitch: false, inputReceipt: "c".repeat(64), configurationReceipt: "d".repeat(64), pages: [original], workCount: 0 } } as never); vi.mocked(api.prepareStoryboardContext).mockResolvedValue({ contextClosures: [] } as never); client = new QueryClient({ defaultOptions: { queries: { retry: false } } }) })
afterEach(() => { cleanup(); client.clear(); vi.clearAllMocks() })
const mount = () => render(<QueryClientProvider client={client}><StoryboardView bookLabel="book" selectedPageId="pg001" /></QueryClientProvider>)
it("routes the real error Retry card through default-off consent before queueing the original selected page", async () => {
  mount()
  const retry = await screen.findByRole("button", { name: "Retry Storyboard" })
  await waitFor(() => expect((retry as HTMLButtonElement).disabled).toBe(false))
  fireEvent.click(retry)
  const dialog = await screen.findByRole("dialog")
  expect(state.queue).not.toHaveBeenCalled()
  fireEvent.click(within(dialog).getByRole("checkbox"))
  fireEvent.click(within(dialog).getByRole("button", { name: "Re-run" }))
  await waitFor(() => expect(state.queue).toHaveBeenCalledTimes(1))
  expect(state.queue.mock.calls[0][0]).toEqual({ fromStage: "storyboard", toStage: "storyboard", apiKey: undefined, storyboardConsent: { action: "stage", inputReceipt: "c".repeat(64), configurationReceipt: "d".repeat(64), pages: [original], sectionIds: [], contextClosures: [] } })
})
it.each([false, true])("requires a provider only when fixed=%s is false", async fixed => {
  state.fixed = fixed; state.provider = false
  mount()
  const retry = await screen.findByRole("button", { name: "Retry Storyboard" })
  if (fixed) await waitFor(() => expect((retry as HTMLButtonElement).disabled).toBe(false))
  else expect((retry as HTMLButtonElement).disabled).toBe(true)
})
it("routes the retained-editor missing-output banner through the same confirmation without discarding its draft", async () => {
  state.status = "done"; state.stale = true
  mount()
  const input = screen.getByTestId("editor-owner")
  expect(input.textContent).toBe("pg001_sec002")
  const rerun = await screen.findByRole("button", { name: "Re-run Storyboard" })
  await waitFor(() => expect((rerun as HTMLButtonElement).disabled).toBe(false))
  fireEvent.click(rerun)
  await screen.findByRole("dialog")
  expect(screen.getByTestId("editor-owner").textContent).toBe("pg001_sec002")
  expect(state.queue).not.toHaveBeenCalled()
})
