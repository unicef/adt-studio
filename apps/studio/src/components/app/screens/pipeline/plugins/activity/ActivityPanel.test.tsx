// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import type { ReactNode } from "react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"

const { state, save, convert, present } = vi.hoisted(() => ({ state: { stored: {} as unknown, editing: {} as Record<string, unknown> }, save: vi.fn(), convert: vi.fn(), present: vi.fn() }))
vi.mock("@lingui/core/macro", () => ({ msg: (parts: TemplateStringsArray) => ({ id: parts.join("") }), plural: (count: number, words: Record<string, string>) => (count === 1 ? words.one : words.other).replace("#", String(count)) }))
vi.mock("@lingui/react/macro", () => ({
  Trans: ({ children }: { children: ReactNode }) => <>{children}</>,
  useLingui: () => ({ t: (parts: TemplateStringsArray, ...values: unknown[]) => String.raw({ raw: parts }, ...values) }),
}))
vi.mock("@/components/app/screens/pipeline/canvas/editing/CanvasEditing", () => ({ useCanvasEditing: () => state.editing }))
vi.mock("@/components/app/screens/pipeline/canvas/tools/StoryboardTools", () => ({ itemClass: "", menuClass: "" }))
vi.mock("@/hooks/use-pages", () => ({ usePage: () => ({ data: PAGE }) }))
vi.mock("@/hooks/use-api-key", () => ({ useApiKey: () => ({}), useBookStructuredTextAvailability: () => false }))
vi.mock("@/hooks/use-editable-activities", () => ({
  useEditableActivities: () => ({ data: state.stored, isPending: false }),
  useActivityStructure: () => STRUCTURE,
  useConvertEditableActivity: () => ({ mutate: convert, isPending: false }),
  useSetEditableActivityPresentation: () => ({ mutate: present, isPending: false }),
  useSaveEditableActivities: () => ({ mutateAsync: save, isPending: false }),
  useGenerateActivityFeedback: () => ({ mutate: vi.fn(), isPending: false }),
}))
vi.mock("@/components/pipeline/stages/storyboard/components/style-editor/controls/ColorPicker", () => ({ ColorPicker: () => null }))
vi.mock("@/components/pipeline/stages/storyboard/components/ReplaceFromBookDialog", () => ({ ReplaceFromBookDialog: () => null }))

const TYPE = "activity_multiple_choice"
const nodes = [{ nodeId: "q", role: "paragraph", text: "How far?", isPruned: false }]
const PAGE = {
  versions: { rendering: 2 },
  sectioningTree: { sections: [{ sectionType: TYPE, nodes }, { sectionType: "text_only", nodes: [] }] },
  rendering: { sections: [{ sectionIndex: 0, html: '<p data-id="q">How far?</p>' }] },
}
const STRUCTURE = { data: { activity: null, outline: null }, isPending: false, isFetching: false }
const steps = [
  { id: "s1", prompt: { text: "First question" }, options: [{ itemId: "item-1", text: { text: "a" }, correct: true }, { itemId: "item-2", text: { text: "b" }, correct: false }] },
  { id: "s2", prompt: { text: "Second question" }, options: [{ itemId: "item-3", text: { text: "c" }, correct: true }, { itemId: "item-4", text: { text: "d" }, correct: false }] },
]
const converted = (enabled = true, sourceRenderingVersion = 2) => ({ version: 1, paletteAccent: "#000000", activities: { "0": { kind: "multiple-choice", sectionType: TYPE, enabled, sourceRenderingVersion, steps } } })

const { ActivitySessionProvider, useActivitySession } = await import("@/components/app/screens/pipeline/canvas/activity/ActivitySession")
const { FloatingSaveProvider } = await import("@/components/pipeline/components/floating-save")
const { ActivityPanel } = await import("./ActivityPanel")
let session: NonNullable<ReturnType<typeof useActivitySession>>
function Probe() {
  session = useActivitySession()!
  return null
}
function open() {
  const client = new QueryClient()
  const tree = () => (
    <QueryClientProvider client={client}>
      <FloatingSaveProvider hideBar>
        <ActivitySessionProvider label="book">
          <Probe />
          <ActivityPanel label="book" />
        </ActivitySessionProvider>
      </FloatingSaveProvider>
    </QueryClientProvider>
  )
  const view = render(tree())
  act(() => session.show(0, "edit"))
  return () => view.rerender(tree())
}

beforeEach(() => {
  vi.clearAllMocks()
  save.mockResolvedValue({ version: 2 })
  state.stored = { version: 0, paletteAccent: "#000000", activities: {} }
  state.editing = { enabled: true, pageId: "p1", selection: null, focusedSection: 0, focusSection: vi.fn(), sectionTree: PAGE.sectioningTree, lockReason: null, dirty: false, saving: false, draftHtml: () => undefined, activityAnswers: () => ({}), frame: () => null, editActivityText: vi.fn(), editActivityAnswers: vi.fn(), save: vi.fn(), discard: vi.fn() }
})
afterEach(cleanup)

const question = () => screen.getByRole("textbox", { name: "Question" }) as HTMLTextAreaElement
const saveButton = () => screen.getByRole("button", { name: "Save activity" }) as HTMLButtonElement

it("changes a classic activity through the page, and converts it only when nothing is unsaved", () => {
  const draw = open()
  fireEvent.change(screen.getByDisplayValue("How far?"), { target: { value: "How long?" } })
  expect(state.editing.editActivityText).toHaveBeenCalledWith(0, "q", "How long?")
  state.editing = { ...state.editing, dirty: true }
  draw()
  expect((screen.getByRole("button", { name: "Convert to step-by-step" }) as HTMLButtonElement).disabled).toBe(true)
  fireEvent.click(saveButton())
  expect(state.editing.save).toHaveBeenCalled()
  state.editing = { ...state.editing, dirty: false }
  draw()
  fireEvent.click(screen.getByRole("button", { name: "Convert to step-by-step" }))
  expect(convert).toHaveBeenCalledWith(0, expect.anything())
})

it("goes back to the steps made before instead of making them again", () => {
  state.stored = converted(false)
  open()
  fireEvent.click(screen.getByRole("button", { name: "Convert to step-by-step" }))
  expect(convert).not.toHaveBeenCalled()
  expect(present).toHaveBeenCalledWith({ sectionIndex: 0, enabled: true }, expect.anything())
})

it("keeps unsaved steps when the panel closes, and saves them from outside it", async () => {
  state.stored = converted()
  open()
  expect(screen.getByRole("heading", { name: "Step-by-step activity" })).toBeTruthy()
  expect(saveButton().disabled).toBe(true)
  fireEvent.change(question(), { target: { value: "Changed" } })
  expect(session.draft).toMatchObject({ pageId: "p1", sectionIndex: 0 })
  fireEvent.click(screen.getByRole("button", { name: "Back to the section" }))
  expect(session.open).toBeNull()
  act(() => session.show(0, "edit"))
  expect(question().value).toBe("Changed")
  act(() => session.draft!.save())
  await waitFor(() => expect(save).toHaveBeenCalled())
  expect(save.mock.calls[0][0].activities["0"].steps[0].prompt).toEqual({ text: "Changed" })
})

it("shows one step at a time, and says when the page changed after its steps were made", () => {
  state.stored = converted(true, 1)
  open()
  expect(screen.getByText("The page was edited")).toBeTruthy()
  expect(question().value).toBe("First question")
  fireEvent.click(screen.getByRole("button", { name: /Second question/ }))
  expect(question().value).toBe("Second question")
  fireEvent.click(screen.getByRole("radio", { name: "Option 2 is the answer" }))
  expect(session.draft).toBeTruthy()
})

it("says the saved version is being tried while there are changes", () => {
  state.stored = converted()
  open()
  fireEvent.click(screen.getByRole("tab", { name: "Try it" }))
  expect(screen.queryByText("You are trying the saved version")).toBeNull()
  fireEvent.click(screen.getByRole("tab", { name: "Edit" }))
  fireEvent.change(question(), { target: { value: "Changed" } })
  fireEvent.click(screen.getByRole("tab", { name: "Try it" }))
  expect(screen.getByText("You are trying the saved version")).toBeTruthy()
})
