// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import type { ReactNode } from "react"
import type { BookPageDef } from "../../shared/bookpage/BookPageScreen"
import type { PendingUpload } from "../useVideoUploads"

const state = vi.hoisted(() => ({ def: null as unknown }))
vi.mock("@lingui/core/macro", async () => (await import("@/components/app/screens/pipeline/sharing/linguiMock")).coreMacro)
vi.mock("@lingui/react/macro", async () => (await import("@/components/app/screens/pipeline/sharing/linguiMock")).reactMacro)
vi.mock("@/components/pipeline/pipeline-i18n", () => ({ getStageLabelI18n: (slug: string) => slug }))
vi.mock("@/lib/section-constants", () => ({ getSectionTypeLabel: (type: string) => type }))
vi.mock("@/components/ui/sonner", () => ({ toast: vi.fn() }))
vi.mock("../../shared/results/ResultsStatusRow", () => ({ ResultsStatusRow: () => null }))
vi.mock("@/components/pipeline/stages/sign-language/components/SectionAssignmentCombobox", () => ({
  SectionAssignmentCombobox: ({ trigger, onAssign }: { trigger: ReactNode; onAssign: (id: string) => void }) => <span onClick={() => onAssign("s1")}>{trigger}</span>,
}))
vi.mock("../../shared/bookpage/BookPageScreen", () => ({
  BookPageScreen: ({ def }: { def: BookPageDef<string> }) => {
    state.def = def
    return (
      <>
        {def.header.actions}
        {def.groups?.flatMap((group) => group.items.map((item) => def.renderItem?.(item.key, false, () => {})))}
      </>
    )
  },
}))
const { toast } = await import("@/components/ui/sonner")
const { SignLanguagePageByPage } = await import("./SignLanguagePageByPage")

const section = (id: string, index: number, more = {}) => ({ sectionId: id, sectionIndex: index, sectionType: "text_only", isActivity: false, isPruned: false, textPreview: `words of ${id}`, ...more })
const page = (n: number, sections: unknown[]) => ({ pageId: `pg00${n}`, pageNumber: n, sections })
const pages = [page(1, [section("s1", 0), section("cut", 1, { isPruned: true }), section("s2", 2)]), page(2, [section("s3", 0)])]
const video = (id: string, sectionId: string | null) => ({ videoId: id, sectionId, originalName: `${id}.mp4` })
const NUMBER: Record<string, number> = { s1: 1, s2: 1, s3: 2 }

const spies = { onUpload: vi.fn(), onDropFiles: vi.fn(), onAssign: vi.fn(), onManage: vi.fn() }
function show(videos: ReturnType<typeof video>[], pending: Partial<PendingUpload>[] = []) {
  const model = {
    videos,
    sections: [],
    sectionById: new Map(Object.keys(NUMBER).map((id) => [id, { pageNumber: NUMBER[id] }])),
    pageOf: (of: { sectionId: string | null }) => NUMBER[of.sectionId ?? ""] ?? null,
    isOrphan: (of: { sectionId: string | null }) => !!of.sectionId && !NUMBER[of.sectionId],
  }
  const props = { stepProps: { label: "book", plugin: { slug: "sign-language", hex: "#000" }, pages }, model, loading: false, canUpload: true, uploadReason: null, uploading: false, pending, assigningId: null, saveError: null, onRemove: vi.fn(), onRemoveAll: vi.fn(), onPlay: vi.fn(), onRetry: vi.fn(), onDismiss: vi.fn(), dialogs: null, ...spies }
  render(<SignLanguagePageByPage {...(props as unknown as Parameters<typeof SignLanguagePageByPage>[0])} />)
  return state.def as BookPageDef<string>
}
const row = (key: string) => within(document.querySelector<HTMLElement>(`[data-text-row="${key}"]`)!)

beforeEach(() => {
  vi.clearAllMocks()
  spies.onAssign.mockResolvedValue(undefined)
})
afterEach(cleanup)

it("lists every section that stays in the book, with or without a video", () => {
  const def = show([video("a", "s1")])
  expect(def.groups?.map((group) => [group.key, group.sub, group.marks.map((mark) => mark.words)])).toEqual([
    ["pg001", "1 video", ["1 without video"]],
    ["pg002", "0 videos", ["No video yet"]],
  ])
  expect(def.needs.flatMap((group) => group.items.flatMap((item) => (item.need ? [item.need.text] : [])))).toEqual(["Section 2 · words of s2", "words of s3"])
  expect(def.copy.title).toBe("2 sections have no video")
})

it("goes on to the next section without a video from where the person is, and round again at the end", () => {
  const after = show([video("a", "s2")]).check!.next!.after
  expect([after("s1"), after("s2"), after("s3")]).toEqual(["s3", "s3", "s1"])
})

it("has no next one when the only section left is picked, or its video is on its way", () => {
  expect(show([video("a", "s1"), video("b", "s2")]).check!.next!.after("s3")).toBeUndefined()
  cleanup()
  expect(show([video("a", "s1"), video("b", "s2")], [{ id: "u", name: "c.mp4", target: "s3", state: "uploading" }]).check!.next!.after("s1")).toBeUndefined()
})

it("adds a video straight to a section, chosen or dropped", () => {
  show([])
  fireEvent.click(row("s2").getByRole("button", { name: "Add a video to Section 2" }))
  expect(spies.onUpload).toHaveBeenCalledWith("s2")
  const file = new File(["x"], "new.mp4", { type: "video/mp4" })
  fireEvent.drop(document.querySelector('[data-add-video="s2"]')!, { dataTransfer: { types: ["Files"], files: [file] } })
  expect(spies.onDropFiles).toHaveBeenCalledWith([file], "s2")
})

it("moves a video onto a section that has one: the old one is not placed any more, once the new one is there", async () => {
  show([video("a", "s1"), video("b", "s3")])
  fireEvent.click(row("s3").getByRole("button", { name: "Section for b.mp4" }))
  expect(spies.onAssign.mock.calls).toEqual([["b", "s1"]])
  expect(toast).not.toHaveBeenCalled()
  await waitFor(() => expect(toast).toHaveBeenCalledWith("“a.mp4” is not placed any more"))
  expect(spies.onAssign.mock.calls).toEqual([["b", "s1"], ["a", null]])
})

it("leaves the old video on its section, and says nothing, when the new one can't be placed", async () => {
  spies.onAssign.mockRejectedValue(new Error("busy"))
  show([video("a", "s1"), video("b", "s3")])
  fireEvent.click(row("s3").getByRole("button", { name: "Section for b.mp4" }))
  await new Promise((done) => setTimeout(done, 20))
  expect(spies.onAssign.mock.calls).toEqual([["b", "s1"]])
  expect(toast).not.toHaveBeenCalled()
})

it("puts the videos that are not placed first, and offers them the first section without a video", () => {
  const def = show([video("a", "s1"), video("loose", null), video("lost", "gone")])
  expect(def.groups?.[0].items.map((item) => item.key)).toEqual(["loose", "lost"])
  expect(def.needs.map((group) => group.key)).toEqual(["pg001", "pg002"])
  fireEvent.click(row("loose").getByRole("button", { name: "Put on page 1, section 2" }))
  expect(spies.onAssign).toHaveBeenCalledWith("loose", "s2")
  expect(row("lost").getByText(/Its section was removed/)).toBeTruthy()
})

it("says on the section that its video didn't arrive", () => {
  const def = show([], [{ id: "u", name: "c.mp4", target: "s1", state: "failed", retryable: true, error: "Too big" }])
  expect(row("s1").getByText("Couldn't add the video")).toBeTruthy()
  expect(row("s1").getByRole("button", { name: "Try again" })).toBeTruthy()
  expect(def.groups?.[0].marks.map((mark) => mark.kind)).toEqual(["failed", "missing"])
})

it("says which of two videos on one section readers see", () => {
  show([video("old", "s1"), video("new", "s1")])
  expect(row("s1").getByText("Plays on this section").closest("[data-video]")?.getAttribute("data-video")).toBe("new")
})
