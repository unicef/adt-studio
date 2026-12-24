// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { cleanup, render } from "@testing-library/react"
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
vi.mock("../../shared/queries", () => ({ useEasyRead: () => ({ data: { live: false } }) }))
vi.mock("@/components/pipeline/pipeline-i18n", () => ({ getStageLabelI18n: (value: string) => value }))
vi.mock("@/components/app/screens/pipeline/runs/useRunActivity", () => ({ useStageActivity: () => ({ isActive: false }) }))
vi.mock("@/hooks/use-api-key", () => ({ useApiKey: () => ({ apiKey: "key" }) }))
vi.mock("@/hooks/use-book-run", () => ({ useBookRun: () => ({ stageState: () => "done", isRunning: false }) }))
vi.mock("@/components/pipeline/components/floating-save", () => ({ useFloatingSaveDirtyEntries: () => [] }))
vi.mock("@/hooks/use-outputs", () => ({ useOutputs: () => ({ data: { outputs: state.outputs, missingStages: ["easy-read"] } }) }))
const { EasyReadPageByPage } = await import("./EasyReadPageByPage")

afterEach(cleanup)

const output = (id: string, pageIds: string[], more = {}) => ({ identity: { kind: "easy-read", id: `${id}_easy_read` }, signature: "s", contentHash: "c", usable: true, current: true, protected: false, manual: false, excluded: false, missing: false, updateNeeded: false, warnings: [], pageIds, sectionIds: [], sourceText: `source ${id}`, ...more })
const entry = (id: string, more = {}) => ({ sourceId: id, easyReadId: `${id}_easy_read`, originalText: `source ${id}`, text: `easy ${id}`, ...more })
const block = (page: number, section: number, entries: unknown[]) => ({ pageId: `pg00${page}`, pageNumber: page, sectionId: `pg00${page}_sec00${section}`, sectionIndex: section - 1, sectionType: "text", entries })
const show = (failed: string[] = []) => {
  const props = {
    stepProps: { label: "book", plugin: { slug: "easy-read", hex: "#000" }, pages: [1, 2, 3].map((n) => ({ pageId: `pg00${n}`, pageNumber: n, imageCount: 0 })), frame: {} },
    loading: false,
    edits: { blocks: [block(1, 1, [entry("a"), entry("shared")]), block(2, 1, [entry("shared"), entry("mine", { source: "manual" })])], editedKeys: new Set(), saving: false, saveError: null, lastChange: null, updateEntry: () => {}, save: () => {} },
    surface: { locked: false, retry: { run: () => {}, canRun: true, reason: null }, marks: { isFailed: (id: string) => failed.includes(id) }, dialogs: null },
    versionPicker: null,
  } as unknown as Parameters<typeof EasyReadPageByPage>[0]
  render(<QueryClientProvider client={new QueryClient()}><EasyReadPageByPage {...props} /></QueryClientProvider>)
  return state.def as BookPageDef<string>
}

it("counts a text that two pages use once, and lists the ones no run has written", () => {
  state.outputs = [
    output("shared", ["pg001", "pg002"], { current: false, updateNeeded: true }),
    output("mine", ["pg002"], { manual: true, protected: true, current: false, warnings: [{ reason: "source-changed" }] }),
    output("new", ["pg003"], { missing: true, usable: false }),
    // Nothing to write from: no row, and Update leaves it out.
    output("blank", ["pg003"], { missing: true, usable: false, sourceText: "" }),
  ]
  const { groups, needs, review, copy } = show(["pg003"])
  expect(groups?.map((group) => [group.title, group.sub, group.marks.map((mark) => `${mark.kind}: ${mark.words}`)])).toEqual([
    ["Page 1", "2 texts", ["check: 1 to check"]],
    ["Page 2", "2 texts", ["check: 2 to check"]],
    ["Page 3", "1 text", ["failed: Couldn't write", "missing: 1 not written"]],
  ])
  expect(needs.flatMap((group) => group.items.map((item) => item.key))).toEqual(["pg001|shared_easy_read", "pg002|mine_easy_read", "pg003|new_easy_read"])
  expect(copy.title).toBe("3 texts need you")
  expect(review.plan.update.map((item) => item.identity.id)).toEqual(["shared_easy_read", "new_easy_read"])
  expect(review.updates).toBe(2)
})
