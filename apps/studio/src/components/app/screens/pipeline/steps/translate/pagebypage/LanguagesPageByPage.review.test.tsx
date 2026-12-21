// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { cleanup, render } from "@testing-library/react"
import type { ReactNode } from "react"
import { afterEach, expect, it, vi } from "vitest"
import type { PageListEntry } from "../../shared/pagebypage/PageList"

const state = vi.hoisted(() => ({ entries: null as unknown, banner: null as unknown, running: false }))
vi.mock("@lingui/core/macro", () => ({ msg: (strings: TemplateStringsArray) => ({ id: strings.join("") }), plural: (count: number, forms: { one: string; other: string }) => (count === 1 ? forms.one : forms.other).replace("#", String(count)) }))
vi.mock("@lingui/react/macro", () => ({
  Trans: ({ children }: { children: ReactNode }) => <>{children}</>,
  useLingui: () => ({ i18n: { locale: "en", _: (value: unknown) => String(value) }, t: (strings: TemplateStringsArray, ...values: unknown[]) => strings.reduce((text, part, index) => text + part + (values[index] ?? ""), "") }),
}))
vi.mock("../../shared/pagebypage/PageByPageScreen", () => ({ PageByPageScreen: ({ def }: { def: { entries: unknown; banner: ReactNode } }) => { state.entries = def.entries; return <>{def.banner}</> } }))
vi.mock("./LanguagesPageGroup", () => ({ LanguagesPageGroup: () => null }))
vi.mock("./LanguagesSkeleton", () => ({ LanguagesGroupsSkeleton: () => null }))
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
vi.mock("@/hooks/use-book-run", () => ({ useBookRun: () => ({ isRunning: state.running }) }))
vi.mock("@/components/pipeline/components/floating-save", () => ({ useFloatingSaveDirtyEntries: () => [] }))
const flagged = (id: string, more = {}) => ({ identity: { kind: "translation", id, language: "fr" }, signature: "s", contentHash: "c", usable: true, current: false, protected: false, manual: false, excluded: false, missing: false, updateNeeded: true, warnings: [], pageIds: ["pg001"], sectionIds: [], ...more })
const outputs = [flagged("pg001_t1"), flagged("pg001_t2", { missing: true, updateNeeded: false }), flagged("pg002_t1", { missing: true, updateNeeded: false }), flagged("pg003_t1")]
vi.mock("@/hooks/use-outputs", () => ({ useOutputs: () => ({ data: { outputs, missingStages: ["translate"] } }) }))
const { LanguagesPageByPage } = await import("./LanguagesPageByPage")

afterEach(cleanup)

const text = (id: string) => ({ id, text: `source ${id}` })
const props = {
  stepProps: { label: "book", plugin: { slug: "translate", hex: "#000" }, pages: [1, 2, 3].map((n) => ({ pageId: `pg00${n}`, pageNumber: n, imageCount: 0 })), frame: {} },
  data: {
    languages: ["en", "fr"], baseLanguage: "en", easyRead: [],
    catalog: { entries: ["pg001_t1", "pg001_t2", "pg002_t1", "pg003_t1"].map(text), translations: { fr: { version: 1, entries: [text("pg001_t1"), text("pg003_t1")] } } },
  },
  done: true, loading: false,
} as unknown as Parameters<typeof LanguagesPageByPage>[0]
const show = () => {
  const { container } = render(<QueryClientProvider client={new QueryClient()}><LanguagesPageByPage {...props} /></QueryClientProvider>)
  return { marks: (state.entries as PageListEntry[]).map((entry) => [entry.status, entry.statusLabel]), container }
}

it("gives a page one mark: may need attention wins, and its tooltip has both reasons", () => {
  const { marks, container } = show()
  expect(marks).toEqual([
    ["review", "1 translation may need attention · Some texts aren't translated yet"],
    ["partial", "Some texts aren't translated yet"],
    ["review", "1 translation may need attention"],
  ])
  expect(container.querySelector("[data-review-band]")?.textContent).toMatch(/4 translations · French/)
})
