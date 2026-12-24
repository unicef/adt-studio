// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, cleanup, render } from "@testing-library/react"
import type { ReactNode } from "react"
import { afterEach, expect, it, vi } from "vitest"
import type { BookPageDef } from "../../shared/bookpage/BookPageScreen"

const state = vi.hoisted(() => ({ def: null as unknown, outputs: [] as unknown[] }))
vi.mock("@lingui/core/macro", () => ({ msg: (strings: TemplateStringsArray) => ({ id: strings.join("") }), plural: (count: number, forms: { one: string; other: string }) => (count === 1 ? forms.one : forms.other).replace("#", String(count)) }))
vi.mock("@lingui/react/macro", () => ({
  Trans: ({ children }: { children: ReactNode }) => <>{children}</>,
  useLingui: () => ({ i18n: { locale: "en", _: (value: unknown) => String(value) }, t: (strings: TemplateStringsArray, ...values: unknown[]) => strings.reduce((text, part, index) => text + part + (values[index] ?? ""), "") }),
}))
vi.mock("../../shared/bookpage/BookPageScreen", () => ({ BookPageScreen: ({ def }: { def: unknown }) => { state.def = def; return null } }))
vi.mock("../../shared/pagebypage/help", () => ({ usePageByPageHelp: () => null }))
vi.mock("../../shared/results/ResultsStatusRow", () => ({ ResultsStatusRow: () => null }))
vi.mock("../../shared/results/SaveTick", () => ({ useReportSave: () => {} }))
vi.mock("./useSpeechTextSave", () => ({ useSpeechTextSave: () => ({ rows: new Map(), save: () => {}, undo: () => {}, source: {} }) }))
vi.mock("@/components/pipeline/stages/languages/components/WordTimestampViewer", () => ({ WordTimestampViewer: () => null }))
vi.mock("@/components/pipeline/pipeline-i18n", () => ({ getStageLabelI18n: (value: string) => value }))
vi.mock("@/hooks/use-api-key", () => ({ useApiKey: () => ({ apiKey: "key" }) }))
vi.mock("@/hooks/use-book-run", () => ({ useBookRun: () => ({ stageState: () => "done", isRunning: false }) }))
vi.mock("@/components/pipeline/components/floating-save", () => ({ useFloatingSaveDirtyEntries: () => [] }))
vi.mock("@/hooks/use-outputs", () => ({ useOutputs: () => ({ data: { outputs: state.outputs, missingStages: ["speech"] } }) }))
const { ReadAloudPageByPage } = await import("./ReadAloudPageByPage")
const { TextTypePicker } = await import("../../shared/bookpage/TextTypePicker")

afterEach(cleanup)

const output = (kind: string, id: string, more = {}) => ({ identity: { kind, id, language: "en", ...(kind === "preparation" ? {} : { voiceSlot: "primary" }) }, signature: "s", contentHash: "c", usable: true, current: true, protected: false, manual: false, excluded: false, missing: false, updateNeeded: false, warnings: [], pageIds: ["pg001"], sectionIds: [], sourceText: id, ...more })
const from = (kind: string, id: string) => ({ current: false, warnings: [{ reason: "upstream", source: output(kind, id).identity }] })
const row = (id: string, more = {}) => ({ id, pageId: id.slice(0, 5), text: `text ${id}`, baseText: "", category: "text", audio: { textId: id, fileName: `${id}.mp3` }, state: "ready", ...more })
const show = (rows: unknown[], model = {}) => {
  const props = {
    stepProps: { label: "book", plugin: { slug: "speech", hex: "#000" }, pages: [1, 2].map((n) => ({ pageId: `pg00${n}`, pageNumber: n, imageCount: 0 })), frame: {} },
    model: { language: "en", languages: ["en"], madeWith: () => undefined, rows, counts: { missing: 2, failed: 0 }, speechById: new Map(), voices: { primary: {}, secondary: {}, hasSecondary: false }, slot: "primary", audio: { timestampsById: {}, errorFor: () => undefined, generate: {}, transcribe: {} }, exclusions: { toggle: () => {}, exclusionFor: () => ({}), excludedIdSet: new Set() }, isBase: true, audioFolder: "en", baseAudioFolder: "en", baseDurations: new Map(), ...model },
    loading: false, ability: { locked: false }, busy: {}, again: { run: () => {}, canRun: true }, bulk: { items: [], note: null },
  } as unknown as Parameters<typeof ReadAloudPageByPage>[0]
  render(<QueryClientProvider client={new QueryClient()}><ReadAloudPageByPage {...props} /></QueryClientProvider>)
  return state.def as BookPageDef<string>
}

it("counts a clip once, whatever its outputs need, and the list is what Update writes plus the person's edits", () => {
  state.outputs = [
    output("audio", "pg001_a", { updateNeeded: true }), output("timestamps", "pg001_a", from("audio", "pg001_a")),
    output("preparation", "pg001_b", { manual: true, protected: true, current: false, warnings: [{ reason: "source-changed" }] }), output("audio", "pg001_b", from("preparation", "pg001_b")),
    output("audio", "pg002_c", { missing: true, usable: false }), output("timestamps", "pg002_c", { missing: true, usable: false }),
    // Not read aloud: the person said so, so it needs nothing.
    output("audio", "pg002_d", { missing: true, usable: false }),
    // Its wording could be kept, but it has no audio to keep.
    output("preparation", "pg002_e", { current: false, warnings: [{ reason: "preparation-missing" }] }), output("audio", "pg002_e", { missing: true, ...from("preparation", "pg002_e"), usable: false }),
  ]
  const { groups, needs, review, copy } = show([row("pg001_a"), row("pg001_b"), row("pg002_c", { audio: undefined, state: "missing" }), row("pg002_d", { audio: undefined, state: "muted" }), row("pg002_e", { audio: undefined, state: "failed", failure: "429" })])
  expect(groups?.map((group) => [group.title, group.sub, group.marks.map((mark) => `${mark.kind}: ${mark.words}`)])).toEqual([
    ["Page 1", "2 clips", ["check: 2 to check"]],
    ["Page 2", "3 clips · 1 skipped", ["failed: 1 failed", "missing: 1 no audio"]],
  ])
  expect(needs.flatMap((group) => group.items.flatMap((item) => (item.need ? [`${item.key}: ${item.need.mark.words}`] : [])))).toEqual(["pg001_a: Out of date", "pg001_b: Check your edit", "pg002_c: No audio", "pg002_e: Couldn't make audio"])
  expect(copy.title).toBe("4 clips need you")
  expect(review.updates).toBe(3)
  expect(review.keeps).toBe(1)
  expect([...new Set(review.plan.update.map((item) => item.identity.id))].sort()).toEqual(["pg001_a", "pg002_c", "pg002_e"].sort())
})

it("shows one text type, with the chips counted for it, and carries the bulk actions in its menu", () => {
  state.outputs = []
  const missing = { audio: undefined, state: "missing" }
  const def = show([row("pg001_a", missing), row("pg001_im001", { ...missing, category: "captions" }), row("pg002_im001", { category: "captions" })])
  const chip = (value: string) => (state.def as BookPageDef<string>).header.chips?.options.find((option) => option.value === value)?.count
  expect(def.header.menu).toEqual([])
  expect(chip("missing")).toBe(2)
  const picker = (def.header.picker as { props: { children: { type: unknown; props: { value: string; onChange: (next: string) => void } }[] } }).props.children.find((child) => child && child.type === TextTypePicker)
  act(() => picker?.props.onChange("captions"))
  const next = state.def as BookPageDef<string>
  expect(next.groups?.flatMap((group) => group.items.map((item) => item.key))).toEqual(["pg001_im001", "pg002_im001"])
  expect(chip("missing")).toBe(1)
  // What needs the person doesn't follow the filter.
  act(() => next.onShowAll())
  expect((state.def as BookPageDef<string>).groups?.flatMap((group) => group.items)).toHaveLength(3)
})

it("offers to see every clip that looks like a page number, with a chip only while they show", () => {
  state.outputs = []
  const def = show([row("pg001_a", { baseText: "12" }), row("pg001_b", { baseText: "A text" })])
  const chip = () => (state.def as BookPageDef<string>).header.chips?.options.find((option) => option.value === "numbers")
  expect(chip()).toBeUndefined()
  act(() => (def.question as { props: { onSee: () => void } }).props.onSee())
  expect(chip()?.count).toBe(1)
  expect((state.def as BookPageDef<string>).groups?.flatMap((group) => group.items.map((item) => item.key))).toEqual(["pg001_a"])
})

it("gives a clip its original only in a translated language, with a player where the original has one", () => {
  state.outputs = []
  const rows = [row("pg001_a", { baseText: "Hello", baseAudio: { fileName: "a.mp3" } }), row("pg001_b", { baseText: "Bye", state: "muted" })]
  const original = (id: string) => ((state.def as BookPageDef<string>).renderItem?.(id, false, () => {}) as unknown as { props: { original?: { silent: boolean; duration: number } } }).props.original
  show(rows)
  expect(original("pg001_a")).toBeUndefined()
  cleanup()
  show(rows, { isBase: false, language: "fr", baseDurations: new Map([["pg001_a", 4]]) })
  expect(original("pg001_a")).toMatchObject({ silent: false, duration: 4 })
  expect(original("pg001_b")).toMatchObject({ silent: true })
})
