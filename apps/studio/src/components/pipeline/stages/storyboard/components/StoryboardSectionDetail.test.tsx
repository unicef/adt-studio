// @vitest-environment jsdom
import React, { type ComponentProps } from "react"
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { i18n } from "@lingui/core"
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query"
import { applyStoryboardSave } from "./use-storyboard-save-receipt"
import type { StoryboardSaveResult } from "@adt/types"
import type { EditableActivity } from "@adt/types"
import type { PageDetail } from "@/api/client"
import type { SectionEditPanel } from "./SectionEditPanel"
import type { StyleEditorPanel } from "./style-editor"

const state = vi.hoisted(() => ({
  editableQuery: {} as { data?: { activities: Record<string, EditableActivity>; version: number; paletteAccent: string } },
  realActivityPanel: false,
  realQuery: false,
  activitySave: vi.fn().mockResolvedValue({ version: 3 }),
  presentation: vi.fn(),
  convert: vi.fn(),
  headerSlot: null as HTMLElement | null,
  pickers: {} as Record<string, {onRestoringChange: (busy: boolean) => void; onRestored: () => void}>,
  frame: {} as {editable: boolean; onTextChanged?: (dataId: string, text: string) => void; onSelectElement?: (dataId: string, rect: DOMRect, tagName?: string) => void},
  panel: null as unknown as ComponentProps<typeof SectionEditPanel>,
  style: null as unknown as ComponentProps<typeof StyleEditorPanel>,
  save: vi.fn().mockResolvedValue({}),
  clone: vi.fn(),
  generate: vi.fn(),
  aiEdit: vi.fn(),
  upload: vi.fn(),
  invalidate: vi.fn().mockResolvedValue(undefined),
  cancel: vi.fn().mockResolvedValue(undefined),
  setQueryData: vi.fn(),
}))
const toast = vi.hoisted(() => ({
  info: vi.fn(),
  success: vi.fn(),
  warning: vi.fn(),
  error: vi.fn(),
}))
vi.mock("sonner", () => ({ toast }))

vi.mock("@lingui/react/macro", () => ({
  Trans: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  useLingui: () => ({
    t: (s: TemplateStringsArray, ...v: unknown[]) =>
      s.reduce((r, x, i) => r + x + (v[i] ?? ""), ""),
  }),
}))
vi.mock("@lingui/core/macro", () => ({
  msg: (s: TemplateStringsArray) => ({ id: s.join("") }),
}))
vi.mock("@/api/client", () => ({
  BASE_URL: "/api",
  api: { getActiveConfig: async () => ({}), saveStoryboard: state.save, cloneSection: state.clone, reRenderPage: state.generate, aiEditSection: state.aiEdit, uploadNewImage: state.upload },
}))
vi.mock("@tanstack/react-query", async importOriginal => {
  const actual = await importOriginal<typeof import("@tanstack/react-query")>()
  return { ...actual,
    useQuery: (...args: Parameters<typeof actual.useQuery>) => state.realQuery ? actual.useQuery(...args) : {},
    useQueryClient: () => state.realQuery ? actual.useQueryClient() : { invalidateQueries: state.invalidate, cancelQueries: state.cancel, setQueryData: state.setQueryData },
  }
})
vi.mock("@/hooks/use-api-key", () => ({
  useApiKey: () => ({}),
  useBookStructuredTextAvailability: () => true,
  useBookAgentAvailability: () => false,
}))
vi.mock("@/hooks/use-debug", () => ({ useActiveConfig: () => ({}) }))
vi.mock("@/hooks/use-pages", () => ({ usePage: () => ({}) }))
vi.mock("@/hooks/use-book-tasks", () => ({
  useBookTasks: () => ({ tasks: [] }),
}))
vi.mock("@/hooks/use-book-run", () => ({
  useBookRun: () => ({ stageState: () => "done", skippedPageIds: new Set(), skipPages: vi.fn(), resumePages: vi.fn() }),
}))
vi.mock("@/hooks/use-page-mutations", () => ({
  invalidateStoryboardDependents: vi.fn(),
}))
vi.mock("../../../components/StepViewRouter", () => ({
  useStepHeader: () => ({ headerSlotEl: state.headerSlot }),
}))
vi.mock("@/hooks/use-editable-activities", () => ({
  useActivityStructure: () => ({}),
  useEditableActivities: () => state.editableQuery,
  useSaveEditableActivities: () => ({ mutateAsync: state.activitySave, isPending: false }),
  useGenerateActivityFeedback: () => ({ mutate: vi.fn(), isPending: false }),
  useConvertEditableActivity: () => ({ mutate: state.convert, isPending: false }),
  useSetEditableActivityPresentation: () => ({ mutate: state.presentation, isPending: false }),
}))
vi.mock("./SectionEditPanel", () => ({
  SectionEditPanel: (props: ComponentProps<typeof SectionEditPanel>) => {
    state.panel = props
    return props.versionPickerNode
  },
}))
vi.mock("./style-editor", () => ({
  StyleEditorPanel: (props: ComponentProps<typeof StyleEditorPanel>) => {
    state.style = props
    return null
  },
}))
vi.mock("./BookPreviewFrame", async () => {
  const { forwardRef, useImperativeHandle } = await import("react")
  return {
    BookPreviewFrame: forwardRef((props: { html: string; editable: boolean; onTextChanged?: (dataId: string, text: string) => void }, ref) => {
      const { html } = props
      state.frame = props
      useImperativeHandle(
        ref,
        () => ({
          getIframeRect() {
            return new DOMRect()
          },
          getComputedTypographyStyles() {
            return null
          },
          getElementClasses() {
            return []
          },
          setElementClasses(id: string, classes: string[]) {
            const doc = new DOMParser().parseFromString(html, "text/html")
            doc
              .querySelector(`[data-id="${id}"]`)
              ?.setAttribute("class", classes.join(" "))
            return doc.body.innerHTML
          },
          refreshCss() {},
          getComputedTypographyStyles() {
            return null
          },
        }),
        [html]
      )
      return null
    }),
  }
})
vi.mock("@/components/pipeline/components/VersionPicker", () => ({ VersionPicker: (props: {step: string; onRestoringChange: (busy: boolean) => void; onRestored: () => void}) => { state.pickers[props.step] = props; return null } }))
vi.mock("./AddImageDialog", () => ({
  AddImageDialog: ({
    onSelectExisting,
    onUpload,
  }: {
    onSelectExisting: (ids: string[]) => void
    onUpload: (file: File) => void
  }) => (
    <>
      <button onClick={() => onSelectExisting(["new-image"])}>
        Select fixture image
      </button>
      <button onClick={() => onUpload(new File(["image"], "fixture.png", { type: "image/png" }))}>
        Upload fixture image
      </button>
    </>
  ),
}))
vi.mock("./AiEditHistoryDrawer", () => ({ AiEditHistoryDrawer: () => null }))
vi.mock("./EditableActivityPanel", async (original) => {
  const actual = await original<typeof import("./EditableActivityPanel")>()
  return { EditableActivityPanel: (props: ComponentProps<typeof actual.EditableActivityPanel>) => state.realActivityPanel
    ? <div data-testid="stepper-panel-host" data-open={String(props.open)}><actual.EditableActivityPanel {...props} /></div>
    : null }
})
vi.mock("./ClassicActivityPanel", () => ({ ClassicActivityPanel: ({ open }: { open: boolean }) => <div data-testid="classic-panel-host" data-open={String(open)} /> }))
vi.mock("./style-editor/controls/ColorPicker", () => ({ ColorPicker: () => null }))
vi.mock("./style-editor/controls/Select", () => ({ Select: () => null }))
vi.mock("@tanstack/react-router", async () => ({
  ...(await vi.importActual<object>("@tanstack/react-router")),
  useSearch: () => ({}),
}))
vi.mock("./feedback/StoryboardFeedbackOverlay", () => ({
  StoryboardFeedbackOverlay: () => null,
  useSectionFeedbackCount: () => 0,
}))
vi.mock("./feedback/use-comments-mode", () => ({
  REQUEST_TTL_MS: 1000,
  useCommentsMode: () => ({ on: false, setOn: () => {}, request: null, open: () => {}, consume: () => {} }),
}))
vi.mock("./ImageCropDialog", () => ({
  ImageCropDialog: () => null,
  pageBoundsToCropRect: vi.fn(),
}))
vi.mock("./AiImageDialog", () => ({ AiImageDialog: () => null }))
vi.mock("./ReplaceFromBookDialog", () => ({
  ReplaceFromBookDialog: () => null,
}))
vi.mock("./SegmentPreviewDialog", () => ({ SegmentPreviewDialog: () => null }))
vi.mock("./LayoutMirrorDialog", () => ({ LayoutMirrorDialog: () => null }))
vi.mock("./GenerateActivityDialog", () => ({
  GenerateActivityDialog: () => null,
}))

import { FloatingSaveProvider, useFloatingSaveLeaveAction, useHasUnsavedChanges } from "../../../components/floating-save"
import { StoryboardSectionDetail } from "./StoryboardSectionDetail"

let leaveAction: ReturnType<typeof useFloatingSaveLeaveAction>
function LeaveProbe() {
  leaveAction = useFloatingSaveLeaveAction()
  return null
}

function fixture(): PageDetail {
  const section = {
    sectionId: "pg001_sec001",
    sectionType: "text",
    backgroundColor: "white",
    textColor: "black",
    pageNumber: 1,
    isPruned: false,
    nodes: [
      { nodeId: "keep", role: "body_text", isPruned: false, text: "Keep me" },
      {
        nodeId: "retire",
        role: "body_text",
        isPruned: false,
        text: "Exclude me",
      },
    ],
  }
  return {
    pageId: "pg001",
    pageNumber: 1,
    versions: { sectioning: 1, rendering: 1 },
    sectioningTree: { reasoning: "fixture", sections: [section] },
    rendering: {
      sections: [
        {
          sectionId: section.sectionId,
          sectionIndex: 0,
          sectionType: "text",
          reasoning: "fixture",
          html: '<section data-section-id="pg001_sec001"><p data-id="keep">Keep me</p><p data-id="retire">Exclude me</p></section>',
        },
        {
          sectionId: "pg001_sec002",
          sectionIndex: 1,
          sectionType: "activity_custom",
          reasoning: "neighbor",
          html: '<section data-section-id="pg001_sec002">Unchanged neighbor</section>',
          activityAnswers: { answer: "manual" },
        },
      ],
    },
  } as PageDetail
}
beforeEach(() => {
  state.editableQuery = {}; state.realActivityPanel = false; state.realQuery = false
  state.activitySave.mockReset().mockResolvedValue({ version: 3 })
  HTMLElement.prototype.scrollTo = vi.fn()
  i18n.load("en", {})
  i18n.activate("en")
  vi.clearAllMocks()
  state.headerSlot = null
  state.pickers = {}
  state.save.mockResolvedValue({})
  state.invalidate.mockReset().mockResolvedValue(undefined)
  state.aiEdit.mockReset().mockResolvedValue({ taskId: "ai-edit" })
})
afterEach(cleanup)

it("AC-8: tells the author that a cloned section keeps its images' authored audio", async () => {
  state.clone.mockResolvedValue({ clonedSectionIndex: 1 })
  render(<FloatingSaveProvider><StoryboardSectionDetail bookLabel="fixture" pageId="pg001" sectionIndex={0} page={fixture()} /><LeaveProbe /></FloatingSaveProvider>)
  await waitFor(() => expect(state.panel).toBeTruthy())
  await act(async () => { state.panel.onCloneSection() })
  expect(state.clone).toHaveBeenCalledWith("fixture", "pg001", 0, 1)
  await waitFor(() =>
    expect(toast.info).toHaveBeenCalledWith(
      "Section duplicated. Its images keep their authored element audio.",
    ),
  )
})

it("AC-8/AC-23: marks a selected image in a pruned section as pruned", async () => {
  const page = fixture()
  page.sectioningTree!.sections[0].isPruned = true
  page.sectioningTree!.sections[0].nodes.push({
    nodeId: "pg001_im001",
    role: "image",
    isPruned: false,
  } as never)
  page.rendering!.sections[0].html =
    '<section data-section-id="pg001_sec001"><img data-id="pg001_im001" /></section>'

  render(
    <FloatingSaveProvider>
      <StoryboardSectionDetail bookLabel="fixture" pageId="pg001" sectionIndex={0} page={page} />
    </FloatingSaveProvider>,
  )

  await waitFor(() => expect(state.frame.onSelectElement).toBeTypeOf("function"))
  act(() => state.frame.onSelectElement!("pg001_im001", new DOMRect(), "img"))
  await waitFor(() => {
    expect((state.style as { elementProps?: { isPruned?: boolean } }).elementProps?.isPruned).toBe(true)
  })
})

it.each([false, true])("Save & leave waits for Storyboard persistence and retains a rejected draft; source=%s", async (sourceDraft) => {
  let reject!: (reason: Error) => void
  state.save.mockImplementationOnce(() => new Promise((_resolve, fail) => { reject = fail }))
  render(<FloatingSaveProvider><StoryboardSectionDetail bookLabel="fixture" pageId="pg001" sectionIndex={0} page={fixture()} /><LeaveProbe /></FloatingSaveProvider>)
  if (sourceDraft) {
    act(() => state.panel.onSectionChange({ ...state.panel.section, nodes: state.panel.section.nodes.map((n) => n.nodeId === "retire" ? { ...n, isPruned: true } : n) }))
  } else {
    act(() => state.style.onClassesChange("keep", ["text-blue-600"]))
  }
  expect(leaveAction.canSave).toBe(true)
  let settled = false
  let failure: unknown
  let completion!: Promise<void>
  await act(async () => { completion = leaveAction.saveAndStay().then(() => { settled = true }, (error) => { settled = true; failure = error }); await Promise.resolve() })
  expect(state.save).toHaveBeenCalledTimes(1)
  expect(settled).toBe(false)
  await act(async () => { reject(new Error("Concurrent source change")); await completion })
  expect(failure).toEqual(new Error("Concurrent source change"))
  expect(screen.getByText("Concurrent source change")).toBeTruthy()
  expect(leaveAction.canSave).toBe(true)
  const rejectedPayload = state.save.mock.calls[0][2]
  await act(async () => { await leaveAction.saveAndStay() })
  expect(state.save.mock.calls[1][2]).toEqual(rejectedPayload)
  await waitFor(() => expect(screen.queryByRole("button", { name: "Save", exact: true })).toBeNull())
  expect(state.generate).not.toHaveBeenCalled()
})

it.each([false, true])("preserves successor source and inspector drafts after an earlier Save; first source draft=%s", async (sourceFirst) => {
  const page = fixture()
  let acknowledge!: (value: object) => void
  state.save.mockImplementationOnce(() => new Promise((resolve) => { acknowledge = resolve }))
  render(<FloatingSaveProvider><StoryboardSectionDetail bookLabel="fixture" pageId="pg001" sectionIndex={0} page={page} /><LeaveProbe /></FloatingSaveProvider>)
  if (sourceFirst) {
    act(() => state.panel.onSectionChange({ ...state.panel.section, nodes: state.panel.section.nodes.map((n) => n.nodeId === "retire" ? { ...n, isPruned: true } : n) }))
  } else {
    act(() => state.style.onClassesChange("keep", ["text-blue-600"]))
  }
  fireEvent.click(screen.getByRole("button", { name: "Save", exact: true }))
  await waitFor(() => expect(state.save).toHaveBeenCalledTimes(1))
  await expect(leaveAction.saveAndStay()).rejects.toThrow("still in progress")
  expect(state.save).toHaveBeenCalledTimes(1)
  act(() => {
    state.panel.onSectionChange({ ...state.panel.section, nodes: state.panel.section.nodes.map((n) => n.nodeId === "keep" ? { ...n, text: "Second source draft" } : n) })
    state.panel.onStructuralChange?.()
    state.style.onClassesChange("keep", ["text-red-600"])
  })
  await act(async () => { acknowledge({ sectioningVersion: 2, renderingVersion: 2 }); await new Promise((resolve) => setTimeout(resolve, 450)) })
  expect(state.panel.section.nodes).toContainEqual(expect.objectContaining({ nodeId: "keep", text: "Second source draft" }))
  fireEvent.click(screen.getByRole("button", { name: "Save", exact: true }))
  await waitFor(() => expect(state.save).toHaveBeenCalledTimes(2))
  const payload = state.save.mock.calls[1][2]
  expect(payload.baseVersion).toBe(2)
  expect(payload.renderingBaseVersion).toBe(2)
  expect(payload.sectioning.sections[0].nodes).toContainEqual(expect.objectContaining({ nodeId: "keep", text: "Second source draft" }))
  const doc = new DOMParser().parseFromString(payload.rendering.sections[0].html, "text/html")
  expect(doc.querySelector('[data-id="keep"]')?.className).toBe("text-red-600")
  if (sourceFirst) expect(doc.querySelector('[data-id="retire"]')).toBeNull()
  expect(payload.rendering.sections[1]).toEqual(page.rendering!.sections[1])
  expect(payload.renderingInSync).toBe(false)
  expect(state.generate).not.toHaveBeenCalled()
  await waitFor(() => expect(screen.queryByRole("button", { name: "Save", exact: true })).toBeNull())
})

it("keeps the captured rendering version and cosmetic draft when a reset arrives through refetch", async () => {
  const page = fixture()
  state.save.mockRejectedValue(new Error("VERSION_CONFLICT: rendering changed"))
  const editor = (value: PageDetail) => <FloatingSaveProvider><StoryboardSectionDetail bookLabel="fixture" pageId="pg001" sectionIndex={0} page={value} /><LeaveProbe /></FloatingSaveProvider>
  const view = render(editor(page))
  act(() => state.style.onClassesChange("keep", ["text-blue-600"]))
  view.rerender(editor({ ...page, versions: { ...page.versions, rendering: 2 }, rendering: null }))
  await act(async () => { await leaveAction.saveAndStay().catch(() => {}) })
  expect(state.save).toHaveBeenCalledTimes(1)
  const payload = state.save.mock.calls[0][2]
  expect(payload.renderingBaseVersion).toBe(1)
  expect(payload.rendering.sections[0].html).toContain("text-blue-600")
  expect(payload.rendering.sections[1]).toEqual(page.rendering!.sections[1])
  expect(leaveAction.canSave).toBe(true)
  await act(async () => { await leaveAction.saveAndStay().catch(() => {}) })
  expect(state.save.mock.calls[1][2]).toEqual(payload)
})

it("Save & leave rejects if a successor inspector draft is created during the request", async () => {
  let acknowledge!: (value: object) => void
  state.save.mockImplementationOnce(() => new Promise(resolve => { acknowledge = resolve }))
  render(<FloatingSaveProvider><StoryboardSectionDetail bookLabel="fixture" pageId="pg001" sectionIndex={0} page={fixture()} /><LeaveProbe /></FloatingSaveProvider>)
  act(() => state.style.onClassesChange("keep", ["text-blue-600"]))
  let failure: unknown
  let completion!: Promise<void>
  await act(async () => { completion = leaveAction.saveAndStay().catch(error => { failure = error }); await Promise.resolve() })
  act(() => state.style.onClassesChange("keep", ["text-red-600"]))
  await act(async () => { acknowledge({}); await completion })
  expect(failure).toEqual(new Error("Newer edits are still unsaved. Save them before leaving."))
  expect(screen.getByRole("button", { name: "Save", exact: true })).toBeTruthy()
  fireEvent.click(screen.getByRole("button", { name: "Save", exact: true }))
  await waitFor(() => expect(state.save).toHaveBeenCalledTimes(2))
  expect(state.save.mock.calls[1][2].rendering.sections[0].html).toContain("text-red-600")
  await waitFor(() => expect(screen.queryByRole("button", { name: "Save", exact: true })).toBeNull())
})

it.each([false, true])(
  "floating Save combines exclusions, new image and unflushed style; failed first save=%s",
  async (failFirst) => {
    const page = fixture()
    render(
      <FloatingSaveProvider>
        <StoryboardSectionDetail
          bookLabel="fixture"
          pageId="pg001"
          sectionIndex={0}
          page={page}
        />
      </FloatingSaveProvider>
    )
    act(() => {
      const section = state.panel.section
      state.panel.onSectionChange({
        ...section,
        nodes: section.nodes
          .map((n) => (n.nodeId === "retire" ? { ...n, isPruned: true } : n))
          .concat({
            nodeId: "new-text",
            role: "body_text",
            text: "New source draft",
            isPruned: false,
          }),
      })
      state.panel.onStructuralChange?.()
    })
    act(() => state.panel.onAddImage())
    fireEvent.click(screen.getByText("Select fixture image"))
    act(() => state.style.onClassesChange("keep", ["text-blue-600"]))
    if (failFirst)
      state.save.mockRejectedValueOnce(
        new Error("Conflict: saved version changed")
      )
    fireEvent.click(screen.getByRole("button", { name: "Save", exact: true }))
    await waitFor(() => expect(state.save).toHaveBeenCalledTimes(1))
    const payload = state.save.mock.calls[0][2]
    const html = new DOMParser().parseFromString(
      payload.rendering.sections[0].html,
      "text/html"
    )
    expect(html.querySelector('[data-id="retire"]')).toBeNull()
    expect(html.querySelector('[data-id="keep"]')?.className).toBe(
      "text-blue-600"
    )
    expect(html.querySelector('[data-id="new-image"]')).not.toBeNull()
    expect(payload.sectioning.sections[0].nodes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ nodeId: "retire", isPruned: true }),
        expect.objectContaining({
          nodeId: "new-text",
          text: "New source draft",
        }),
        expect.objectContaining({ nodeId: "new-image", role: "image" }),
      ])
    )
    expect(payload.rendering.sections[1]).toEqual(page.rendering!.sections[1])
    expect(payload.renderingInSync).toBe(false)
    expect(state.generate).not.toHaveBeenCalled()
    if (failFirst) {
      await screen.findByText("Conflict: saved version changed")
      fireEvent.click(screen.getByRole("button", { name: "Save", exact: true }))
      await waitFor(() => expect(state.save).toHaveBeenCalledTimes(2))
      expect(state.save.mock.calls[1][2]).toEqual(payload)
    }
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: "Save", exact: true })
      ).toBeNull()
    )
  }
)

// The section-only path and an already-absent element are distinct from the
// mixed floating-save regression above: neither may lose a queued style edit.
it.each([false, true])(
  "prune-only Save handles already absent HTML=%s",
  async (alreadyAbsent) => {
    const page = fixture()
    if (alreadyAbsent)
      page.rendering!.sections[0].html =
        page.rendering!.sections[0].html.replace(
          '<p data-id="retire">Exclude me</p>',
          ""
        )
    render(
      <FloatingSaveProvider>
        <StoryboardSectionDetail
          bookLabel="fixture"
          pageId="pg001"
          sectionIndex={0}
          page={page}
        />
      </FloatingSaveProvider>
    )
    act(() =>
      state.panel.onSectionChange({
        ...state.panel.section,
        nodes: state.panel.section.nodes.map((n) =>
          n.nodeId === "retire" ? { ...n, isPruned: true } : n
        ),
      })
    )
    if (alreadyAbsent)
      act(() => state.style.onClassesChange("keep", ["text-blue-600"]))
    fireEvent.click(screen.getByRole("button", { name: "Save", exact: true }))
    await waitFor(() => expect(state.save).toHaveBeenCalledTimes(1))
    const payload = state.save.mock.calls[0][2]
    const doc = new DOMParser().parseFromString(
      payload.rendering.sections[0].html,
      "text/html"
    )
    expect(doc.querySelector('[data-id="retire"]')).toBeNull()
    expect(doc.querySelector('[data-id="keep"]')?.textContent).toBe("Keep me")
    if (alreadyAbsent)
      expect(doc.querySelector('[data-id="keep"]')?.className).toBe(
        "text-blue-600"
      )
    expect(payload.rendering.sections[1]).toEqual(page.rendering!.sections[1])
    expect(state.generate).not.toHaveBeenCalled()
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: "Save", exact: true })
      ).toBeNull()
    )
  }
)

it("pruning a repeated image removes all local references and preserves the neighboring section", async () => {
  const page = fixture()
  page.rendering!.sections[1].html =
    '<section data-section-id="pg001_sec002"><img data-id="new-image">Shared neighbor</section>'
  render(
    <FloatingSaveProvider>
      <StoryboardSectionDetail
        bookLabel="fixture"
        pageId="pg001"
        sectionIndex={0}
        page={page}
      />
    </FloatingSaveProvider>
  )
  for (let count = 0; count < 2; count++) {
    act(() => state.panel.onAddImage())
    fireEvent.click(screen.getByText("Select fixture image"))
  }
  act(() =>
    state.panel.onSectionChange({
      ...state.panel.section,
      nodes: state.panel.section.nodes.map((n) =>
        n.nodeId === "new-image" ? { ...n, isPruned: true } : n
      ),
    })
  )
  fireEvent.click(screen.getByRole("button", { name: "Save", exact: true }))
  await waitFor(() => expect(state.save).toHaveBeenCalledTimes(1))
  const payload = state.save.mock.calls[0][2]
  const doc = new DOMParser().parseFromString(
    payload.rendering.sections[0].html,
    "text/html"
  )
  expect(payload.sectioning.sections[0].nodes).toContainEqual(
    expect.objectContaining({ nodeId: "new-image", isPruned: true })
  )
  expect(payload.rendering.sections[1]).toEqual(page.rendering!.sections[1])
  expect(doc.querySelectorAll('[data-id="new-image"]')).toHaveLength(0)
  expect(doc.querySelector('[data-id="keep"]')?.textContent).toBe("Keep me")
  expect(state.generate).not.toHaveBeenCalled()
  await waitFor(() =>
    expect(
      screen.queryByRole("button", { name: "Save", exact: true })
    ).toBeNull()
  )
})

it("source successor survives same-turn response before React commits state", async () => {
  let acknowledge!: (value: object) => void
  state.save.mockImplementationOnce(() => new Promise(resolve => { acknowledge = resolve }))
  render(<FloatingSaveProvider><StoryboardSectionDetail bookLabel="fixture" pageId="pg001" sectionIndex={0} page={fixture()} /><LeaveProbe /></FloatingSaveProvider>)
  act(() => state.style.onClassesChange("keep", ["text-blue-600"]))
  fireEvent.click(screen.getByRole("button", { name: "Save", exact: true }))
  await waitFor(() => expect(state.save).toHaveBeenCalledTimes(1))
  await act(async () => {
    state.panel.onSectionChange({ ...state.panel.section, nodes: state.panel.section.nodes.map(n => n.nodeId === "keep" ? { ...n, text: "Same-turn successor" } : n) })
    state.panel.onStructuralChange?.()
    acknowledge({})
    await new Promise(resolve => setTimeout(resolve, 450))
  })
  expect(state.panel.section.nodes).toContainEqual(expect.objectContaining({ nodeId: "keep", text: "Same-turn successor" }))
  expect(screen.getByRole("button", { name: "Save", exact: true })).toBeTruthy()
})

it("clears an image upload error when a retry succeeds, and shows the latest failure", async () => {
  state.upload
    .mockRejectedValueOnce(new Error("The image's dimensions could not be read."))
    .mockResolvedValueOnce({ imageId: "new-image", width: 40, height: 30 })
    .mockRejectedValueOnce(new Error("This image type is not supported."))
  render(<FloatingSaveProvider><StoryboardSectionDetail bookLabel="fixture" pageId="pg001" sectionIndex={0} page={fixture()} /></FloatingSaveProvider>)
  const upload = async () => {
    act(() => state.panel.onAddImage())
    await act(async () => { fireEvent.click(screen.getByText("Upload fixture image")) })
  }
  await upload()
  expect(screen.getByRole("alert").textContent).toBe("The image's dimensions could not be read.")
  await upload()
  expect(screen.queryByText("The image's dimensions could not be read.")).toBeNull()
  expect(state.panel.section.nodes).toContainEqual(expect.objectContaining({ nodeId: "new-image", role: "image" }))
  await upload()
  expect(screen.getByRole("alert").textContent).toBe("This image type is not supported.")
})

it("dismisses an image upload error from the error bar", async () => {
  state.upload.mockRejectedValueOnce(new Error("The image's dimensions could not be read."))
  render(<FloatingSaveProvider><StoryboardSectionDetail bookLabel="fixture" pageId="pg001" sectionIndex={0} page={fixture()} /></FloatingSaveProvider>)
  act(() => state.panel.onAddImage())
  await act(async () => { fireEvent.click(screen.getByText("Upload fixture image")) })
  fireEvent.click(within(screen.getByRole("alert")).getByRole("button", { name: "Dismiss" }))
  expect(screen.queryByRole("alert")).toBeNull()
})


it.each(["page-sectioning", "web-rendering"])("blocks iframe and inspector mutations during %s restore, retaining prior drafts after failure", async step => {
  state.headerSlot = document.body
  render(<FloatingSaveProvider><StoryboardSectionDetail bookLabel="fixture" pageId="pg001" sectionIndex={0} page={fixture()} /><LeaveProbe /></FloatingSaveProvider>)
  act(() => state.panel.onSectionChange({...state.panel.section, nodes: state.panel.section.nodes.map(node => node.nodeId === "keep" ? {...node, text: "Retained source draft"} : node)}))
  act(() => state.pickers[step].onRestoringChange(true))
  expect(state.frame.editable).toBe(false)
  act(() => {
    state.panel.onSectionChange({...state.panel.section, nodes: []})
    state.style.onClassesChange("keep", ["blocked-class"])
    state.frame.onTextChanged?.("keep", "Blocked iframe edit")
  })
  expect(state.panel.section.nodes.find(node => node.nodeId === "keep")?.text).toBe("Retained source draft")
  await act(async () => { await expect(leaveAction.saveAndStay()).rejects.toBeInstanceOf(Error) })
  act(() => state.pickers[step].onRestoringChange(false))
  expect(state.frame.editable).toBe(true)
  expect(leaveAction.canSave).toBe(true)
  await act(async () => {await leaveAction.saveAndStay()})
  expect(state.save).toHaveBeenCalledTimes(1)
  const payload = JSON.stringify(state.save.mock.calls[0])
  expect(payload).toContain("Retained source draft")
  expect(payload).not.toContain("blocked-class")
  expect(payload).not.toContain("Blocked iframe edit")
})

const savedStepper: EditableActivity = {
  kind: "open-ended", sectionType: "activity_open_ended_answer", enabled: true,
  title: {text: "Original stepper title"},
  steps: [{id: "step-1", prompt: {text: "Question"}, multiline: true}],
}
function activityPage(): PageDetail {
  const page = fixture()
  page.sectioningTree!.sections[0].sectionType = savedStepper.sectionType
  page.rendering!.sections[0].sectionType = savedStepper.sectionType
  return page
}

it.each([true, false])("waits for saved activity presentation before opening the editor (stepper=%s)", async enabled => {
  state.realActivityPanel = true
  state.editableQuery = {}
  const page = activityPage()
  const mounted = render(parentView(page))
  const edit = screen.getByRole("button", { name: "Edit activity" }) as HTMLButtonElement
  expect(edit.disabled).toBe(true)
  fireEvent.click(edit)
  expect(screen.getByTestId("classic-panel-host").getAttribute("data-open")).toBe("false")
  state.editableQuery = { data: { activities: { "0": { ...savedStepper, enabled } }, version: 1, paletteAccent: "#2563EB" } }
  mounted.rerender(parentView(page))
  const ready = screen.getByRole("button", { name: "Edit activity" }) as HTMLButtonElement
  expect(ready.disabled).toBe(false)
  fireEvent.click(ready)
  expect(screen.getByTestId(enabled ? "stepper-panel-host" : "classic-panel-host").getAttribute("data-open")).toBe("true")
  if (enabled) {
    fireEvent.change(screen.getByPlaceholderText("Title"), { target: { value: "Typed after the saved presentation loaded" } })
    expect((screen.getByPlaceholderText("Title") as HTMLInputElement).value).toBe("Typed after the saved presentation loaded")
    await waitFor(() => expect(screen.getByTestId("unsaved-activity").textContent).toBe("true"))
  }
  expect(state.activitySave).not.toHaveBeenCalled()
})
function UnsavedProbe() {
  return <output data-testid="unsaved-activity">{String(useHasUnsavedChanges())}</output>
}
const parentView = (page: PageDetail) => <FloatingSaveProvider>
  <StoryboardSectionDetail bookLabel="fixture" pageId="pg001" sectionIndex={0} page={page}/>
  <UnsavedProbe/>
</FloatingSaveProvider>

it("a saved disabled stepper opens only the classic editor", () => {
  state.realActivityPanel = true
  state.editableQuery = {data: {activities: {"0": {...savedStepper, enabled:false}}, version:1, paletteAccent:"#2563EB"}}
  render(parentView(activityPage()))
  fireEvent.click(screen.getByRole("button", {name:"Edit activity"}))
  expect(screen.getByTestId("classic-panel-host").getAttribute("data-open")).toBe("true")
  expect(screen.getByTestId("stepper-panel-host").getAttribute("data-open")).toBe("false")
  expect(screen.getByTestId("unsaved-activity").textContent).toBe("false")
})

it("a dirty stepper session stays the sole open editor after current output is reset", async () => {
  state.realActivityPanel = true
  state.editableQuery = {data: {activities: {"0":savedStepper}, version:1, paletteAccent:"#2563EB"}}
  const page = activityPage()
  const mounted = render(parentView(page))
  fireEvent.click(screen.getByRole("button", {name:"Edit activity"}))
  expect(screen.getByTestId("stepper-panel-host").getAttribute("data-open")).toBe("true")
  fireEvent.change(screen.getByPlaceholderText("Title"), {target:{value:"Retained dirty stepper"}})
  await waitFor(() => expect(screen.getByTestId("unsaved-activity").textContent).toBe("true"))
  state.editableQuery = {data: {activities:{}, version:2, paletteAccent:"#2563EB"}}
  mounted.rerender(parentView({...page, rendering:undefined, versions:{...page.versions, rendering:2}}))
  expect(screen.getByTestId("stepper-panel-host").getAttribute("data-open")).toBe("true")
  expect(screen.getByTestId("classic-panel-host").getAttribute("data-open")).toBe("false")
  expect((screen.getByPlaceholderText("Title") as HTMLInputElement).value).toBe("Retained dirty stepper")
  expect(screen.getByTestId("unsaved-activity").textContent).toBe("true")
  expect(state.activitySave).not.toHaveBeenCalled()
})

it.each(["style", "source"])("AI edit requires saving or discarding a %s draft before submitting", async kind => {
  const header = document.createElement("div"); document.body.appendChild(header); state.headerSlot = header
  state.aiEdit.mockResolvedValue({})
  state.save.mockImplementationOnce(async (_label, _page, body) => ({ rendering: body.rendering, renderingVersion: 2, sectioning: body.sectioning, sectioningVersion: 2 }))
  const page = fixture()
  render(<FloatingSaveProvider><StoryboardSectionDetail bookLabel="fixture" pageId="pg001" sectionIndex={0} page={page} /><LeaveProbe /></FloatingSaveProvider>)
  try {
    const instruction = screen.getByPlaceholderText("Ask AI to edit...") as HTMLInputElement
    fireEvent.change(instruction, { target: { value: "Make this clearer" } })
    act(() => {
      if (kind === "style") state.style.onClassesChange("keep", ["text-blue-600"])
      else state.panel.onSectionChange({ ...state.panel.section, backgroundColor: "blue" })
    })
    fireEvent.keyDown(instruction, { key: "Enter" })
    expect(state.aiEdit).not.toHaveBeenCalled()
    expect(instruction.disabled).toBe(true)
    expect(instruction.value).toBe("Make this clearer")
    expect(state.save).not.toHaveBeenCalled()
    await act(async () => { await leaveAction.saveAndStay() })
    await waitFor(() => expect(instruction.disabled).toBe(false))
    fireEvent.keyDown(instruction, { key: "Enter" })
    await waitFor(() => expect(state.aiEdit).toHaveBeenCalledOnce())
    expect(state.aiEdit.mock.calls[0][3]).toBe("Make this clearer")
    expect(state.aiEdit.mock.calls[0].slice(6)).toEqual([2, 2])
    if (kind === "style") expect(state.aiEdit.mock.calls[0][5]).toContain("text-blue-600")
  } finally { header.remove() }
})

it("AI edit from a clean page retains its instruction after a concurrent version refusal", async () => {
  const header = document.createElement("div"); document.body.appendChild(header); state.headerSlot = header
  state.aiEdit.mockRejectedValueOnce(new Error("Content changed"))
  render(<FloatingSaveProvider><StoryboardSectionDetail bookLabel="fixture" pageId="pg001" sectionIndex={0} page={fixture()} /></FloatingSaveProvider>)
  try {
    const instruction = screen.getByPlaceholderText("Ask AI to edit...") as HTMLInputElement
    fireEvent.change(instruction, { target: { value: "Make this clearer" } })
    fireEvent.keyDown(instruction, { key: "Enter" })
    await waitFor(() => expect(state.aiEdit).toHaveBeenCalledOnce())
    expect(state.aiEdit.mock.calls[0].slice(6)).toEqual([1, 1])
    await waitFor(() => expect(instruction.value).toBe("Make this clearer"))
    expect(state.save).not.toHaveBeenCalled()
  } finally { header.remove() }
})

it.each(["Back to classic activity", "Rebuild from page"])("clears only the confirmed draft after successful %s", async action => {
  state.realActivityPanel = true
  state.editableQuery = { data: { activities: { "0": savedStepper }, version: 1, paletteAccent: "#2563EB" } }
  const page = activityPage(), mounted = render(parentView(page))
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(true)
  try {
    fireEvent.click(screen.getByRole("button", { name: "Edit activity" }))
    fireEvent.change(screen.getByPlaceholderText("Title"), { target: { value: "Discard this confirmed draft" } })
    await waitFor(() => expect(screen.getByTestId("unsaved-activity").textContent).toBe("true"))
    fireEvent.click(screen.getByRole("button", { name: action }))
    const mutation = action === "Rebuild from page" ? state.convert : state.presentation
    expect(mutation).toHaveBeenCalledTimes(1)
    const next = { ...savedStepper, enabled: action !== "Back to classic activity", title: { text: "New saved activity" } }
    state.editableQuery = { data: { activities: { "0": next }, version: 2, paletteAccent: "#2563EB" } }
    await act(async () => { mounted.rerender(parentView(page)); mutation.mock.calls[0][1].onSuccess?.({ warnings: [] }) })
    await waitFor(() => expect(screen.getByTestId("unsaved-activity").textContent).toBe("false"))
    if (action === "Rebuild from page") expect((screen.getByPlaceholderText("Title") as HTMLInputElement).value).toBe("New saved activity")
    expect(state.activitySave).not.toHaveBeenCalled()
  } finally { confirm.mockRestore() }
})

it.each(["cancel", "failure", "successor"])("retains an activity draft on replacement %s", async outcome => {
  state.realActivityPanel = true
  state.editableQuery = { data: { activities: { "0": savedStepper }, version: 1, paletteAccent: "#2563EB" } }
  const page = activityPage(), mounted = render(parentView(page))
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(outcome !== "cancel")
  try {
    fireEvent.click(screen.getByRole("button", { name: "Edit activity" }))
    fireEvent.change(screen.getByPlaceholderText("Title"), { target: { value: "Keep my draft" } })
    fireEvent.click(screen.getByRole("button", { name: "Rebuild from page" }))
    if (outcome === "cancel") expect(state.convert).not.toHaveBeenCalled()
    else if (outcome === "failure") await act(async () => state.convert.mock.calls[0][1].onError(new Error("Conversion failed")))
    else {
      fireEvent.change(screen.getByPlaceholderText("Title"), { target: { value: "Successor after confirmation" } })
      state.editableQuery = { data: { activities: { "0": { ...savedStepper, title: { text: "Rebuilt" } } }, version: 2, paletteAccent: "#2563EB" } }
      await act(async () => { mounted.rerender(parentView(page)); state.convert.mock.calls[0][1].onSuccess({ warnings: [] }) })
    }
    expect((screen.getByPlaceholderText("Title") as HTMLInputElement).value).toBe(outcome === "successor" ? "Successor after confirmation" : "Keep my draft")
    await waitFor(() => expect(screen.getByTestId("unsaved-activity").textContent).toBe("true"))
  } finally { confirm.mockRestore() }
})

it("does not open another book's stepper when an earlier rebuild completes", async () => {
  state.realActivityPanel = true
  state.editableQuery = { data: { activities: { "0": savedStepper }, version: 1, paletteAccent: "#2563EB" } }
  const page = activityPage(), mounted = render(parentView(page))
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(true)
  try {
    fireEvent.click(screen.getByRole("button", { name: "Rebuild from page" }))
    state.editableQuery = { data: { activities: { "0": { ...savedStepper, enabled: false } }, version: 1, paletteAccent: "#2563EB" } }
    mounted.rerender(<FloatingSaveProvider><StoryboardSectionDetail bookLabel="another-book" pageId="pg001" sectionIndex={0} page={page}/><UnsavedProbe/></FloatingSaveProvider>)
    fireEvent.click(screen.getByRole("button", { name: "Edit activity" }))
    await act(async () => state.convert.mock.calls[0][1].onSuccess({ warnings: [] }))
    expect(screen.getByTestId("classic-panel-host").getAttribute("data-open")).toBe("true")
    expect(screen.getByTestId("stepper-panel-host").getAttribute("data-open")).toBe("false")
  } finally { confirm.mockRestore() }
})

it.each([[false, 7], [true, 7], [false, 1], [true, 1]] as const)("uses acknowledged canonical edits before refetch and accepts a fresh query (source=%s, next version=%s)", async (sourceEdit, nextVersion) => {
  const page = fixture()
  let finishRefetch!: () => void
  state.invalidate.mockImplementationOnce(() => new Promise<void>(resolve => { finishRefetch = resolve }))
  state.save.mockImplementationOnce(async (_book, _page, payload) => ({ sectioningVersion: sourceEdit ? 2 : 1, renderingVersion: sourceEdit ? 1 : 2,
    sectioning: { ...(payload.sectioning ?? page.sectioningTree), source: "manual" },
    rendering: { ...(payload.rendering ?? page.rendering), sections: (payload.rendering ?? page.rendering).sections.map((section: object) => ({ ...section, reasoning: "Canonical saved reasoning" })) },
  }))
  const view = (shown = page) => <FloatingSaveProvider><StoryboardSectionDetail bookLabel="fixture" pageId="pg001" sectionIndex={0} page={shown}/><LeaveProbe/></FloatingSaveProvider>
  const mounted = render(view())
  if (sourceEdit) act(() => state.panel.onSectionChange({ ...state.panel.section, nodes: state.panel.section.nodes.map(node => node.nodeId === "keep" ? { ...node, text: "First saved text" } : node) }))
  else act(() => state.style.onClassesChange("keep", ["text-red-600"]))
  let first!: Promise<unknown>
  await act(async () => { first = leaveAction.saveAndStay().catch(error => error); await Promise.resolve() })
  await waitFor(() => expect(state.invalidate).toHaveBeenCalled())
  // The acknowledgement landed, but GET remains delayed and props still carry v1.
  if (sourceEdit) act(() => state.panel.onSectionChange({ ...state.panel.section, nodes: state.panel.section.nodes.map(node => node.nodeId === "retire" ? { ...node, text: "Second edit" } : node) }))
  else act(() => state.style.onClassesChange("retire", ["font-bold"]))
  await act(async () => { finishRefetch(); await first })
  await act(async () => { await leaveAction.saveAndStay() })
  expect(state.save).toHaveBeenCalledTimes(2)
  const second = state.save.mock.calls[1][2]
  if (sourceEdit) {
    expect(second.baseVersion).toBe(2)
    expect(second.sectioning.source).toBe("manual")
    expect(second.sectioning.sections[0].nodes.map((node: { text: string }) => node.text)).toEqual(["First saved text", "Second edit"])
  } else {
    expect(second.renderingBaseVersion).toBe(2)
    expect(second.rendering.sections[0].reasoning).toBe("Canonical saved reasoning")
    expect(second.rendering.sections[0].html).toContain("text-red-600")
    expect(second.rendering.sections[0].html).toContain("font-bold")
  }
  const fresh = structuredClone(page)
  fresh.versions = { ...fresh.versions, sectioning: nextVersion, rendering: nextVersion }
  mounted.rerender(view(fresh))
  if (sourceEdit) act(() => state.panel.onSectionChange({ ...state.panel.section, nodes: state.panel.section.nodes.map(node => node.nodeId === "retire" ? { ...node, text: "Edit from fresh query" } : node) }))
  else act(() => state.style.onClassesChange("retire", ["font-light"]))
  await act(async () => { await leaveAction.saveAndStay() })
  const third = state.save.mock.calls[2][2]
  expect(sourceEdit ? third.baseVersion : third.renderingBaseVersion).toBe(nextVersion)
})


it.each([[false, 7], [true, 7], [false, 1], [true, 1]] as const)("reconciles actual QueryClient receipts, cancelled reads and successor guards (source=%s, restore=%s)", async (sourceEdit, restoredVersion) => {
  state.realQuery = true
  const initial = fixture()
  let server = initial
  const key = ["books", "fixture", "pages", "pg001"]
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
  const reads: { resolve: (page: PageDetail) => void; signal: AbortSignal }[] = []
  let readCount = 0
  function ConnectedEditor() {
    const query = useQuery({ queryKey: key, initialData: initial, queryFn: ({ signal }) => {
      if (readCount++ < 2) return new Promise<PageDetail>(resolve => reads.push({ resolve, signal }))
      return Promise.resolve(server)
    } })
    return <FloatingSaveProvider><StoryboardSectionDetail bookLabel="fixture" pageId="pg001" sectionIndex={0} page={query.data}/><LeaveProbe/></FloatingSaveProvider>
  }
  let releaseAck!: () => void
  const ack = new Promise<void>(resolve => { releaseAck = resolve })
  state.save.mockImplementation(async (_book, _page, payload) => {
    const saved: StoryboardSaveResult = {
      ...(payload.sectioning ? { sectioningVersion: (server.versions.sectioning ?? 0) + 1, sectioning: { ...payload.sectioning, source: "manual" } } : {}),
      ...(payload.rendering ? { renderingVersion: (server.versions.rendering ?? 0) + 1, rendering: { ...payload.rendering, sections: payload.rendering.sections.map((section: object) => ({ ...section, reasoning: "Canonical response" })) } } : {}),
    }
    server = applyStoryboardSave(server, saved)
    if (state.save.mock.calls.length === 1) await ack
    return saved
  })
  const mounted = render(<QueryClientProvider client={client}><ConnectedEditor/></QueryClientProvider>)
  const edit = (id: string, value: string) => act(() => {
    if (sourceEdit) state.panel.onSectionChange({ ...state.panel.section, nodes: state.panel.section.nodes.map(node => node.nodeId === id ? { ...node, text: value } : node) })
    else state.style.onClassesChange(id, [value])
  })
  try {
    // An older GET is still in flight when the write acknowledgement arrives.
    void client.refetchQueries({ queryKey: key, exact: true })
    await waitFor(() => expect(reads).toHaveLength(1))
    edit("keep", sourceEdit ? "First saved text" : "text-red-600")
    let first!: Promise<unknown>
    await act(async () => { first = leaveAction.saveAndStay().catch(error => error); await Promise.resolve() })
    await waitFor(() => expect(state.save).toHaveBeenCalledTimes(1))
    edit("retire", sourceEdit ? "Successor before acknowledgement" : "font-bold")
    await act(async () => { releaseAck(); await Promise.resolve() })
    await waitFor(() => expect(reads).toHaveLength(2))
    expect(reads[0].signal.aborted).toBe(true)
    const acknowledged = client.getQueryData<PageDetail>(key)!
    expect(sourceEdit ? acknowledged.versions.sectioning : acknowledged.versions.rendering).toBe(2)
    await act(async () => { reads[0].resolve(initial); await Promise.resolve() })
    expect(client.getQueryData<PageDetail>(key)).toBe(acknowledged)
    await act(async () => { reads[1].resolve(server); expect(await first).toEqual(new Error("Newer edits are still unsaved. Save them before leaving.")) })
    expect(leaveAction.canSave).toBe(true)
    await act(async () => { await leaveAction.saveAndStay() })
    const second = state.save.mock.calls[1][2]
    expect(sourceEdit ? second.baseVersion : second.renderingBaseVersion).toBe(2)
    if (sourceEdit) {
      expect(second.sectioning.source).toBe("manual")
      expect(second.sectioning.sections[0].nodes.map((node: { text: string }) => node.text)).toEqual(["First saved text", "Successor before acknowledgement"])
    } else {
      expect(second.rendering.sections[0].reasoning).toBe("Canonical response")
      expect(second.rendering.sections[0].html).toContain("text-red-600")
      expect(second.rendering.sections[0].html).toContain("font-bold")
    }
    // A fresh query can legitimately restore an older version; cached receipt
    // guards must clear after the actual observer receives that new snapshot.
    server = { ...structuredClone(initial), versions: { sectioning: restoredVersion, rendering: restoredVersion } }
    await act(async () => { client.setQueryData(key, server); await new Promise(resolve => setTimeout(resolve, 0)) })
    edit("retire", sourceEdit ? "Edit after restore" : "font-light")
    await act(async () => { await leaveAction.saveAndStay() })
    const third = state.save.mock.calls[2][2]
    expect(sourceEdit ? third.baseVersion : third.renderingBaseVersion).toBe(restoredVersion)
  } finally { mounted.unmount(); client.clear() }
})
