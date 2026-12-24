// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, cleanup, render } from "@testing-library/react"
import type { ReactNode } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { BookPageDef } from "../../shared/bookpage/BookPageScreen"

const state = vi.hoisted(() => ({ def: null as unknown, running: false, ai: null as unknown }))
vi.mock("@lingui/core/macro", () => ({ msg: (strings: TemplateStringsArray) => ({ id: strings.join("") }), plural: (count: number, forms: { one: string; other: string }) => (count === 1 ? forms.one : forms.other).replace("#", String(count)) }))
vi.mock("@lingui/react/macro", () => ({
  Trans: ({ children }: { children: ReactNode }) => <>{children}</>,
  useLingui: () => ({ i18n: { locale: "en", _: (value: unknown) => String(value) }, t: (strings: TemplateStringsArray, ...values: unknown[]) => strings.reduce((text, part, index) => text + part + (values[index] ?? ""), "") }),
}))
vi.mock("../../shared/bookpage/BookPageScreen", () => ({ BookPageScreen: ({ def }: { def: unknown }) => { state.def = def; return null } }))
vi.mock("../../shared/pagebypage/help", () => ({ usePageByPageHelp: () => null }))
vi.mock("../../shared/results/ResultsStatusRow", () => ({ ResultsStatusRow: () => null }))
vi.mock("../../shared/results/SaveTick", () => ({ useReportSave: () => {} }))
vi.mock("../../shared/StepVersionPicker", () => ({ StepVersionPicker: () => null }))
vi.mock("../../shared/versionDiffs", () => ({ translationVersionDiff: () => null }))
const saved = vi.hoisted(() => vi.fn())
vi.mock("../useTranslationSave", () => ({ useTranslationSave: () => ({ rows: new Map(), save: saved, undo: () => {} }) }))
vi.mock("../review/useTranslationReview", () => ({ useTranslationReview: () => state.ai }))
vi.mock("../useTranslationSaveSource", () => ({ useTranslationSaveSource: () => null }))
vi.mock("@/components/pipeline/pipeline-i18n", () => ({ getStageLabelI18n: (value: string) => value }))
vi.mock("@/components/app/screens/pipeline/runs/useRunActivity", () => ({ useStageActivity: () => ({ isActive: state.running }) }))
vi.mock("@/components/app/screens/pipeline/runs/useRerunConfirm", () => ({ useRerunConfirm: () => ({ request: () => {}, canRun: true, disabledReason: null, dialogs: null }) }))
vi.mock("@/components/app/screens/pipeline/runs/useStageRerun", () => ({ useStageRerun: () => ({}) }))
vi.mock("@/hooks/use-api-key", () => ({ useApiKey: () => ({ apiKey: "key" }) }))
vi.mock("@/hooks/use-book-run", () => ({ useBookRun: () => ({ stageState: () => "done", isRunning: state.running }) }))
vi.mock("@/components/pipeline/components/floating-save", () => ({ useFloatingSaveDirtyEntries: () => [] }))
const flagged = (id: string, more = {}) => ({ identity: { kind: "translation", id, language: "fr" }, signature: "s", contentHash: "c", usable: true, current: false, protected: false, manual: false, excluded: false, missing: false, updateNeeded: true, warnings: [], pageIds: ["pg001"], sectionIds: [], ...more })
const outputs = [flagged("pg001_t1"), flagged("pg001_t2", { missing: true, updateNeeded: false }), flagged("pg002_t1", { missing: true, updateNeeded: false }), flagged("pg003_t1"),
  // The picture has no description yet, so the screen has no row for its translation.
  flagged("pg003_im001", { missing: true, updateNeeded: false }), flagged("pg003_im002", { identity: { kind: "image-translation", id: "pg003_im002", language: "fr" }, pageIds: ["pg003"] })]
vi.mock("@/hooks/use-outputs", () => ({ useOutputs: () => ({ data: { outputs, missingStages: ["translate"] } }) }))
// "pg001_t3" was translated and then cleared by the person: theirs, so Update leaves it alone.
outputs.push(flagged("pg001_t3", { missing: true, updateNeeded: false, usable: false, manual: true, protected: true, text: "" }))
const { LanguagesPageByPage } = await import("./LanguagesPageByPage")

type Found = { entry_id: string; acceptable: boolean; rationale: string; issue_types?: string[]; suggested_text?: string; translated_text?: string }
const ai = (items: Found[], more = {}) => {
  const needsAttention = items.filter((item) => !item.acceptable).length
  return { enabled: true, items: new Map(items.map((item) => [item.entry_id, item])), counts: { total: items.length, needsAttention, acceptable: items.length - needsAttention, acceptedAnyway: 0 }, hasResults: items.length > 0, isStale: false, failed: false, task: null, reviewing: false, canReview: true, runError: null, acceptFailed: null, applied: new Map(), accepting: null, run: vi.fn(), acceptAnyway: vi.fn(), markApplied: vi.fn(), unmarkApplied: vi.fn(), ...more }
}
const bad = (id: string, more = {}): Found => ({ entry_id: id, acceptable: false, rationale: "why", issue_types: ["fluency"], suggested_text: "better", ...more })
beforeEach(() => {
  state.ai = { ...ai([]), enabled: false }
})
afterEach(cleanup)

const text = (id: string) => ({ id, text: `source ${id}` })
const props = {
  stepProps: { label: "book", plugin: { slug: "translate", hex: "#000" }, pages: [1, 2, 3].map((n) => ({ pageId: `pg00${n}`, pageNumber: n, imageCount: 0 })), frame: {} },
  data: {
    languages: ["en", "fr"], baseLanguage: "en", easyRead: [], translatedImages: new Map([["pg003_im002::fr", "pg003_im002_tr_fr"]]),
    catalog: { entries: ["pg001_t1", "pg001_t2", "pg001_t3", "pg002_t1", "pg003_t1"].map(text), translations: { fr: { version: 1, entries: [text("pg001_t1"), { id: "pg001_t3", text: "", source: "manual" }, text("pg003_t1")] } } },
  },
  done: true, loading: false,
} as unknown as Parameters<typeof LanguagesPageByPage>[0]
const show = (more = {}) => {
  render(<QueryClientProvider client={new QueryClient()}><LanguagesPageByPage {...props} {...more} /></QueryClientProvider>)
  return state.def as BookPageDef<string>
}

it("says in words what each page needs, pictures too", () => {
  const { groups } = show()
  expect(groups?.map((group) => [group.title, group.sub, group.marks.map((mark) => `${mark.kind}: ${mark.words}`)])).toEqual([
    ["Page 1", "3 texts", ["check: 2 to check", "missing: 1 not translated"]],
    ["Page 2", "1 text", ["missing: 1 not translated"]],
    ["Page 3", "1 text, 1 picture", ["check: 2 to check"]],
  ])
})

it("lists what Update writes and the person's own edits, and nothing that has no row", () => {
  const { needs, review, copy } = show()
  const listed = needs.flatMap((group) => group.items.filter((item) => item.need).map((item) => item.key))
  expect(listed).toEqual(["text:pg001_t1", "text:pg001_t2", "text:pg001_t3", "text:pg002_t1", "picture:pg003_im002", "text:pg003_t1"])
  expect(copy.title).toBe("5 texts and 1 picture need you")
  // Changed and missing are written, the cleared text is not; the picture without a description is in neither.
  expect(review.updates).toBe(5)
  expect(review.plan.update.map((output) => output.identity.id).sort()).toEqual(["pg001_t1", "pg001_t2", "pg002_t1", "pg003_im002", "pg003_t1"])
})

it("with a type picked, the list under the page and its buttons are about that type only", () => {
  const all = show()
  const picker = (all.header.picker as unknown as { props: { children: { type: { name?: string }; props: { rows?: unknown; onChange: (next: string) => void } }[] } }).props.children.find((child) => child && child.props.rows)
  act(() => picker!.props.onChange("captions"))
  const { needs, listReview, review, copy } = state.def as BookPageDef<string>
  const listed = needs.flatMap((group) => group.items.filter((item) => item.need).map((item) => item.key))
  expect(listed).toEqual([])
  expect([listReview?.updates, listReview?.plan.replace.length]).toEqual([0, 0])
  expect(copy.settled).toBe("Nothing left to check in this type of text")
  // The header's own "Translate again" is still about the whole language.
  expect(review.updates).toBe(5)
})

// Nothing for the step itself: every text is translated and up to date.
const clean = { data: { ...(props as unknown as { data: object }).data, catalog: { entries: ["pg002_t9", "pg003_t9"].map(text), translations: { fr: { version: 1, entries: [text("pg002_t9"), text("pg003_t9")] } } }, translatedImages: new Map() } }
const listed = (def: BookPageDef<string>) => def.needs.flatMap((group) => group.items.flatMap((item) => (item.need ? [`${item.key} ${item.need.mark.kind} ${item.need.mark.words}`] : [])))

it("a text the review found something in joins the list, and Update stays about the step's own", () => {
  state.ai = ai([bad("pg001_t1"), bad("pg002_t9")])
  const { needs, review, check } = show()
  // "pg001_t1" is out of date too: one line, with the step's own reason.
  expect(listed({ needs } as BookPageDef<string>).filter((line) => line.startsWith("text:pg001_t1"))).toEqual(["text:pg001_t1 check Out of date"])
  expect(review.updates).toBe(5)
  expect(check?.issues).toEqual(["text:pg001_t1"])
  expect(check?.again).toBeUndefined()
})

describe("with nothing left for the step itself", () => {
  const all = [...outputs]
  beforeEach(() => void outputs.splice(0))
  afterEach(() => void outputs.push(...all))

  it("lists what the review found, by its reason", () => {
    state.ai = ai([bad("pg002_t9"), { entry_id: "pg003_t9", acceptable: true, rationale: "fine" }])
    const def = show(clean)
    expect(listed(def)).toEqual(["text:pg002_t9 issue Fluency"])
    expect(def.groups?.map((group) => group.marks.map((mark) => mark.words))).toEqual([["1 to check"], []])
    expect(def.copy.title).toBe("1 text needs attention")
    expect(def.review.updates).toBe(0)
    expect([def.check?.note, def.check?.issues, def.check?.again?.label]).toEqual(["Review complete: 1 acceptable, 1 need attention.", ["text:pg002_t9"], "Review again"])
  })

  it("says how the review stands when it lists nothing", () => {
    const said = (more: object) => {
      state.ai = { ...ai([]), ...more }
      const { check } = show(clean)
      cleanup()
      return check && [check.title, check.progress, check.again?.label, check.settled]
    }
    expect(said({})).toBeUndefined()
    expect(said({ reviewing: true, task: { progressPercent: 45 } })).toEqual(["Reviewing translations…", 45, undefined, undefined])
    expect(said({ runError: "No key" })).toEqual(["The review couldn't run", undefined, "Try again", undefined])
    expect(said({ failed: true })).toEqual(["The last review didn't finish", undefined, "Review again", undefined])
    expect(said({ isStale: true })).toEqual(["The last review is out of date", undefined, "Review again", undefined])
    expect(said(ai([{ entry_id: "pg002_t9", acceptable: true, rationale: "ok" }, { entry_id: "pg003_t9", acceptable: true, rationale: "ok" }]))).toEqual(["All 2 reviewed translations are acceptable", undefined, undefined, true])
  })

  it("saves a suggestion as the person's text, and Undo puts the earlier one back", () => {
    const review = ai([bad("pg002_t9")])
    state.ai = review
    const def = show(clean)
    const { check, row } = (def.renderItem?.("text:pg002_t9", true, () => {}) as unknown as { props: { row: { target: string }; check: { onUse: (row: unknown, text: string) => void; onUndoUse: (row: unknown, before: string) => void } } }).props
    check.onUse(row, "better")
    expect(saved).toHaveBeenLastCalledWith("pg002_t9", "better", row.target)
    expect(review.markApplied).toHaveBeenCalled()
    check.onUndoUse({ ...row, target: "better" }, row.target)
    expect(saved).toHaveBeenLastCalledWith("pg002_t9", row.target, "better")
    expect(review.unmarkApplied).toHaveBeenCalledWith("pg002_t9")
  })
})
