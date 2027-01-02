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
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { i18n } from "@lingui/core"
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query"
import { applyStoryboardSave } from "./use-storyboard-save-receipt"
import type { StoryboardSaveResult } from "@adt/types"
import { StoryboardConsent, StoryboardRevertStatus, StoryboardVersionEntry } from "@adt/types"
import type { EditableActivity } from "@adt/types"
import type { PageDetail } from "@/api/client"
import { ApiError } from "@/api/client"
import type { SectionEditPanel } from "./SectionEditPanel"
import type { StyleEditorPanel } from "./style-editor"

const state = vi.hoisted(() => ({
  editableQuery: {} as { data?: { activities: Record<string, EditableActivity>; version: number; paletteAccent: string } },
  realActivityPanel: false,
  activeConfig: {} as { data?: { merged: { layout_type?: string } } },
  realSectionPanel: false,
  protection: vi.fn(),
  merge: vi.fn(), mergeCross: vi.fn(), generateBatch: vi.fn(), page: vi.fn(),
  realQuery: false,
  tasks: [] as Array<{ taskId: string; kind: string; status: string; pageId?: string; error?: string }>,
  activitySave: vi.fn().mockResolvedValue({ version: 3 }),
  presentation: vi.fn(),
  convert: vi.fn(),
  headerSlot: null as HTMLElement | null,
  pickers: {} as Record<string, {onRestoringChange: (busy: boolean) => void; onRestored: () => void; onDiscard: () => void; dirty: boolean}>,
  // Opt-in: render the actual web-rendering VersionPicker (new cases only).
  realVersionPicker: false,
  history: vi.fn(),
  revertStatus: vi.fn(),
  restore: vi.fn(),
  frame: {} as {html?: string; editable: boolean; onTextChanged?: (dataId: string, text: string, html?: string) => void; onSelectElement?: (dataId: string, rect: DOMRect, tagName?: string) => void},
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
    // Only the actual VersionPicker reads this (message descriptors from `msg`).
    i18n: { locale: "en", _: (d: { id?: string; message?: string }) => d.message ?? d.id ?? "" },
  }),
}))
vi.mock("@lingui/core/macro", () => ({
  msg: (s: TemplateStringsArray) => ({ id: s.join("") }),
}))
vi.mock("@/api/client", () => ({
  BASE_URL: "/api",
  ApiError: class ApiError extends Error {
    constructor(message: string, readonly status: number, readonly code: string | null = null) { super(message) }
  },
  api: { getVersionHistory: state.history, getStoryboardRevertStatus: state.revertStatus, restoreVersion: state.restore, getPage: state.page, mergeSection: state.merge, mergeSectionCrossPage: state.mergeCross, reRenderPages: state.generateBatch, getStepStatus: state.protection, prepareStoryboardContext: async (...args: unknown[]) => (await state.protection(...args)).storyboardProtection, getActiveConfig: async () => ({}), saveStoryboard: state.save, cloneSection: state.clone, reRenderPage: state.generate, aiEditSection: state.aiEdit, uploadNewImage: state.upload },
}))
vi.mock("@tanstack/react-query", async importOriginal => {
  const actual = await importOriginal<typeof import("@tanstack/react-query")>()
  return { ...actual,
    useQuery: (...args: Parameters<typeof actual.useQuery>) => // The actual VersionPicker keeps its history in the query cache.
      state.realQuery || (state.realVersionPicker && (args[0].queryKey as unknown[] | undefined)?.[2] === "versions") ? actual.useQuery(...args) : {},
    useQueryClient: () => state.realQuery ? actual.useQueryClient() : { invalidateQueries: state.invalidate, cancelQueries: state.cancel, setQueryData: state.setQueryData },
  }
})
vi.mock("@/hooks/use-api-key", () => ({
  useApiKey: () => ({}),
  useBookStructuredTextAvailability: () => true,
  useBookAgentAvailability: () => false,
}))
vi.mock("@/hooks/use-debug", () => ({ useActiveConfig: () => state.activeConfig }))
vi.mock("@/hooks/use-pages", () => ({ usePage: () => ({}) }))
vi.mock("@/hooks/use-book-tasks", () => ({
  useBookTasks: () => ({ tasks: state.tasks }),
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
vi.mock("./SectionEditPanel", async importOriginal => {
  const actual = await importOriginal<typeof import("./SectionEditPanel")>()
  return ({
  SectionEditPanel: (props: ComponentProps<typeof SectionEditPanel>) => {
    state.panel = props
    return state.realSectionPanel ? <actual.SectionEditPanel {...props} /> : props.versionPickerNode
  },
})})
vi.mock("./style-editor", () => ({
  StyleEditorPanel: (props: ComponentProps<typeof StyleEditorPanel>) => {
    state.style = props
    return null
  },
}))
vi.mock("./BookPreviewFrame", async () => {
  const { forwardRef, useImperativeHandle } = await import("react")
  return {
    BookPreviewFrame: forwardRef((props: { html: string; editable: boolean; onTextChanged?: (dataId: string, text: string, html?: string) => void }, ref) => {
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
          resetContent() {},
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
vi.mock("@/components/pipeline/components/VersionPicker", async () => {
  const actual = await vi.importActual<typeof import("@/components/pipeline/components/VersionPicker")>("@/components/pipeline/components/VersionPicker")
  return { VersionPicker: (props: ComponentProps<typeof actual.VersionPicker>) => {
    if (props.onRestoringChange && props.onRestored) {
      state.pickers[props.step] = {
        onRestoringChange: props.onRestoringChange, onRestored: props.onRestored,
        onDiscard: props.onDiscard, dirty: props.dirty,
      }
    }
    return state.realVersionPicker && props.step === "web-rendering" ? <actual.VersionPicker {...props} /> : null
  } }
})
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
// #1206 fixed-owner cases: the note's link needs a router, which this harness has not.
vi.mock("./FixedLayoutSectioningNote", () => ({ FixedLayoutSectioningNote: ({ pageId }: { pageId: string }) => <p data-testid="fixed-sectioning-note">{`Sectioning ${pageId}`}</p> }))
vi.mock("./EditableActivityPanel", async (original) => {
  const actual = await original<typeof import("./EditableActivityPanel")>()
  return { EditableActivityPanel: (props: ComponentProps<typeof actual.EditableActivityPanel>) => state.realActivityPanel
    ? <div data-testid="stepper-panel-host" data-open={String(props.open)}><actual.EditableActivityPanel {...props} /></div>
    : null }
})
vi.mock("./ClassicActivityPanel", () => ({ ClassicActivityPanel: ({ open, onRegenerate, canRegenerate }: { open: boolean; onRegenerate: () => void; canRegenerate: boolean }) => <div data-testid="classic-panel-host" data-open={String(open)}>{open && <button disabled={!canRegenerate} onClick={onRegenerate}>Regenerate</button>}</div> }))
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
import { reconstructHtmlWithEdit } from "./iframe-html"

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
  state.tasks = []; state.editableQuery = {}; state.activeConfig = {}; state.realSectionPanel = false; state.protection.mockReset(); state.merge.mockReset(); state.mergeCross.mockReset(); state.generateBatch.mockReset(); state.page.mockReset(); state.realActivityPanel = false; state.realQuery = false; state.realVersionPicker = false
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

it.each([undefined, "Make this shorter"])("SB-AC-6.3; SB-AC-6.4: Classic Regenerate uses the existing box and sends typed text only as explicit intent (%s)", async instruction => {
  state.realQuery = true
  state.editableQuery = { data: { activities: { "0": { ...savedStepper, enabled: false } }, version: 1, paletteAccent: "#2563EB" } }
  const page = activityPage()
  const protection = { inputReceipt: "a".repeat(64), configurationReceipt: "b".repeat(64), targetLayout: "reflowable", layoutSwitch: false, workCount: 0,
    pages: [{ pageId: "pg001", pageNumber: 1, exists: true, classification: "manual", renderingVersion: 1, sourceVersion: 1, treeVersion: 0, activityVersion: 0, sectionIds: ["pg001_sec001"], receipt: "c".repeat(64), contentReceipt: "d".repeat(64) }] }
  state.protection.mockResolvedValue({ storyboardProtection: protection })
  state.generate.mockResolvedValue({ taskId: "render" })
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  try {
    render(<QueryClientProvider client={client}><FloatingSaveProvider><StoryboardSectionDetail bookLabel="fixture" pageId="pg001" sectionIndex={0} page={page} /></FloatingSaveProvider></QueryClientProvider>)
    fireEvent.click(screen.getByRole("button", { name: "Edit activity" }))
    fireEvent.click(screen.getByRole("button", { name: "Regenerate" }))
    await waitFor(() => expect(state.panel.replacementReady).toBe(true))
    expect(state.panel.storyboardClassification).toBe("manual")
    expect(state.generate).not.toHaveBeenCalled()
    expect(screen.queryByRole("dialog")).toBeNull()
    await act(async () => { await state.panel.onRerender(instruction) })
    expect(state.protection).toHaveBeenCalledWith("fixture", expect.objectContaining({
      kind: "targeted", request: { pageId: "pg001", sectionIds: ["pg001_sec001"], origin: { kind: "section-rerender", scope: "section", userInstruction: instruction, automaticInstruction: undefined } },
      priorConsent: expect.objectContaining({ pages: protection.pages }),
    }), expect.any(AbortSignal))
    expect(state.generate).toHaveBeenCalledWith("fixture", "pg001", undefined, 0, undefined, expect.objectContaining({ origin: { kind: "section-rerender", scope: "section", userInstruction: instruction, automaticInstruction: undefined }, targetSectionId: "pg001_sec001", consent: expect.objectContaining({ action: "section", pages: protection.pages }) }))
  } finally { cleanup(); client.clear() }
})

it.each(["preparation", "submission"])("keeps typed section instructions when %s refuses stale consent", async boundary => {
  state.realQuery = true
  state.realSectionPanel = true
  state.editableQuery = { data: { activities: { "0": { ...savedStepper, enabled: false } }, version: 1, paletteAccent: "#2563EB" } }
  const page = activityPage()
  const protection = { inputReceipt: "a".repeat(64), configurationReceipt: "b".repeat(64), targetLayout: "reflowable", layoutSwitch: false, workCount: 0,
    pages: [{ pageId: "pg001", pageNumber: 1, exists: true, classification: "manual", renderingVersion: 1, sourceVersion: 1, treeVersion: 0, activityVersion: 0, sectionIds: ["pg001_sec001"], receipt: "c".repeat(64), contentReceipt: "d".repeat(64) }] }
  state.protection.mockResolvedValue({ storyboardProtection: protection })
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  try {
    render(<QueryClientProvider client={client}><FloatingSaveProvider><StoryboardSectionDetail bookLabel="fixture" pageId="pg001" sectionIndex={0} page={page} /></FloatingSaveProvider></QueryClientProvider>)
    fireEvent.click(screen.getByRole("button", { name: "Edit activity" }))
    fireEvent.click(screen.getByRole("button", { name: "Regenerate" }))
    await waitFor(() => expect(state.panel.replacementReady).toBe(true))
    const instruction = "  Keep this carefully typed instruction  "
    fireEvent.change(screen.getByPlaceholderText("Optional instructions for the LLM..."), { target: { value: instruction } })
    const refusal = Object.assign(new Error("Settings changed; review again"), { status: 409 })
    if (boundary === "preparation") state.protection.mockRejectedValueOnce(refusal)
    else state.generate.mockRejectedValueOnce(refusal)
    fireEvent.click(screen.getByRole("button", { name: "Re-render" }))
    await screen.findByText("Settings changed; review again")
    expect((screen.getByPlaceholderText("Optional instructions for the LLM...") as HTMLTextAreaElement).value).toBe(instruction)
    expect((screen.getByRole("button", { name: "Re-render" }) as HTMLButtonElement).disabled).toBe(false)
    expect(state.generate).toHaveBeenCalledTimes(boundary === "preparation" ? 0 : 1)
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
    expect(screen.queryByPlaceholderText("Optional instructions for the LLM...")).toBeNull()
  } finally { cleanup(); client.clear() }
})

it.each(["accepted", "refused"])("does not close or overwrite a reopened section box after late %s submission", async outcome => {
  state.realQuery = true; state.realSectionPanel = true
  state.editableQuery = { data: { activities: { "0": { ...savedStepper, enabled: false } }, version: 1, paletteAccent: "#2563EB" } }
  const page = activityPage()
  const protection = { inputReceipt: "a".repeat(64), targetLayout: "reflowable", layoutSwitch: false, workCount: 0,
    configurationReceipt: "b".repeat(64), pages: [{ pageNumber: 1, treeVersion: 0, activityVersion: 0, receipt: "c".repeat(64), contentReceipt: "d".repeat(64), pageId: "pg001", exists: true, classification: "manual", renderingVersion: 1, sourceVersion: 1, sectionIds: ["pg001_sec001"] }] }
  state.protection.mockResolvedValue({ storyboardProtection: protection })
  let accept!: (value: { taskId: string }) => void, refuse!: (error: Error) => void
  state.generate.mockReturnValueOnce(new Promise((resolve, reject) => { accept = resolve; refuse = reject }))
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  try {
    render(<QueryClientProvider client={client}><FloatingSaveProvider><StoryboardSectionDetail bookLabel="fixture" pageId="pg001" sectionIndex={0} page={page} /></FloatingSaveProvider></QueryClientProvider>)
    fireEvent.click(screen.getByRole("button", { name: "Edit activity" }))
    fireEvent.click(screen.getByRole("button", { name: "Regenerate" }))
    await waitFor(() => expect(state.panel.replacementReady).toBe(true))
    fireEvent.click(screen.getByRole("button", { name: "Re-render" }))
    await waitFor(() => expect(state.generate).toHaveBeenCalledTimes(1))
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
    fireEvent.click(screen.getByTitle("Re-render this section"))
    const text = await screen.findByPlaceholderText("Optional instructions for the LLM...")
    fireEvent.change(text, { target: { value: "New instruction after reopening" } })
    await act(async () => { if (outcome === "accepted") accept({ taskId: "old-task" }); else refuse(new Error("Old submission refused")) })
    expect((screen.getByPlaceholderText("Optional instructions for the LLM...") as HTMLTextAreaElement).value).toBe("New instruction after reopening")
    expect(screen.queryByText("Old submission refused")).toBeNull()
    expect(state.generate).toHaveBeenCalledTimes(1)
  } finally { cleanup(); client.clear() }
})

it.each(["x", "toggle", "escape", "outside"].flatMap(close => ["accepted", "refused"].map(outcome => ({ close, outcome }))))("keeps the panel open after $close closes the old box and submission is $outcome", async ({ close, outcome }) => {
  state.realQuery = true; state.realSectionPanel = true
  state.headerSlot = document.createElement("div"); document.body.appendChild(state.headerSlot)
  state.editableQuery = { data: { activities: { "0": { ...savedStepper, enabled: false } }, version: 1, paletteAccent: "#2563EB" } }
  const page = activityPage()
  state.protection.mockResolvedValue({ storyboardProtection: { inputReceipt: "a".repeat(64), targetLayout: "reflowable", layoutSwitch: false, workCount: 0,
    configurationReceipt: "b".repeat(64), pages: [{ pageNumber: 1, treeVersion: 0, activityVersion: 0, receipt: "c".repeat(64), contentReceipt: "d".repeat(64), pageId: "pg001", exists: true, classification: "manual", renderingVersion: 1, sourceVersion: 1, sectionIds: ["pg001_sec001"] }] } })
  let accept!: (value: { taskId: string }) => void, refuse!: (error: Error) => void
  state.generate.mockReturnValueOnce(new Promise((resolve, reject) => { accept = resolve; refuse = reject }))
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  try {
    render(<QueryClientProvider client={client}><FloatingSaveProvider><StoryboardSectionDetail bookLabel="fixture" pageId="pg001" sectionIndex={0} page={page} /></FloatingSaveProvider></QueryClientProvider>)
    fireEvent.click(screen.getByRole("button", { name: "Edit activity" }))
    fireEvent.click(screen.getByRole("button", { name: "Regenerate" }))
    await waitFor(() => expect(state.panel.replacementReady).toBe(true))
    fireEvent.click(screen.getByRole("button", { name: "Re-render" }))
    await waitFor(() => expect(state.generate).toHaveBeenCalledTimes(1))
    if (close === "x") {
      const x = screen.getAllByRole("button").find(button => button.querySelector("svg.lucide-x"))
      expect(x).toBeDefined(); fireEvent.click(x!)
    } else if (close === "toggle") fireEvent.click(screen.getByTitle("Close edit panel"))
    else if (close === "escape") fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" })
    else { fireEvent.pointerDown(document.body, { button: 0, pointerType: "mouse" }); fireEvent.click(document.body) }
    await waitFor(() => expect(state.panel.rerenderBoxOpen).toBe(false))
    if (close === "x" || close === "toggle") fireEvent.click(screen.getByTitle("Open edit panel"))
    expect(state.panel.open).toBe(true)
    await act(async () => { if (outcome === "accepted") accept({ taskId: "old-task" }); else refuse(new Error("Old closed-panel submission refused")) })
    expect(screen.getByTitle("Close edit panel")).toBeTruthy()
    expect(state.panel.open).toBe(true)
    expect(screen.queryByText("Old closed-panel submission refused")).toBeNull()
    expect(state.generate).toHaveBeenCalledTimes(1)
  } finally { cleanup(); client.clear(); state.headerSlot?.remove() }
})

it.each([true, false])("same-page merge forwards only its stable continuation (valid=%s)", async valid => {
  state.realQuery = true
  const page = fixture()
  page.sectioningTree!.sections.push({ ...page.sectioningTree!.sections[0], sectionId: "pg001_sec002" })
  page.rendering!.sections[1].sectionType = "text"
  const protection = { pageId: "pg001", pageNumber: 1, exists: true, classification: "manual" as const, sourceVersion: 1, renderingVersion: 1, treeVersion: 0, activityVersion: 0, sectionIds: ["pg001_sec001", "pg001_sec002"], receipt: "a".repeat(64), contentReceipt: "b".repeat(64) }
  state.protection.mockResolvedValue({ storyboardProtection: { targetLayout: "reflowable", layoutSwitch: false, inputReceipt: "c".repeat(64), configurationReceipt: "d".repeat(64), pages: [protection], workCount: 0 } })
  const continuation = { pageId: "pg001", origin: { kind: "merge-render", scope: "section" }, sectionIds: ["pg001_sec001"], consent: { action: "merge-render", inputReceipt: "e".repeat(64), operationId: "00000000-0000-4000-8000-000000000001", pages: [{ ...protection, sourceVersion: 2, renderingVersion: 2, sectionIds: ["pg001_sec001"] }], sectionIds: ["pg001_sec001"] } }
  state.merge.mockResolvedValue({ mergedSectionIndex: 0, sectioningVersion: 2, renderingVersion: 2, continuations: valid ? [continuation] : [] })
  state.generate.mockResolvedValue({ taskId: "merged" })
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  try {
    render(<QueryClientProvider client={client}><FloatingSaveProvider><StoryboardSectionDetail bookLabel="fixture" pageId="pg001" sectionIndex={0} page={page} /></FloatingSaveProvider></QueryClientProvider>)
    await act(async () => { await state.panel.onMergeSection("next") })
    fireEvent.click(screen.getByRole("button", { name: "Continue" }))
    await waitFor(() => expect(state.merge).toHaveBeenCalledTimes(1))
    expect(state.merge.mock.calls[0][6]).toMatchObject({ action: "merge", inputReceipt: "c".repeat(64), pages: [protection], sectionIds: ["pg001_sec001", "pg001_sec002"] })
    if (valid) {
      await waitFor(() => expect(state.generate).toHaveBeenCalledTimes(1))
      const args = state.generate.mock.calls[0]
      expect(args.slice(0, 2)).toEqual(["fixture", continuation.pageId])
      expect(args[3]).toBe(0); expect(args[4]).toBeUndefined()
      expect(args[5]).toEqual({ origin: continuation.origin, consent: continuation.consent, targetSectionId: "pg001_sec001" })
      expect(args[5].origin).toBe(continuation.origin); expect(args[5].consent).toBe(continuation.consent)
    } else {
      await screen.findByText("The merge was saved, but rendering could not start. Previous versions stay in history.")
      expect(state.generate).not.toHaveBeenCalled()
    }
  } finally { cleanup(); client.clear() }
})

it.each([true, false])("cross-page merge forwards matching operation-bound requests unchanged (valid=%s)", async valid => {
  state.realQuery = true
  const page = fixture()
  const neighbor = { ...fixture(), pageId: "pg002", pageNumber: 2, sectioningTree: { ...page.sectioningTree!, sections: [{ ...page.sectioningTree!.sections[0], sectionId: "pg002_sec001" }] }, rendering: { sections: [{ ...page.rendering!.sections[0], sectionId: "pg002_sec001" }] } }
  state.page.mockResolvedValue(neighbor)
  const pages = [page, neighbor].map(p => ({ pageId: p.pageId, pageNumber: p.pageNumber, exists: true, classification: "manual" as const, sourceVersion: 1, renderingVersion: 1, treeVersion: 0, activityVersion: 0, sectionIds: p.sectioningTree!.sections.map(s => s.sectionId), receipt: "a".repeat(64), contentReceipt: "b".repeat(64) }))
  state.protection.mockResolvedValue({ storyboardProtection: { targetLayout: "reflowable", layoutSwitch: false, inputReceipt: "c".repeat(64), configurationReceipt: "d".repeat(64), pages, workCount: 0 } })
  const continuations = pages.map((p, i) => ({ pageId: p.pageId, origin: { kind: "merge-render", scope: "page" }, sectionIds: [], consent: { action: "merge-render", inputReceipt: "e".repeat(64), operationId: !valid && i === 1 ? "00000000-0000-4000-8000-000000000002" : "00000000-0000-4000-8000-000000000001", pages: [{ ...p, sourceVersion: 2, renderingVersion: 2 }], sectionIds: [] } }))
  state.mergeCross.mockResolvedValue({ sourcePageId: "pg001", targetPageId: "pg002", targetSectionIndex: 0, sourceSectioningVersion: 2, targetSectioningVersion: 2, sourceRenderingVersion: 2, targetRenderingVersion: 2, continuations })
  state.generateBatch.mockResolvedValue({ taskId: "merged" })
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  try {
    render(<QueryClientProvider client={client}><FloatingSaveProvider><StoryboardSectionDetail bookLabel="fixture" pageId="pg001" sectionIndex={0} page={page} /></FloatingSaveProvider></QueryClientProvider>)
    await act(async () => { await state.panel.onMergeCrossPage("next") })
    fireEvent.click(screen.getByRole("button", { name: "Continue" }))
    await waitFor(() => expect(state.mergeCross).toHaveBeenCalledTimes(1))
    if (valid) {
      await waitFor(() => expect(state.generateBatch).toHaveBeenCalledTimes(1))
      expect(state.generateBatch.mock.calls[0][1]).toEqual(["pg001", "pg002"])
      expect(state.generateBatch.mock.calls[0][3].requests).toBe(continuations)
    } else {
      await screen.findByText("The merge was saved, but rendering could not start. Previous versions stay in history.")
      expect(state.generateBatch).not.toHaveBeenCalled()
    }
  } finally { cleanup(); client.clear() }
})

it("does not prepare unsupported fixed-layout semantic owners even without a matching rendered section", async () => {
  state.realQuery = true
  const page = fixture()
  page.sectioningTree!.sections.push({ ...page.sectioningTree!.sections[0], sectionId: "pg001_sec002" })
  page.rendering!.sections = [{ ...page.rendering!.sections[0], sectionType: "fixed-layout-page" }]
  const protection = { pageId: "pg001", pageNumber: 1, exists: true, classification: "manual", sourceVersion: 1, renderingVersion: 1, treeVersion: 0, activityVersion: 0, sectionIds: ["pg001_sec001", "pg001_sec002"], receipt: "a".repeat(64), contentReceipt: "b".repeat(64) }
  state.protection.mockResolvedValue({ storyboardProtection: { targetLayout: "fixed", layoutSwitch: false, inputReceipt: "c".repeat(64), configurationReceipt: "d".repeat(64), pages: [protection], workCount: 0 } })
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  try {
    render(<QueryClientProvider client={client}><FloatingSaveProvider><StoryboardSectionDetail bookLabel="fixture" pageId="pg001" sectionIndex={1} page={page} /></FloatingSaveProvider></QueryClientProvider>)
    await act(async () => { await state.panel.onRerenderBoxChange!(true) })
    await screen.findByText("Section Re-render is unavailable for this content. Review saved versions in version history.")
    expect(state.panel.replacementReady).toBe(false)
    expect(state.generate).not.toHaveBeenCalled()
    expect(state.protection).toHaveBeenCalledTimes(1)
  } finally { cleanup(); client.clear() }
})

it("allows genuinely missing reflowable owner HTML without mistaking it for unsupported fixed layout", async () => {
  state.realQuery = true
  const page = fixture(); page.rendering = null; page.versions.rendering = undefined
  const protection = { pageId: "pg001", pageNumber: 1, exists: false, classification: "unknown", sourceVersion: 1, renderingVersion: 0, treeVersion: 0, activityVersion: 0, sectionIds: ["pg001_sec001"], receipt: "a".repeat(64), contentReceipt: "b".repeat(64) }
  state.protection.mockResolvedValue({ storyboardProtection: { targetLayout: "reflowable", layoutSwitch: false, inputReceipt: "c".repeat(64), configurationReceipt: "d".repeat(64), pages: [protection], workCount: 1 } })
  state.generate.mockResolvedValue({ taskId: "fill" })
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  try {
    render(<QueryClientProvider client={client}><FloatingSaveProvider><StoryboardSectionDetail bookLabel="fixture" pageId="pg001" sectionIndex={0} page={page} /></FloatingSaveProvider></QueryClientProvider>)
    await act(async () => { await state.panel.onRerenderBoxChange!(true) })
    expect(state.panel.replacementReady).toBe(true)
    expect(state.panel.storyboardClassification).toBeUndefined()
    await act(async () => { await state.panel.onRerender() })
    expect(state.generate).toHaveBeenCalledTimes(1)
    expect(state.generate.mock.calls[0][5]).toMatchObject({ origin: { kind: "section-rerender", scope: "section" }, targetSectionId: "pg001_sec001", consent: { pages: [protection] } })
  } finally { cleanup(); client.clear() }
})

it("keeps typed instructions and history guidance when loaded configuration makes an open box fixed", async () => {
  state.realQuery = true; state.realSectionPanel = true
  state.headerSlot = document.createElement("div"); document.body.appendChild(state.headerSlot)
  const page = fixture()
  const protection = { pageId: "pg001", pageNumber: 1, exists: true, classification: "manual", sourceVersion: 1, renderingVersion: 1, treeVersion: 0, activityVersion: 0, sectionIds: ["pg001_sec001"], receipt: "a".repeat(64), contentReceipt: "b".repeat(64) }
  state.protection.mockResolvedValue({ storyboardProtection: { targetLayout: "reflowable", layoutSwitch: false, inputReceipt: "c".repeat(64), configurationReceipt: "d".repeat(64), pages: [protection], workCount: 0 } })
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const view = () => <QueryClientProvider client={client}><FloatingSaveProvider><StoryboardSectionDetail bookLabel="fixture" pageId="pg001" sectionIndex={0} page={page} /></FloatingSaveProvider></QueryClientProvider>
  try {
    const mounted = render(view())
    await act(async () => { await state.panel.onRerenderBoxChange!(true) })
    fireEvent.click(screen.getByTitle("Open edit panel"))
    await screen.findByPlaceholderText("Optional instructions for the LLM...")
    fireEvent.change(screen.getByPlaceholderText("Optional instructions for the LLM..."), { target: { value: "Keep my instructions" } })
    state.activeConfig = { data: { merged: { layout_type: "fixed" } } }
    mounted.rerender(view())
    expect((screen.getByRole("button", { name: "Re-render" }) as HTMLButtonElement).disabled).toBe(true)
    expect((screen.getByPlaceholderText("Optional instructions for the LLM...") as HTMLTextAreaElement).value).toBe("Keep my instructions")
    expect(screen.getByText("Section Re-render is unavailable for this content. Review saved versions in version history.")).toBeTruthy()
    expect(state.protection).toHaveBeenCalledTimes(1)
    expect(state.generate).not.toHaveBeenCalled()
  } finally { cleanup(); client.clear(); state.headerSlot?.remove() }
})

it("SB-AC-8.7: a late failure of the accepted same-page merge continuation shows the supported Re-render recovery on the existing error surface", async () => {
  state.realQuery = true
  const page = fixture()
  page.sectioningTree!.sections.push({ ...page.sectioningTree!.sections[0], sectionId: "pg001_sec002" })
  page.rendering!.sections[1].sectionType = "text"
  const protection = { pageId: "pg001", pageNumber: 1, exists: true, classification: "manual" as const, sourceVersion: 1, renderingVersion: 1, treeVersion: 0, activityVersion: 0, sectionIds: ["pg001_sec001", "pg001_sec002"], receipt: "a".repeat(64), contentReceipt: "b".repeat(64) }
  state.protection.mockResolvedValue({ storyboardProtection: { targetLayout: "reflowable", layoutSwitch: false, inputReceipt: "c".repeat(64), configurationReceipt: "d".repeat(64), pages: [protection], workCount: 0 } })
  const continuation = { pageId: "pg001", origin: { kind: "merge-render", scope: "section" }, sectionIds: ["pg001_sec001"], consent: { action: "merge-render", inputReceipt: "e".repeat(64), operationId: "00000000-0000-4000-8000-000000000001", pages: [{ ...protection, sourceVersion: 2, renderingVersion: 2, sectionIds: ["pg001_sec001"] }], sectionIds: ["pg001_sec001"] } }
  state.merge.mockResolvedValue({ mergedSectionIndex: 0, sectioningVersion: 2, renderingVersion: 2, continuations: [continuation] })
  state.generate.mockResolvedValue({ taskId: "merge-continuation", status: "submitted" })
  const guidance = "The sections were combined, but re-rendering failed. Use Re-render on the combined section to try again. Previous versions stay in history."
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const view = () => <QueryClientProvider client={client}><FloatingSaveProvider><StoryboardSectionDetail bookLabel="fixture" pageId="pg001" sectionIndex={0} page={page} /></FloatingSaveProvider></QueryClientProvider>
  try {
    const mounted = render(view())
    await act(async () => { await state.panel.onMergeSection("next") })
    fireEvent.click(screen.getByRole("button", { name: "Continue" }))
    await waitFor(() => expect(state.generate).toHaveBeenCalledTimes(1))
    // The actual merge-render continuation was accepted as a task; nothing has failed yet.
    expect(state.generate.mock.calls[0][5]).toEqual({ origin: continuation.origin, consent: continuation.consent, targetSectionId: "pg001_sec001" })
    expect(screen.queryByText(guidance)).toBeNull()
    expect(screen.queryByText(/rendering could not start/)).toBeNull()
    // An unrelated failed re-render on this page is not this merge's failure.
    state.tasks = [{ taskId: "other-rerender", kind: "re-render", status: "failed", pageId: "pg001", error: "Unrelated failure" }]
    mounted.rerender(view())
    expect(screen.queryByText(guidance)).toBeNull()
    state.tasks = [...state.tasks, { taskId: "merge-continuation", kind: "re-render", status: "failed", pageId: "pg001", error: "Provider failed" }]
    mounted.rerender(view())
    await screen.findByText(guidance)
    expect(screen.queryByText(/rendering could not start/)).toBeNull()
    // The committed structural merge is kept: no rollback, no second merge, no stage run offered.
    expect(state.merge).toHaveBeenCalledTimes(1)
    expect(state.generate).toHaveBeenCalledTimes(1)
    expect(screen.queryByText(/Run Storyboard/)).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }))
    expect(screen.queryByText(guidance)).toBeNull()
  } finally { cleanup(); client.clear() }
})

it.each([false, true])("retains the saved-merge acknowledgement after its own previous-section navigation, with dismiss still working (global=%s)", async global => {
  state.realQuery = true
  const page = fixture()
  page.sectioningTree!.sections.push({ ...page.sectioningTree!.sections[0], sectionId: "pg001_sec002" })
  page.rendering!.sections[1].sectionType = "text"
  const protection = { pageId: "pg001", pageNumber: 1, exists: true, classification: "manual", sourceVersion: 1, renderingVersion: 1, treeVersion: 0, activityVersion: 0, sectionIds: ["pg001_sec001", "pg001_sec002"], receipt: "a".repeat(64), contentReceipt: "b".repeat(64) }
  state.protection.mockResolvedValue({ storyboardProtection: { targetLayout: "reflowable", layoutSwitch: false, inputReceipt: "c".repeat(64), configurationReceipt: "d".repeat(64), pages: [protection], workCount: 0 } })
  const continuation = { pageId: "pg001", origin: { kind: "merge-render", scope: "section" }, sectionIds: ["pg001_sec001"], consent: { action: "merge-render", inputReceipt: "e".repeat(64), operationId: "00000000-0000-4000-8000-000000000001", pages: [{ ...protection, sourceVersion: 2, renderingVersion: 2, sectionIds: ["pg001_sec001"] }], sectionIds: ["pg001_sec001"] } }
  state.merge.mockResolvedValue({ mergedSectionIndex: 0, sectioningVersion: 2, renderingVersion: 2, continuations: [continuation] })
  let refuse!: (error: Error) => void
  state.generate.mockReturnValue(new Promise((_resolve, reject) => { refuse = reject }))
  function Current() {
    const [index, navigate] = React.useState(1)
    return <StoryboardSectionDetail bookLabel="fixture" pageId="pg001" sectionIndex={index} page={page} onNavigateSection={navigate} />
  }
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  try {
    render(<QueryClientProvider client={client}><FloatingSaveProvider><Current /></FloatingSaveProvider></QueryClientProvider>)
    await act(async () => { await state.panel.onMergeSection("prev") })
    fireEvent.click(screen.getByRole("button", { name: "Continue" }))
    await waitFor(() => expect(state.panel.sectionIndex).toBe(0))
    await waitFor(() => expect(state.generate).toHaveBeenCalledTimes(1))
    const guidance = "The GLOBAL prompt render_page could not be verified for this run. Run again to use its current version."
    await act(async () => refuse(global ? Object.assign(new Error(guidance), { code: "STORYBOARD_INPUT_CHANGED" }) : new Error("STORYBOARD_INPUT_CHANGED")))
    const message = "The merge was saved, but rendering could not start. Previous versions stay in history." + (global ? " " + guidance : "")
    await screen.findByText(message)
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }))
    expect(screen.queryByText(message)).toBeNull()
    expect(state.merge).toHaveBeenCalledTimes(1)
  } finally { cleanup(); client.clear() }
})

it.each(["succeeds", "fails"])("does not reopen or report obsolete merge preparation that %s after a newer merge has begun", async outcome => {
  state.realQuery = true
  const page = fixture()
  page.sectioningTree!.sections.push({ ...page.sectioningTree!.sections[0], sectionId: "pg001_sec002" })
  page.rendering!.sections[1].sectionType = "text"
  const protection = { pageId: "pg001", pageNumber: 1, exists: true, classification: "manual", sourceVersion: 1, renderingVersion: 1, treeVersion: 0, activityVersion: 0, sectionIds: ["pg001_sec001", "pg001_sec002"], receipt: "a".repeat(64), contentReceipt: "b".repeat(64) }
  const status = { storyboardProtection: { targetLayout: "reflowable", layoutSwitch: false, inputReceipt: "c".repeat(64), configurationReceipt: "d".repeat(64), pages: [protection], workCount: 0 } }
  state.protection.mockResolvedValueOnce(status)
  const continuation = { pageId: "pg001", origin: { kind: "merge-render", scope: "section" }, sectionIds: ["pg001_sec001"], consent: { action: "merge-render", inputReceipt: "e".repeat(64), operationId: "00000000-0000-4000-8000-000000000001", pages: [{ ...protection, sourceVersion: 2, renderingVersion: 2, sectionIds: ["pg001_sec001"] }], sectionIds: ["pg001_sec001"] } }
  state.merge.mockResolvedValue({ mergedSectionIndex: 0, sectioningVersion: 2, renderingVersion: 2, continuations: [continuation] })
  let rejectPreview!: (error: Error) => void, releasePreview!: (value: typeof status) => void, accept!: (value: { taskId: string }) => void
  state.generate.mockReturnValue(new Promise(resolve => { accept = resolve }))
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  try {
    render(<QueryClientProvider client={client}><FloatingSaveProvider><StoryboardSectionDetail bookLabel="fixture" pageId="pg001" sectionIndex={0} page={page} /></FloatingSaveProvider></QueryClientProvider>)
    await act(async () => { await state.panel.onMergeSection("next") })
    state.protection.mockReturnValueOnce(new Promise((resolve, reject) => { releasePreview = resolve; rejectPreview = reject }))
    let stale!: Promise<void>
    act(() => { stale = state.panel.onMergeSection("next") as unknown as Promise<void> })
    await waitFor(() => expect(state.protection).toHaveBeenCalledTimes(2))
    fireEvent.click(screen.getByRole("button", { name: "Continue" }))
    await waitFor(() => expect(state.generate).toHaveBeenCalledTimes(1))
    await act(async () => { if (outcome === "succeeds") releasePreview(status); else rejectPreview(new Error("Obsolete merge preparation failed")); await stale })
    expect(screen.queryByRole("button", { name: "Continue" })).toBeNull()
    expect(state.merge).toHaveBeenCalledTimes(1)
    expect(screen.queryByText("Obsolete merge preparation failed")).toBeNull()
    await act(async () => accept({ taskId: "accepted" }))
  } finally { cleanup(); client.clear() }
})

it.each(["accepted", "refused"])("keeps newer typed instructions when an older submission is %s without closing the same box", async outcome => {
  state.realQuery = true; state.realSectionPanel = true
  state.editableQuery = { data: { activities: { "0": { ...savedStepper, enabled: false } }, version: 1, paletteAccent: "#2563EB" } }
  const page = activityPage()
  const protection = { pageId: "pg001", pageNumber: 1, exists: true, classification: "manual", sourceVersion: 1, renderingVersion: 1, treeVersion: 0, activityVersion: 0, sectionIds: ["pg001_sec001"], receipt: "a".repeat(64), contentReceipt: "b".repeat(64) }
  state.protection.mockResolvedValue({ storyboardProtection: { targetLayout: "reflowable", layoutSwitch: false, inputReceipt: "c".repeat(64), configurationReceipt: "d".repeat(64), pages: [protection], workCount: 0 } })
  let accept!: (value: { taskId: string }) => void, refuse!: (error: Error) => void
  state.generate.mockReturnValue(new Promise((resolve, reject) => { accept = resolve; refuse = reject }))
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  try {
    render(<QueryClientProvider client={client}><FloatingSaveProvider><StoryboardSectionDetail bookLabel="fixture" pageId="pg001" sectionIndex={0} page={page} /></FloatingSaveProvider></QueryClientProvider>)
    fireEvent.click(screen.getByRole("button", { name: "Edit activity" }))
    fireEvent.click(screen.getByRole("button", { name: "Regenerate" }))
    await screen.findByPlaceholderText("Optional instructions for the LLM...")
    fireEvent.change(screen.getByPlaceholderText("Optional instructions for the LLM..."), { target: { value: "Old instruction" } })
    fireEvent.click(screen.getByRole("button", { name: "Re-render" }))
    await waitFor(() => expect(state.generate).toHaveBeenCalledTimes(1))
    fireEvent.change(screen.getByPlaceholderText("Optional instructions for the LLM..."), { target: { value: "New instruction" } })
    await act(async () => outcome === "accepted" ? accept({ taskId: "accepted" }) : refuse(new Error("Older refusal")))
    expect((screen.getByPlaceholderText("Optional instructions for the LLM...") as HTMLTextAreaElement).value).toBe("New instruction")
    expect(state.generate.mock.calls[0][5].origin.userInstruction).toBe("Old instruction")
    expect(state.generate).toHaveBeenCalledTimes(1)
    expect(screen.queryByText("Older refusal")).toBeNull()
  } finally { cleanup(); client.clear() }
})

it.each([[false, "source"], [false, "inspector"], [true, "source"], [true, "inspector"]] as const)("does not confirm an obsolete merge after a successor local draft; cross-page=%s, draft=%s", async (crossPage, draftKind) => {
  state.realQuery = true
  const page = fixture()
  page.sectioningTree!.sections.push({ ...page.sectioningTree!.sections[0], sectionId: "pg001_sec002" })
  page.rendering!.sections[1].sectionType = "text"
  const neighbor = fixture(); neighbor.pageId = "pg002"; neighbor.pageNumber = 2
  neighbor.sectioningTree!.sections = [{ ...neighbor.sectioningTree!.sections[0], sectionId: "pg002_sec001", pageNumber: 2 }]
  neighbor.rendering!.sections = [{ ...neighbor.rendering!.sections[0], sectionId: "pg002_sec001", html: '<section data-section-id="pg002_sec001"><p>Neighbor</p></section>' }]
  const protectedPage = { pageId: "pg001", pageNumber: 1, exists: true, classification: "manual", sourceVersion: 1, renderingVersion: 1, treeVersion: 0, activityVersion: 0, sectionIds: ["pg001_sec001", "pg001_sec002"], receipt: "a".repeat(64), contentReceipt: "b".repeat(64) }
  const status = { storyboardProtection: { targetLayout: "reflowable", layoutSwitch: false, inputReceipt: "c".repeat(64), configurationReceipt: "d".repeat(64), pages: [protectedPage, { ...protectedPage, pageId: "pg002", pageNumber: 2, sectionIds: ["pg002_sec001"] }], workCount: 0 } }
  let release!: (value: unknown) => void
  if (crossPage) { state.protection.mockResolvedValue(status); state.page.mockReturnValue(new Promise(resolve => { release = resolve })) }
  else state.protection.mockReturnValue(new Promise(resolve => { release = resolve }))
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  try {
    render(<QueryClientProvider client={client}><FloatingSaveProvider><StoryboardSectionDetail bookLabel="fixture" pageId="pg001" sectionIndex={0} page={page} hasNextPage /><LeaveProbe /></FloatingSaveProvider></QueryClientProvider>)
    let pending!: Promise<void>
    act(() => { pending = (crossPage ? state.panel.onMergeCrossPage!("next") : state.panel.onMergeSection("next")) as unknown as Promise<void> })
    await waitFor(() => expect(crossPage ? state.page : state.protection).toHaveBeenCalledTimes(1))
    act(() => {
      if (draftKind === "source") state.panel.onSectionChange({ ...state.panel.section, nodes: state.panel.section.nodes.map(node => node.nodeId === "keep" ? { ...node, text: "Successor source draft" } : node) })
      else state.style.onClassesChange("keep", ["text-red-600"])
    })
    expect(leaveAction.canSave).toBe(true)
    await act(async () => { release(crossPage ? neighbor : status); await pending })
    expect(screen.queryByRole("button", { name: "Continue" })).toBeNull()
    expect(state.merge).not.toHaveBeenCalled(); expect(state.mergeCross).not.toHaveBeenCalled()
    expect(leaveAction.canSave).toBe(true)
  } finally { cleanup(); client.clear() }
})

it.each([false, true])("still reports a current merge protection failure; cross-page=%s", async crossPage => {
  state.realQuery = true
  state.protection.mockRejectedValue(new Error("Current merge protection failed"))
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  try {
    render(<QueryClientProvider client={client}><FloatingSaveProvider><StoryboardSectionDetail bookLabel="fixture" pageId="pg001" sectionIndex={0} page={fixture()} hasNextPage /></FloatingSaveProvider></QueryClientProvider>)
    await act(async () => { await (crossPage ? state.panel.onMergeCrossPage!("next") : state.panel.onMergeSection("next")) })
    expect(await screen.findByText("Current merge protection failed")).toBeTruthy()
    expect(screen.queryByRole("button", { name: "Continue" })).toBeNull()
    expect(state.merge).not.toHaveBeenCalled(); expect(state.mergeCross).not.toHaveBeenCalled()
  } finally { cleanup(); client.clear() }
})

it("does not report an obsolete cross-page preparation failure over a newer merge mutation", async () => {
  state.realQuery = true
  const page = fixture()
  const neighbor = { ...fixture(), pageId: "pg002", pageNumber: 2, sectioningTree: { ...page.sectioningTree!, sections: [{ ...page.sectioningTree!.sections[0], sectionId: "pg002_sec001" }] }, rendering: { sections: [{ ...page.rendering!.sections[0], sectionId: "pg002_sec001" }] } }
  state.page.mockResolvedValue(neighbor)
  const pages = [page, neighbor].map(p => ({ pageId: p.pageId, pageNumber: p.pageNumber, exists: true, classification: "manual" as const, sourceVersion: 1, renderingVersion: 1, treeVersion: 0, activityVersion: 0, sectionIds: p.sectioningTree!.sections.map(s => s.sectionId), receipt: "a".repeat(64), contentReceipt: "b".repeat(64) }))
  state.protection.mockResolvedValueOnce({ storyboardProtection: { targetLayout: "reflowable", layoutSwitch: false, inputReceipt: "c".repeat(64), configurationReceipt: "d".repeat(64), pages, workCount: 0 } })
  let rejectPreview!: (error: Error) => void, finishMerge!: (value: unknown) => void
  const continuations = pages.map(p => ({ pageId: p.pageId, origin: { kind: "merge-render", scope: "page" }, sectionIds: [], consent: { action: "merge-render", inputReceipt: "e".repeat(64), operationId: "00000000-0000-4000-8000-000000000001", pages: [{ ...p, sourceVersion: 2, renderingVersion: 2 }], sectionIds: [] } }))
  state.mergeCross.mockReturnValue(new Promise(resolve => { finishMerge = resolve }))
  state.generateBatch.mockResolvedValue({ taskId: "merged" })
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  try {
    render(<QueryClientProvider client={client}><FloatingSaveProvider><StoryboardSectionDetail bookLabel="fixture" pageId="pg001" sectionIndex={0} page={page} hasNextPage /></FloatingSaveProvider></QueryClientProvider>)
    await act(async () => { await state.panel.onMergeCrossPage!("next") })
    state.protection.mockReturnValueOnce(new Promise((_resolve, reject) => { rejectPreview = reject }))
    let stale!: Promise<void>
    act(() => { stale = state.panel.onMergeCrossPage!("next") as unknown as Promise<void> })
    await waitFor(() => expect(state.protection).toHaveBeenCalledTimes(2))
    fireEvent.click(screen.getByRole("button", { name: "Continue" }))
    await waitFor(() => expect(state.mergeCross).toHaveBeenCalledTimes(1))
    await act(async () => { rejectPreview(new Error("Obsolete cross-page preparation failed")); await stale })
    expect(screen.queryByText("Obsolete cross-page preparation failed")).toBeNull()
    expect(screen.queryByRole("button", { name: "Continue" })).toBeNull()
    await act(async () => finishMerge({ sourcePageId: "pg001", targetPageId: "pg002", continuations }))
    await waitFor(() => expect(state.generateBatch).toHaveBeenCalledTimes(1))
  } finally { cleanup(); client.clear() }
})

// The actual header web-rendering VersionPicker mounted inside the actual
// Detail. Canonical shared-schema rows: current rendering v3 (manual), earlier
// v1 (ai); the protection page is the selected v3 of pg001 / pg001_sec001.
const sbReceipt = (c: string) => c.repeat(64)
const sbProtectedPage = () => ({ pageId: "pg001", pageNumber: 1, exists: true, classification: "manual" as const, renderingVersion: 3,
  sourceVersion: 1, treeVersion: 0, activityVersion: 0, sectionIds: ["pg001_sec001"], receipt: sbReceipt("a"), contentReceipt: sbReceipt("b") })
const sbStatus = (flagged: boolean) => StoryboardRevertStatus.parse({ generatedVersion: 1, unavailable: null,
  ...(flagged ? { protection: { targetLayout: "reflowable", layoutSwitch: false, inputReceipt: sbReceipt("c"), configurationReceipt: sbReceipt("d"), pages: [sbProtectedPage()], workCount: 0 } } : {}) })
const sbHistory = () => ({ versions: ([[3, "manual"], [1, "ai"]] as const).map(([version, storyboardClassification]) => StoryboardVersionEntry.parse({ version, data: fixture().rendering, storyboardClassification })) })
function sbDeferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(done => { resolve = done })
  return { promise, resolve }
}
const sbFlaggedReads = () => state.revertStatus.mock.calls.filter(call => call[2] === true)
const sbKeepText = () => state.panel.section.nodes.find(node => node.nodeId === "keep")?.text
const sbEditSource = (text: string) => act(() => state.panel.onSectionChange({ ...state.panel.section, nodes: state.panel.section.nodes.map(node => node.nodeId === "keep" ? { ...node, text } : node) }))
const sbFlush = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 0)) })
function sbMountActualPicker() {
  state.realVersionPicker = true
  state.headerSlot = document.body
  vi.stubGlobal("IntersectionObserver", class { observe() {} unobserve() {} disconnect() {} })
  state.history.mockResolvedValue(sbHistory())
  state.revertStatus.mockImplementation(async (_book: string, _page: string, flag?: boolean) => sbStatus(flag === true))
  state.restore.mockResolvedValue({ node: "web-rendering", itemId: "pg001", version: 1 })
  const page = fixture()
  page.versions = { sectioning: 1, rendering: 3 }
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(<QueryClientProvider client={client}><FloatingSaveProvider><StoryboardSectionDetail bookLabel="fixture" pageId="pg001" sectionIndex={0} page={page} /><LeaveProbe /></FloatingSaveProvider></QueryClientProvider>)
}
async function sbOpenMenu() {
  fireEvent.click(screen.getByRole("button", { name: /^v\s*3$/ }))
  await screen.findByText("Version history")
}
const sbRevertAction = () => screen.findByRole("button", { name: "Revert to last generated version" })
const sbRow = (version: number) => screen.getByRole("button", { name: new RegExp(`^v\\s*${version}(?!\\d)`) })

it("VersionPicker source draft: a source-only draft blocks the actual header row and Revert restores and keeps its text", async () => {
  try {
    sbMountActualPicker()
    sbEditSource("Unsaved source text")
    // Row restore from the actual menu: refused before any snapshot or POST.
    await sbOpenMenu()
    fireEvent.click(sbRow(1))
    await sbFlush()
    expect(sbKeepText()).toBe("Unsaved source text")
    expect(sbFlaggedReads()).toEqual([])
    expect(state.restore).not.toHaveBeenCalled()
    expect(toast.error).toHaveBeenLastCalledWith("Save or discard your edits first")
    // Revert from the actual menu: refused the same way, no confirmation.
    await sbOpenMenu()
    fireEvent.click(await sbRevertAction())
    await sbFlush()
    expect(screen.queryByRole("dialog")).toBeNull()
    expect(sbFlaggedReads()).toEqual([])
    expect(state.restore).not.toHaveBeenCalled()
    expect(toast.error).toHaveBeenCalledTimes(2)
    expect(sbKeepText()).toBe("Unsaved source text")
    expect(leaveAction.canSave).toBe(true)
    // The binding itself: the mounted header picker receives the source draft.
    expect(state.pickers["web-rendering"].dirty).toBe(true)
  } finally { vi.unstubAllGlobals() }
})

it.each(["clean A to B to A", "successor draft"])("VersionPicker source draft: a source draft made and discarded while the Revert snapshot is held abandons it (%s)", async kind => {
  try {
    sbMountActualPicker()
    const held = sbDeferred<StoryboardRevertStatus>()
    state.revertStatus.mockImplementation((_book: string, _page: string, flag?: boolean) => flag === true ? held.promise : Promise.resolve(sbStatus(false)))
    await sbOpenMenu()
    fireEvent.click(await sbRevertAction())
    await waitFor(() => expect(sbFlaggedReads()).toEqual([["fixture", "pg001", true]]))
    sbEditSource("Draft during snapshot")
    expect(sbKeepText()).toBe("Draft during snapshot")
    // The existing user Discard operation passed to the header picker.
    act(() => state.pickers["web-rendering"].onDiscard())
    expect(sbKeepText()).toBe("Keep me")
    if (kind === "successor draft") sbEditSource("Successor source draft")
    await act(async () => { held.resolve(sbStatus(true)) })
    await sbFlush()
    expect(screen.queryByRole("dialog")).toBeNull()
    expect(screen.queryByRole("button", { name: "Revert manual edits" })).toBeNull()
    expect(state.restore).not.toHaveBeenCalled()
    expect(toast.success).not.toHaveBeenCalled()
    expect(sbKeepText()).toBe(kind === "successor draft" ? "Successor source draft" : "Keep me")
  } finally { vi.unstubAllGlobals() }
})

it("VersionPicker source draft: an unchanged source still reverts through the actual menu and dialog with the exact page consent", async () => {
  try {
    sbMountActualPicker()
    expect(state.pickers["web-rendering"].dirty).toBe(false)
    await sbOpenMenu()
    fireEvent.click(await sbRevertAction())
    const dialog = await screen.findByRole("dialog")
    expect(within(dialog).getByText("Revert manual edits on page 1?")).toBeTruthy()
    expect(sbFlaggedReads()).toEqual([["fixture", "pg001", true]])
    expect(state.restore).not.toHaveBeenCalled()
    fireEvent.click(within(dialog).getByRole("button", { name: "Revert manual edits" }))
    await waitFor(() => expect(state.restore).toHaveBeenCalledTimes(1))
    const consent = StoryboardConsent.parse({ action: "restore", inputReceipt: sbReceipt("c"), pages: [sbProtectedPage()], sectionIds: [] })
    expect(state.restore).toHaveBeenCalledWith("fixture", "web-rendering", "pg001", 1, 3, consent)
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Restored to v1"))
    expect(state.invalidate).toHaveBeenCalledWith({ queryKey: ["books", "fixture"] })
  } finally { vi.unstubAllGlobals() }
})

// Source-tree text mirror command. The actual SectionTreeEditor text path calls
// onSectionChange and then onLeafTextEdited in one handler; the direct preview
// path calls frame.onTextChanged with the edited section HTML. Both can leave
// identical source/render drafts, so only local event intent chooses the command.
const smHtml = (keep: string) => `<section data-section-id="pg001_sec001"><p data-id="keep">${keep}</p><p data-id="retire">Exclude me</p></section>`
const smTree = (keep: string) => {
  const tree = structuredClone(fixture().sectioningTree!)
  tree.sections[0].nodes = tree.sections[0].nodes.map(node => node.nodeId === "keep" ? { ...node, text: keep } : node)
  return tree
}
const smTreeText = (id: string, text: string) => act(() => {
  state.panel.onSectionChange({ ...state.panel.section, nodes: state.panel.section.nodes.map(node => node.nodeId === id ? { ...node, text } : node) })
  state.panel.onLeafTextEdited(id, text)
})
const smDirectText = (keep: string) => act(() => {
  state.frame.onTextChanged?.("keep", keep, smHtml(keep))
})
const smMount = (page = fixture(), bookLabel = "fixture") => render(<FloatingSaveProvider><StoryboardSectionDetail bookLabel={bookLabel} pageId={page.pageId} sectionIndex={0} page={page} /><LeaveProbe /></FloatingSaveProvider>)
const smSave = async (calls: number) => {
  fireEvent.click(screen.getByRole("button", { name: "Save", exact: true }))
  await waitFor(() => expect(state.save).toHaveBeenCalledTimes(calls))
  return state.save.mock.calls[calls - 1][2] as Record<string, unknown>
}
const smCommand = (keep: string, baseVersion = 1, renderingBaseVersion = 1) => ({ sectioning: smTree(keep), baseVersion, renderingBaseVersion, sourceTextMirror: true })
const smExpectOrdinary = (body: Record<string, unknown>, keepHtml: string) => {
  expect(body).not.toHaveProperty("sourceTextMirror")
  expect((body.rendering as { sections: { html: string }[] }).sections[0].html).toContain(keepHtml)
}

it("source-tree text mirror: a known tree text edit saves the command with both original bases and no HTML", async () => {
  const page = fixture()
  page.versions = { sectioning: 4, rendering: 7 }
  smMount(page)
  smTreeText("keep", "Source wording")
  // The preview mirrors the source locally, exactly as before.
  expect(state.frame.html).toBe(smHtml("Source wording"))
  const body = await smSave(1)
  expect(body).toEqual(smCommand("Source wording", 4, 7))
  expect(Object.keys(body).sort()).toEqual(["baseVersion", "renderingBaseVersion", "sectioning", "sourceTextMirror"])
  expect(JSON.stringify(body)).not.toContain("<p")
})

it.each(["source", "direct"] as const)("source-tree text mirror: byte-identical %s draft chooses its own command", async kind => {
  smMount()
  if (kind === "source") smTreeText("keep", "Same words")
  else smDirectText("Same words")
  expect(state.frame.html).toBe(smHtml("Same words"))
  const body = await smSave(1)
  if (kind === "source") expect(body).toEqual(smCommand("Same words"))
  else {
    // The existing direct preview save stays ordinary with its rendering.
    smExpectOrdinary(body, '<p data-id="keep">Same words</p>')
    expect(body.rendering).toEqual({ ...fixture().rendering, sections: [{ ...fixture().rendering!.sections[0], html: smHtml("Same words") }, fixture().rendering!.sections[1]] })
  }
})

it.each(["source then direct", "direct then source"] as const)("source-tree text mirror: %s stays an ordinary authored save", async order => {
  smMount()
  if (order === "source then direct") { smTreeText("keep", "Source first"); smDirectText("Direct after") }
  else { smDirectText("Direct first"); smTreeText("keep", "Source after") }
  const body = await smSave(1)
  smExpectOrdinary(body, order === "source then direct" ? "Direct after" : "Source after")
})

it("source-tree text mirror: an unflushed style edit with a source text edit stays ordinary", async () => {
  smMount()
  smTreeText("keep", "Styled source")
  act(() => state.style.onClassesChange("keep", ["text-blue-600"]))
  const body = await smSave(1)
  smExpectOrdinary(body, "text-blue-600")
  expect(body).toHaveProperty("rendering")
})

it("source-tree text mirror: a failed mirror (element absent from HTML) keeps the ordinary source save", async () => {
  const page = fixture()
  page.sectioningTree!.sections[0].nodes.push({ nodeId: "ghost", role: "body_text", isPruned: false, text: "Not rendered" } as never)
  smMount(page)
  smTreeText("ghost", "Still not rendered")
  const body = await smSave(1)
  expect(body).not.toHaveProperty("sourceTextMirror")
  expect(body).toMatchObject({ renderingInSync: false, baseVersion: 1, renderingBaseVersion: 1 })
})

it("source-tree text mirror: a structural source change in the same draft keeps the ordinary save", async () => {
  smMount()
  smTreeText("keep", "Text before prune")
  act(() => state.panel.onSectionChange({ ...state.panel.section, nodes: state.panel.section.nodes.map(node => node.nodeId === "retire" ? { ...node, isPruned: true } : node) }))
  const body = await smSave(1)
  expect(body).not.toHaveProperty("sourceTextMirror")
  expect((body.rendering as { sections: { html: string }[] }).sections[0].html).not.toContain('data-id="retire"')
})

it("source-tree text mirror: a text-only tree change without the mirror callback is not eligible", async () => {
  smMount()
  sbEditSource("No mirror callback")
  const body = await smSave(1)
  expect(body).not.toHaveProperty("sourceTextMirror")
})

it.each(["direct", "source"] as const)("source-tree text mirror: a same-turn %s successor before the old acknowledgement stays dirty and routes the next save", async successor => {
  let acknowledge!: (value: object) => void
  state.save.mockImplementationOnce(() => new Promise(resolve => { acknowledge = resolve }))
  smMount()
  smTreeText("keep", "First source")
  const first = await smSave(1)
  expect(first).toEqual(smCommand("First source"))
  await act(async () => {
    if (successor === "direct") state.frame.onTextChanged?.("keep", "Successor", smHtml("Successor"))
    else {
      state.panel.onSectionChange({ ...state.panel.section, nodes: state.panel.section.nodes.map(node => node.nodeId === "keep" ? { ...node, text: "Successor" } : node) })
      state.panel.onLeafTextEdited("keep", "Successor")
    }
    acknowledge({})
    await new Promise(resolve => setTimeout(resolve, 450))
  })
  expect(screen.getByRole("button", { name: "Save", exact: true })).toBeTruthy()
  const second = await smSave(2)
  if (successor === "direct") smExpectOrdinary(second, "Successor")
  else expect(second).toEqual(smCommand("Successor"))
})

it("source-tree text mirror: Discard resets a prior direct edit so a later source text edit uses the command", async () => {
  state.headerSlot = document.body
  smMount()
  smDirectText("Discarded direct")
  act(() => state.pickers["web-rendering"].onDiscard())
  smTreeText("keep", "After discard")
  expect(await smSave(1)).toEqual(smCommand("After discard"))
})

it("source-tree text mirror: a direct edit stays sticky until acknowledged; the acknowledged save resets it", async () => {
  smMount()
  smDirectText("Direct saved")
  smExpectOrdinary(await smSave(1), "Direct saved")
  await waitFor(() => expect(screen.queryByRole("button", { name: "Save", exact: true })).toBeNull())
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 450)) })
  smTreeText("keep", "Later source")
  expect(await smSave(2)).toEqual(smCommand("Later source"))
})

it("source-tree text mirror: page scope resets intent so a later source text edit uses the command", async () => {
  const view = smMount()
  smDirectText("Page one direct")
  const next = fixture()
  next.pageId = "pg002"
  view.rerender(<FloatingSaveProvider><StoryboardSectionDetail bookLabel="fixture" pageId="pg002" sectionIndex={0} page={next} /><LeaveProbe /></FloatingSaveProvider>)
  smTreeText("keep", "Page two source")
  expect(await smSave(1)).toEqual(smCommand("Page two source"))
  expect(state.save.mock.calls[0].slice(0, 2)).toEqual(["fixture", "pg002"])
})

// Book switch with the same page ID and section index: the retired book's
// draft, intent and base guards never reach the new book.
const smBookB = () => {
  const page = fixture()
  page.versions = { sectioning: 5, rendering: 9 }
  page.sectioningTree!.sections[0].nodes[0].text = "Book B saved"
  page.rendering!.sections[0].html = smHtml("Book B saved")
  return page
}
const smTreeB = (keep: string) => {
  const tree = structuredClone(smBookB().sectioningTree!)
  tree.sections[0].nodes[0] = { ...tree.sections[0].nodes[0], text: keep }
  return tree
}
const smShow = (view: ReturnType<typeof smMount>, bookLabel: string, page: PageDetail) =>
  view.rerender(<FloatingSaveProvider><StoryboardSectionDetail bookLabel={bookLabel} pageId={page.pageId} sectionIndex={0} page={page} /><LeaveProbe /></FloatingSaveProvider>)

it("book switch: a dirty book A source/direct draft is cleared when book B opens the same page and section", async () => {
  const view = smMount(fixture(), "book-a")
  smTreeText("keep", "Book A source")
  smDirectText("Book A direct")
  expect(screen.getByRole("button", { name: "Save", exact: true })).toBeTruthy()
  smShow(view, "book-b", smBookB())
  expect(sbKeepText()).toBe("Book B saved")
  expect(state.frame.html).toBe(smHtml("Book B saved"))
  await waitFor(() => expect(screen.queryByRole("button", { name: "Save", exact: true })).toBeNull())
  expect(leaveAction.canSave).toBe(false)
  await sbFlush()
  expect(state.save).not.toHaveBeenCalled()
  smTreeText("keep", "Book B source")
  const body = await smSave(1)
  expect(state.save.mock.calls[0].slice(0, 2)).toEqual(["book-b", "pg001"])
  expect(body).toEqual({ sectioning: smTreeB("Book B source"), baseVersion: 5, renderingBaseVersion: 9, sourceTextMirror: true })
})

it.each(["source", "direct", "back to A"] as const)("book switch: a held book A acknowledgement never clears or overwrites the new draft (%s)", async kind => {
  let acknowledge!: (value: StoryboardSaveResult) => void
  state.save.mockImplementationOnce(() => new Promise(resolve => { acknowledge = resolve }))
  const view = smMount(fixture(), "book-a")
  smTreeText("keep", "Book A source")
  const first = await smSave(1)
  expect(state.save.mock.calls[0].slice(0, 2)).toEqual(["book-a", "pg001"])
  expect(first).toEqual(smCommand("Book A source"))
  // The canonical pair the old request would receive.
  const ack: StoryboardSaveResult = { sectioningVersion: 2, renderingVersion: 2, sectioning: smTree("Book A source"), rendering: { ...fixture().rendering!, sections: [{ ...fixture().rendering!.sections[0], html: smHtml("Book A source") }, fixture().rendering!.sections[1]] } }
  smShow(view, "book-b", smBookB())
  if (kind === "back to A") smShow(view, "book-a", fixture())
  if (kind === "direct") smDirectText("New draft")
  else smTreeText("keep", "New draft")
  await act(async () => {
    acknowledge(ack)
    await new Promise(resolve => setTimeout(resolve, 450))
  })
  expect(sbKeepText()).toBe(kind === "direct" ? "Book B saved" : "New draft")
  expect(state.frame.html).toBe(smHtml("New draft"))
  expect(screen.getByRole("button", { name: "Save", exact: true })).toBeTruthy()
  const second = await smSave(2)
  if (kind === "back to A") {
    expect(state.save.mock.calls[1].slice(0, 2)).toEqual(["book-a", "pg001"])
    expect(second).toEqual(smCommand("New draft"))
  } else {
    expect(state.save.mock.calls[1].slice(0, 2)).toEqual(["book-b", "pg001"])
    if (kind === "source") expect(second).toEqual({ sectioning: smTreeB("New draft"), baseVersion: 5, renderingBaseVersion: 9, sourceTextMirror: true })
    else {
      smExpectOrdinary(second, "New draft")
      expect(second).toMatchObject({ baseVersion: 5, renderingBaseVersion: 9 })
    }
  }
})

it("same book, page and section: an unchanged rerender keeps the unsaved draft and its command", async () => {
  const page = fixture()
  const view = smMount(page, "book-a")
  smTreeText("keep", "Kept source")
  smShow(view, "book-a", page)
  expect(sbKeepText()).toBe("Kept source")
  expect(screen.getByRole("button", { name: "Save", exact: true })).toBeTruthy()
  expect(await smSave(1)).toEqual(smCommand("Kept source"))
})

// Pruning stays on the ordinary save. JSON round-trip models the actual HTTP
// body, where `rendering: undefined` is omitted rather than submitted.
const spWire = (calls: number) => JSON.parse(JSON.stringify(state.save.mock.calls[calls - 1][2])) as Record<string, unknown>

it("source-tree pruning request: a pure section filter sends an ordinary source-only request and leaves stored HTML unchanged", async () => {
  smMount()
  act(() => state.panel.onToggleSectionPruned())
  expect(state.frame.html).toBe(fixture().rendering!.sections[0].html)
  await smSave(1)
  const wire = spWire(1)
  expect(state.save.mock.calls[0].slice(0, 2)).toEqual(["fixture", "pg001"])
  expect(wire).not.toHaveProperty("rendering")
  expect(wire).not.toHaveProperty("sourceTextMirror")
  expect(wire).toEqual({ sectioning: { ...fixture().sectioningTree!, sections: [{ ...fixture().sectioningTree!.sections[0], isPruned: true }] }, renderingInSync: true, baseVersion: 1, renderingBaseVersion: 1 })
  expect(state.frame.html).toBe(fixture().rendering!.sections[0].html)
})

it("source-tree pruning request: a pure leaf prune sends an ordinary request whose rendering removes only that element", async () => {
  smMount()
  act(() => state.panel.onSectionChange({ ...state.panel.section, nodes: state.panel.section.nodes.map(node => node.nodeId === "retire" ? { ...node, isPruned: true } : node) }))
  await smSave(1)
  const wire = spWire(1)
  expect(state.save.mock.calls[0].slice(0, 2)).toEqual(["fixture", "pg001"])
  expect(wire).not.toHaveProperty("sourceTextMirror")
  expect(wire).toMatchObject({ baseVersion: 1, renderingBaseVersion: 1 })
  const tree = wire.sectioning as { sections: { nodes: { nodeId: string; isPruned: boolean; text?: string }[] }[] }
  expect(tree.sections[0].nodes).toEqual([
    { nodeId: "keep", role: "body_text", isPruned: false, text: "Keep me" },
    { nodeId: "retire", role: "body_text", isPruned: true, text: "Exclude me" },
  ])
  const rendering = wire.rendering as { sections: { html: string }[] }
  expect(rendering.sections[0].html).not.toBe(fixture().rendering!.sections[0].html)
  const doc = new DOMParser().parseFromString(rendering.sections[0].html, "text/html")
  expect(doc.querySelector('[data-id="retire"]')).toBeNull()
  expect(doc.querySelector('[data-id="keep"]')?.textContent).toBe("Keep me")
  expect(rendering.sections[1]).toEqual(fixture().rendering!.sections[1])
})

// A server can refuse a mirror the local preview made (whitespace-divergent
// old text, fixed layout, unresolvable owners, nested content). Only the exact
// ApiError code moves the SAME captured draft to the ordinary authored save on
// the next deliberate Save; nothing is retried automatically.
const MIRROR_UNSUPPORTED = "STORYBOARD_TEXT_MIRROR_UNSUPPORTED"
const MIRROR_NOTICE = "This text change could not be mirrored safely. Nothing was saved; your draft is kept. Save again to save it as a manual Storyboard edit."
const mrWait = (ms = 500) => act(async () => { await new Promise(resolve => setTimeout(resolve, ms)) })
const mrSecondIsOrdinary = (body: Record<string, unknown>, keep: string) => {
  smExpectOrdinary(body, `<p data-id="keep">${keep}</p>`)
  expect(body).toMatchObject({ sectioning: smTree(keep), renderingInSync: true, baseVersion: 1, renderingBaseVersion: 1 })
}

it("mirror refusal recovery: an unsupported mirror keeps the draft and bases, shows the notice, and only the next deliberate Save is ordinary", async () => {
  state.save.mockRejectedValueOnce(new ApiError("Raw server diagnostic", 409, MIRROR_UNSUPPORTED))
  smMount()
  smTreeText("keep", "Spaced  words")
  expect(await smSave(1)).toEqual(smCommand("Spaced  words"))
  expect(await screen.findByText(MIRROR_NOTICE)).toBeTruthy()
  expect(screen.queryByText("Raw server diagnostic")).toBeNull()
  await mrWait()
  expect(state.save).toHaveBeenCalledTimes(1)
  expect(sbKeepText()).toBe("Spaced  words")
  expect(state.frame.html).toBe(smHtml("Spaced  words"))
  expect(screen.getByRole("button", { name: "Save", exact: true })).toBeTruthy()
  mrSecondIsOrdinary(await smSave(2), "Spaced  words")
  await waitFor(() => expect(screen.queryByText(MIRROR_NOTICE)).toBeNull())
  await waitFor(() => expect(screen.queryByRole("button", { name: "Save", exact: true })).toBeNull())
  expect(state.save).toHaveBeenCalledTimes(2)
})

it("mirror refusal recovery: Save & stay rejects the first unsupported mirror with the draft kept; the next explicit Save & stay is ordinary", async () => {
  state.save.mockRejectedValueOnce(new ApiError("Raw server diagnostic", 409, MIRROR_UNSUPPORTED))
  smMount()
  smTreeText("keep", "Leaving words")
  await act(async () => { await expect(leaveAction.saveAndStay()).rejects.toBeInstanceOf(ApiError) })
  expect(state.save.mock.calls[0][2]).toEqual(smCommand("Leaving words"))
  expect(sbKeepText()).toBe("Leaving words")
  expect(leaveAction.canSave).toBe(true)
  expect(screen.getByText(MIRROR_NOTICE)).toBeTruthy()
  await act(async () => { await leaveAction.saveAndStay() })
  expect(state.save).toHaveBeenCalledTimes(2)
  mrSecondIsOrdinary(state.save.mock.calls[1][2], "Leaving words")
})

it.each([
  ["VERSION_CONFLICT", () => new ApiError("Stale", 409, "VERSION_CONFLICT")],
  ["STORYBOARD_INPUT_CHANGED", () => new ApiError("Changed", 409, "STORYBOARD_INPUT_CHANGED")],
  ["an unknown code", () => new ApiError("Other", 409, "STORYBOARD_SOMETHING_ELSE")],
  ["a plain 409 without a code", () => new ApiError("Conflict", 409)],
  ["a non-ApiError naming the code", () => new Error(`${MIRROR_UNSUPPORTED}: text`)],
] as const)("mirror refusal recovery: %s does not latch; the next Save is still the command with the original bases", async (_name, failure) => {
  state.save.mockRejectedValueOnce(failure())
  smMount()
  smTreeText("keep", "Still mirrored")
  expect(await smSave(1)).toEqual(smCommand("Still mirrored"))
  await mrWait(50)
  expect(screen.queryByText(MIRROR_NOTICE)).toBeNull()
  expect(await smSave(2)).toEqual(smCommand("Still mirrored"))
})

it.each(["source successor", "direct successor", "Discard then new source", "book A to B to A"] as const)("mirror refusal recovery: a held unsupported response after a %s never changes the new draft's routing or shows the notice", async kind => {
  let refuse!: (reason: unknown) => void
  state.save.mockImplementationOnce(() => new Promise((_resolve, reject) => { refuse = reject }))
  if (kind === "Discard then new source") state.headerSlot = document.body
  const view = smMount(fixture(), "book-a")
  smTreeText("keep", "First words")
  expect(await smSave(1)).toEqual(smCommand("First words"))
  await act(async () => {
    if (kind === "source successor") {
      state.panel.onSectionChange({ ...state.panel.section, nodes: state.panel.section.nodes.map(node => node.nodeId === "keep" ? { ...node, text: "New words" } : node) })
      state.panel.onLeafTextEdited("keep", "New words")
    }
    if (kind === "direct successor") state.frame.onTextChanged?.("keep", "New words", smHtml("New words"))
    if (kind === "Discard then new source") state.pickers["web-rendering"].onDiscard()
    // The real client maps this code to the notice copy as its message.
    refuse(new ApiError(MIRROR_NOTICE, 409, MIRROR_UNSUPPORTED))
    await new Promise(resolve => setTimeout(resolve, 450))
  })
  if (kind === "book A to B to A") { smShow(view, "book-b", smBookB()); smShow(view, "book-a", fixture()) }
  if (kind === "Discard then new source" || kind === "book A to B to A") smTreeText("keep", "New words")
  expect(screen.queryByText(MIRROR_NOTICE)).toBeNull()
  expect(sbKeepText()).toBe(kind === "direct successor" ? "First words" : "New words")
  const second = await smSave(2)
  if (kind === "direct successor") smExpectOrdinary(second, "New words")
  else expect(second).toEqual(smCommand("New words"))
  expect(screen.queryByText(MIRROR_NOTICE)).toBeNull()
})

it("mirror refusal recovery: a refused ordinary retry makes no further transition or automatic request", async () => {
  state.save
    .mockRejectedValueOnce(new ApiError("Raw server diagnostic", 409, MIRROR_UNSUPPORTED))
    .mockRejectedValueOnce(new ApiError("Raw server diagnostic", 409, MIRROR_UNSUPPORTED))
  smMount()
  smTreeText("keep", "Twice refused")
  expect(await smSave(1)).toEqual(smCommand("Twice refused"))
  await screen.findByText(MIRROR_NOTICE)
  mrSecondIsOrdinary(await smSave(2), "Twice refused")
  await mrWait()
  expect(state.save).toHaveBeenCalledTimes(2)
  expect(sbKeepText()).toBe("Twice refused")
  mrSecondIsOrdinary(await smSave(3), "Twice refused")
  expect(state.generate).not.toHaveBeenCalled()
})

// #1206 F1: a fixed-layout page is edited as its positioned render owner. The
// semantic tree (here pg001_sec002/003, with no pg001_sec001) is never mapped
// onto it by index or ID, and Storyboard never writes it.
function fixedFixture(): PageDetail {
  const semantic = (sectionId: string, nodeId: string, text: string, isPruned = false) => ({ sectionId, sectionType: "text_only", backgroundColor: "white", textColor: "black", pageNumber: 1, isPruned,
    nodes: [{ nodeId, role: "body_text", isPruned: false, text }] })
  const html = '<section data-section-id="pg001_sec001"><p data-id="pg001_p001">Rivers carry water.</p><p data-id="pg001_p002">Mountains are tall.</p></section>'
  return {
    pageId: "pg001", pageNumber: 1, versions: { sectioning: 3, rendering: 1 },
    sectioningTree: { reasoning: "semantic", sections: [semantic("pg001_sec002", "pg001_gp001_tx001", "Rivers carry water."), semantic("pg001_sec003", "pg001_gp002_tx001", "Mountains are tall.")] },
    renderTree: { status: "positioned", version: 1, sections: [{ sectionId: "pg001_sec001", sectionType: "fixed-layout-page", backgroundColor: "white", textColor: "black", pageNumber: 1, isPruned: false,
      nodes: [{ nodeId: "pg001_p001", role: "text", isPruned: false, text: "Rivers carry water." }, { nodeId: "pg001_p002", role: "text", isPruned: false, text: "Mountains are tall." }] }] },
    rendering: { sections: [{ sectionId: "pg001_sec001", sectionIndex: 0, sectionType: "fixed-layout-page", reasoning: "fixed", html }] },
  } as PageDetail
}
const fixedMount = (page = fixedFixture()) => (state.panel = null as never, render(<FloatingSaveProvider><StoryboardSectionDetail bookLabel="fixture" pageId="pg001" sectionIndex={0} page={page} /><LeaveProbe /></FloatingSaveProvider>))

it("#1206: a fixed page previews its positioned owner whatever the semantic order, and explains instead of semantic editing", async () => {
  fixedMount()
  await waitFor(() => expect(state.frame.html).toContain("Mountains are tall."))
  const shown = state.frame.html
  expect(shown).toContain('data-section-id="pg001_sec001"')
  // No semantic SectionEditPanel; the fixed panel explains and links instead.
  expect(state.panel).toBeNull()
  expect(screen.getByTestId("fixed-sectioning-note").textContent).toBe("Sectioning pg001")
  expect(screen.queryByText("No rendered content for this section")).toBeNull()
  cleanup()
  // Reordering (and pruning) the semantic sections changes nothing here.
  const reordered = fixedFixture()
  reordered.sectioningTree!.sections.reverse()
  reordered.sectioningTree!.sections[0].isPruned = true
  fixedMount(reordered)
  await waitFor(() => expect(state.frame.html).toBe(shown))
  expect(screen.queryByText("Section pruned from flow")).toBeNull()
})

it("#1206: the pruned banner follows the positioned owner, not a colliding semantic section", async () => {
  const page = fixedFixture()
  // Collision: the first semantic section reuses the positioned owner's ID and is pruned.
  page.sectioningTree!.sections[0] = { ...page.sectioningTree!.sections[0], sectionId: "pg001_sec001", isPruned: true }
  fixedMount(page)
  await waitFor(() => expect(state.frame.html).toContain("Mountains"))
  expect(screen.queryByText("Section pruned from flow")).toBeNull()
  cleanup()
  const pruned = fixedFixture()
  if (pruned.renderTree?.status === "positioned") pruned.renderTree.sections[0].isPruned = true
  fixedMount(pruned)
  await screen.findByText("Section pruned from flow")
  // No Restore: excluding or including a whole fixed page is not a Storyboard write.
  expect(screen.queryByRole("button", { name: "Restore" })).toBeNull()
})

it("#1206: an inline edit on a fixed page saves only the owner's rendering, never the semantic tree", async () => {
  fixedMount()
  await waitFor(() => expect(state.frame.onTextChanged).toBeTypeOf("function"))
  const edited = '<section data-section-id="pg001_sec001"><p data-id="pg001_p001">Rivers carry water to the ocean.</p><p data-id="pg001_p002">Mountains are tall.</p></section>'
  act(() => { state.frame.onTextChanged?.("pg001_p001", "Rivers carry water to the ocean.", edited) })
  fireEvent.click(screen.getByRole("button", { name: "Save" }))
  await waitFor(() => expect(state.save).toHaveBeenCalledTimes(1))
  const body = state.save.mock.calls[0][2] as Record<string, unknown>
  expect(body).not.toHaveProperty("sectioning")
  expect(body).not.toHaveProperty("renderingInSync")
  expect(body.rendering).toEqual({ sections: [{ ...fixedFixture().rendering!.sections[0], html: edited }] })
  expect(body).toMatchObject({ baseVersion: 3, renderingBaseVersion: 1 })
})

it("#1206: a fixed inline edit stays rendering-only even when a semantic leaf reuses the positioned paragraph ID", async () => {
  const page = fixedFixture()
  // Intentional collision: the semantic leaf carries the positioned paragraph's ID and the same text.
  page.sectioningTree!.sections[0].nodes[0] = { ...page.sectioningTree!.sections[0].nodes[0], nodeId: "pg001_p001" }
  const semanticBefore = JSON.stringify(page.sectioningTree)
  fixedMount(page)
  await waitFor(() => expect(state.frame.onTextChanged).toBeTypeOf("function"))
  const edited = '<section data-section-id="pg001_sec001"><p data-id="pg001_p001"><span style="font-size:18px">Rivers carry water to the ocean.</span></p><p data-id="pg001_p002">Mountains are tall.</p></section>'
  act(() => { state.frame.onTextChanged?.("pg001_p001", "Rivers carry water to the ocean.", edited) })
  fireEvent.click(screen.getByRole("button", { name: "Save" }))
  await waitFor(() => expect(state.save).toHaveBeenCalledTimes(1))
  const body = state.save.mock.calls[0][2] as Record<string, unknown>
  expect(body).not.toHaveProperty("sectioning")
  expect(body.rendering).toEqual({ sections: [{ ...fixedFixture().rendering!.sections[0], html: edited }] })
  expect(JSON.stringify(page.sectioningTree)).toBe(semanticBefore)
})

// #1206 approved policy: a fixed paragraph's segments carry text and line breaks only.
describe("#1206 fixed inline edits with formatting the segments cannot carry", () => {
  type WithCSS = { CSS?: { escape: (s: string) => string } }
  if (typeof (globalThis as WithCSS).CSS?.escape !== "function") {
    ;(globalThis as WithCSS).CSS = { escape: (s: string) => s.replace(/[^a-zA-Z0-9_-]/g, (c) => `\\${c}`) }
  }
  const segs = (text: string) => JSON.stringify([{ text, style: { "font-size": "18px" } }]).replace(/"/g, "&quot;")
  const run = (text: string) => `<span style="font-size:18px">${text}</span>`
  const SAVED = `<div id="content" data-section-id="pg001_sec001" style="position:relative;width:600px;height:800px"><p data-id="pg001_p001" data-segments="${segs("Rivers carry water.")}" style="position:absolute;top:60px;left:40px">${run("Rivers carry water.")}</p><p data-id="pg001_p002" data-segments="${segs("Mountains are tall.")}" style="position:absolute;top:140px;left:40px">${run("Mountains are tall.")}</p></div>`
  const MESSAGE = "This fixed-layout page can only save text and line-break edits. Remove the added formatting (such as bold or a new style), or discard the edit."
  const page = () => {
    const p = fixedFixture()
    p.rendering!.sections[0] = { ...p.rendering!.sections[0], html: SAVED }
    return p
  }
  // The frame splices the iframe's edited innerHTML through the real reconstruction.
  const typeInFrame = (source: string, edited: string) => {
    const html = reconstructHtmlWithEdit(source, "pg001_p001", edited)!
    act(() => { state.frame.onTextChanged?.("pg001_p001", "", html) })
    return html
  }

  it("keeps the bolded draft in the preview, explains it, and blocks every save path until the formatting is removed", async () => {
    fixedMount(page())
    await waitFor(() => expect(state.frame.onTextChanged).toBeTypeOf("function"))
    const bolded = typeInFrame(SAVED, `<span style="font-size:18px">Rivers carry <b>clear</b> water.</span>`)
    // Retained as typed in the live draft, with a visible explanation.
    await waitFor(() => expect(state.frame.html).toContain("<b>clear</b>"))
    expect(screen.getByRole("status").textContent).toContain(MESSAGE)
    const save = screen.getByRole("button", { name: "Save" })
    expect(save).toHaveProperty("disabled", true)
    fireEvent.click(save)
    // The leave dialog cannot save it either; it shows the same reason.
    expect(leaveAction.canSave).toBe(false)
    expect(leaveAction.disabledReason).toBe(MESSAGE)
    expect(state.save).not.toHaveBeenCalled()
    // An ordinary re-render keeps the draft.
    act(() => { state.frame.onSelectElement?.("pg001_p002", {} as DOMRect) })
    expect(state.frame.html).toContain("<b>clear</b>")
    // Removing the formatting (editing again from the draft) makes it savable.
    const fixed = typeInFrame(bolded, `<span style="font-size:18px">Rivers carry clear water.</span>`)
    await waitFor(() => expect(screen.queryByText(MESSAGE)).toBeNull())
    fireEvent.click(screen.getByRole("button", { name: "Save" }))
    await waitFor(() => expect(state.save).toHaveBeenCalledTimes(1))
    const body = state.save.mock.calls[0][2] as { rendering: { sections: { html: string }[] } }
    expect(body).not.toHaveProperty("sectioning")
    expect(body.rendering.sections[0].html).toBe(fixed)
    expect(fixed).not.toContain("<b>")
    expect(fixed).toContain(`data-segments="${segs("Rivers carry clear water.")}"`)
  })

  it("Discard drops the unsupported draft and its explanation without writing", async () => {
    fixedMount(page())
    await waitFor(() => expect(state.frame.onTextChanged).toBeTypeOf("function"))
    typeInFrame(SAVED, `<span style="font-size:18px">Rivers carry <i>cold</i> water.</span>`)
    await screen.findByText(MESSAGE)
    act(() => { leaveAction.discardAll() })
    await waitFor(() => expect(screen.queryByText(MESSAGE)).toBeNull())
    expect(state.frame.html).toBe(SAVED)
    expect(state.save).not.toHaveBeenCalled()
  })

  it("a supported line-break edit saves with segments that follow it", async () => {
    fixedMount(page())
    await waitFor(() => expect(state.frame.onTextChanged).toBeTypeOf("function"))
    const broken = typeInFrame(SAVED, `<span style="font-size:18px">Rivers carry<br>water.</span>`)
    expect(screen.queryByText(MESSAGE)).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Save" }))
    await waitFor(() => expect(state.save).toHaveBeenCalledTimes(1))
    const body = state.save.mock.calls[0][2] as { rendering: { sections: { html: string }[] } }
    expect(body.rendering.sections[0].html).toBe(broken)
    expect(broken).toContain(`data-segments="${segs("Rivers carry\nwater.")}"`)
  })
})

it("#1206 B1: a positioned owner offers no semantic prune or role controls; the header toggle is disabled with the fixed-layout reason", async () => {
  const reason = "This page uses a fixed layout drawn from the PDF. Merging, splitting, duplicating, deleting or excluding it isn’t available in Storyboard. Edit its sections in Sectioning."
  for (const pruned of [false, true]) {
    const header = document.createElement("div"); document.body.appendChild(header); state.headerSlot = header
    try {
      const page = fixedFixture()
      if (pruned && page.renderTree?.status === "positioned") page.renderTree.sections[0].isPruned = true
      fixedMount(page)
      await waitFor(() => expect(state.frame.onSelectElement).toBeTypeOf("function"))
      // The real header toggle: never an enabled Prune/Restore on a positioned owner.
      expect(header.querySelector('button[title="Prune section from flow"]')).toBeNull()
      expect(header.querySelector('button[title="Restore section to flow"]')).toBeNull()
      const toggle = header.querySelector<HTMLButtonElement>(`button[title="${reason}"]`)
      expect(toggle).not.toBeNull()
      expect(toggle!.disabled).toBe(true)
      fireEvent.click(toggle!)
      expect(screen.queryByRole("button", { name: "Save" })).toBeNull()
      // The real element toolbar props: no semantic prune or text-role action; Delete stays.
      act(() => state.frame.onSelectElement!("pg001_p002", new DOMRect(), "p"))
      const props = await waitFor(() => {
        const elementProps = (state.style as { elementProps?: Record<string, unknown> }).elementProps
        expect(elementProps?.onDelete).toBeTypeOf("function")
        return elementProps!
      })
      expect(props.onTogglePrune).toBeUndefined()
      expect(props.onChangeTextType).toBeUndefined()
    } finally { cleanup(); header.remove(); state.headerSlot = null }
  }
})

it("#1206: deleting a positioned element edits only the owner's rendering, never a semantic section", async () => {
  fixedMount()
  await waitFor(() => expect(state.frame.onSelectElement).toBeTypeOf("function"))
  act(() => state.frame.onSelectElement!("pg001_p002", new DOMRect(), "p"))
  const props = await waitFor(() => {
    const elementProps = (state.style as { elementProps?: { onDelete?: (id: string) => void } }).elementProps
    expect(elementProps?.onDelete).toBeTypeOf("function")
    return elementProps!
  })
  act(() => props.onDelete!("pg001_p002"))
  fireEvent.click(screen.getByRole("button", { name: "Save" }))
  await waitFor(() => expect(state.save).toHaveBeenCalledTimes(1))
  const body = state.save.mock.calls[0][2] as { sectioning?: unknown; rendering: { sections: Array<{ sectionId: string; html: string }> } }
  expect(body.sectioning).toBeUndefined()
  expect(body.rendering.sections.map(section => section.sectionId)).toEqual(["pg001_sec001"])
  expect(body.rendering.sections[0].html).not.toContain("pg001_p002")
  expect(body.rendering.sections[0].html).toContain("pg001_p001")
})
