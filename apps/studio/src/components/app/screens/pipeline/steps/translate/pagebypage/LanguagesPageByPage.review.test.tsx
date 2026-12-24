// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, cleanup, render } from "@testing-library/react"
import type { ReactNode } from "react"
import { afterEach, expect, it, vi } from "vitest"
import type { BookPageDef } from "../../shared/bookpage/BookPageScreen"

const state = vi.hoisted(() => ({ def: null as unknown, running: false }))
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
vi.mock("../useTranslationSave", () => ({ useTranslationSave: () => ({ rows: new Map(), save: () => {}, undo: () => {} }) }))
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
const show = () => {
  render(<QueryClientProvider client={new QueryClient()}><LanguagesPageByPage {...props} /></QueryClientProvider>)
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
