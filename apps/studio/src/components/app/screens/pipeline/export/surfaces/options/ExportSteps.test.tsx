// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import type { OutputStatus } from "@adt/types"
import type { ExportFormat } from "@/components/pipeline/stages/export/export-formats"
import type { ExportFlow } from "../useExportFlow"

const state = vi.hoisted(() => ({
  toggleable: { glossary: true, readAloud: true, quizzes: false, signLanguage: false },
  isReady: true,
  coverage: null as unknown,
  outputs: { outputs: [] as unknown[], conflicts: [], ownershipWarnings: [] as unknown[] },
  hasSourcePdf: true,
  openWorkspace: vi.fn(),
  navigate: vi.fn(),
}))
vi.mock("@lingui/react/macro", async () => (await import("@/components/parts/testing/linguiMock")).linguiMock)
vi.mock("@lingui/core/macro", async () => ({
  ...(await import("@/components/parts/testing/linguiMock")).linguiCoreMock,
  plural: (count: number, forms: { one: string; other: string }) => (count === 1 ? forms.one : forms.other).replace("#", String(count)),
}))
vi.mock("@tanstack/react-router", () => ({ useNavigate: () => state.navigate }))
vi.mock("@/hooks/use-export-watcher", () => ({ exportFileExtension: () => ".zip", exportFileName: (label: string, format: string) => `${label}-${format}.zip` }))
vi.mock("@/hooks/use-export-features", () => ({
  useAllProjectFeatures: () => ({ isReady: state.isReady, failed: false, toggleable: state.toggleable, present: { captions: true, toc: true, easyRead: false } }),
}))
vi.mock("@/hooks/use-books", () => ({ useBook: () => ({ data: { title: "Raven", hasSourcePdf: state.hasSourcePdf } }) }))
const pages = Array.from({ length: 12 }, (_, index) => ({ pageId: `pg${index}`, pageNumber: index + 20, sections: [{ sectionId: `pg${index}_a` }, { sectionId: `pg${index}_b` }] }))
vi.mock("@/hooks/use-pages", () => ({ usePages: () => ({ data: pages }), usePageImage: () => ({ data: undefined }) }))
vi.mock("@/hooks/use-book-run", () => ({ useBookRun: () => ({ storyboardCoverage: state.coverage }) }))
vi.mock("@/hooks/use-outputs", () => ({ useOutputs: () => ({ data: state.outputs, error: null }) }))
vi.mock("@/components/pipeline/stages/export/ExportDialog", () => ({ useExportLanguages: () => ["en", "es"] }))
vi.mock("@/components/pipeline/stages/export/EpubGlossaryOptions", () => ({ EpubGlossaryOptions: () => null }))
vi.mock("@/components/pipeline/stages/export/components/FormatPicker", () => ({ FORMAT_ORDER: ["adt", "epub", "project"] }))
vi.mock("@/components/pipeline/stage-config", () => ({ STAGES: [] }))
vi.mock("@/components/pipeline/pipeline-i18n", () => ({ getStageLabelI18n: (slug: string) => ({ speech: "Read aloud", glossary: "Glossary" })[slug] ?? slug }))
vi.mock("@/components/app/screens/pipeline/shared/usePipelineNavigation", () => ({ usePipelineNavigation: () => ({ openWorkspace: state.openWorkspace }) }))
const { ExportSteps } = await import("./ExportSteps")

vi.stubGlobal("matchMedia", () => ({ matches: true }))

const onClose = vi.fn()
const start = vi.fn()
const setFormat = vi.fn()
const formats = { adt: { label: "Web Export" }, epub: { label: "EPUB Export" }, project: { label: "Project Archive" } }
const flow = (over: { format?: ExportFormat; watcher?: Partial<ExportFlow["watcher"]> } & Partial<Omit<ExportFlow, "watcher" | "format">> = {}) =>
  ({
    isPart: false,
    block: null,
    formats,
    format: "adt",
    setFormat,
    toggles: { glossary: true, readAloud: true, quizzes: true, signLanguage: true },
    setToggle: vi.fn(),
    languageOrder: null,
    setLanguageOrder: vi.fn(),
    newLanguages: [],
    ready: true,
    loadFailed: false,
    retryLoad: vi.fn(),
    start,
    ...over,
    watcher: { isPreparing: false, preparingFormat: null, error: null, saved: null, ...over.watcher },
  }) as unknown as ExportFlow
const open = (over?: Parameters<typeof flow>[0]) => {
  const at = (next: typeof over) => <ExportSteps flow={flow(next)} label="raven" onClose={onClose} />
  const { rerender } = render(at(over))
  return (next: typeof over) => rerender(at(next))
}
const next = () => fireEvent.click(screen.getByRole("button", { name: /^Next/ }))
const step = () => document.querySelector("[aria-current=step]")?.textContent

beforeEach(() => {
  vi.clearAllMocks()
  Object.assign(state, { isReady: true, coverage: null, outputs: { outputs: [], conflicts: [], ownershipWarnings: [] }, hasSourcePdf: true })
})
afterEach(cleanup)

it("goes through the three steps, moving the focus to each one's heading", () => {
  open()
  next()
  expect(document.activeElement?.textContent).toBe("Choose what goes in")
  expect(screen.getAllByText("Read aloud").length).toBeGreaterThan(0)
  next()
  expect(document.activeElement?.textContent).toBe("Ready to export")
  fireEvent.click(screen.getByRole("button", { name: "Export .zip" }))
  expect(start).toHaveBeenCalled()
  expect(onClose).toHaveBeenCalled()
})

it("offers only the archive while no page is built, and says why", () => {
  open({ block: "storyboard-missing", format: "project" })
  expect(screen.getByText("These formats need at least one built page.")).toBeTruthy()
  const enabled = screen.getAllByRole("radio").filter((radio) => !(radio as HTMLButtonElement).disabled)
  expect(enabled.map((radio) => radio.dataset.format)).toEqual(["project"])
  const blocked = screen.getAllByRole("radio")[0]
  expect(document.getElementById(blocked.getAttribute("aria-describedby")!)?.textContent).toContain("Build the storyboard first")
  fireEvent.click(screen.getByRole("button", { name: "Go to Storyboard" }))
  expect(onClose).toHaveBeenCalled()
  expect(state.openWorkspace).toHaveBeenCalled()
})

it("moves the choice with the arrow keys, over the formats that can be made", () => {
  open()
  const [first, second] = screen.getAllByRole("radio")
  first.focus()
  fireEvent.keyDown(first, { key: "ArrowDown" })
  expect(document.activeElement).toBe(second)
  expect(setFormat).toHaveBeenCalledWith("epub")
  fireEvent.keyDown(first.parentElement!, { key: "ArrowUp" })
  expect(setFormat).toHaveBeenLastCalledWith("adt")
})

it("says before the export which pages are not built and which sections can't be placed, by page number", () => {
  state.coverage = { complete: false, missingPages: ["pg11"], missingSections: [{ pageId: "pg3", sectionId: "x" }] }
  state.outputs.ownershipWarnings = [{ pageId: "pg5" }]
  open()
  next()
  next()
  const body = document.body.textContent!
  expect(body).toContain("Storyboard output is missing on 2 page(s) (showing up to 20): 31, 23.")
  expect(body).toContain("Some rendered sections on 25 have no verified section owner")
  expect(body).not.toMatch(/pg\d/)
})

it("opens the items needing attention in place, with page numbers and the real reasons", () => {
  const output = (over: Partial<OutputStatus>): OutputStatus =>
    ({ identity: { kind: "translation", id: "a", language: "es" }, usable: true, current: true, manual: false, protected: false, excluded: false, missing: false, updateNeeded: false, warnings: [], pageIds: [], sectionIds: [], included: true, ...over }) as OutputStatus
  state.outputs.outputs = [
    output({ sourceText: "The raven sings", manual: true, protected: true, warnings: [{ reason: "source-changed" }], pageIds: ["pg1"], sectionIds: ["pg1_b"] } as Partial<OutputStatus>),
    output({ identity: { kind: "audio", id: "b", language: "es" } as OutputStatus["identity"], sourceText: "No voice", missing: true, usable: false, included: false, pageIds: ["pg2"] } as Partial<OutputStatus>),
    output({ sourceText: "Left out of this export", excluded: true, missing: true }),
  ]
  open()
  next()
  next()
  expect(screen.getByText("Items needing attention: 2")).toBeTruthy()
  expect(screen.queryByText("The raven sings")).toBeNull()
  fireEvent.click(screen.getByRole("button", { name: "Review items" }))
  expect(screen.queryByText("Left out of this export")).toBeNull()
  const row = screen.getByText("The raven sings").closest("li")!
  expect(row.textContent).toContain("Page 21")
  fireEvent.click(within(row).getByRole("button"))
  expect(row.textContent).toContain("Source changed. Your edit has been kept.")
  expect(row.textContent).toContain("Existing output is included.")
  expect(screen.getByRole("option", { name: "Page 21 · Section 2" })).toBeTruthy()
  fireEvent.change(screen.getByRole("combobox", { name: "Page" }), { target: { value: "pg2" } })
  expect(screen.queryByText("The raven sings")).toBeNull()
  expect(screen.getByText("No voice")).toBeTruthy()
})

it("shows what the archive really holds, counted, not typed", () => {
  state.hasSourcePdf = false
  open({ format: "project" })
  next()
  expect(step()).toContain("Review")
  expect(screen.getByText("4 of 7 features generated")).toBeTruthy()
  expect(screen.getAllByText("Not generated")).toHaveLength(3)
  expect(screen.queryByText("The source PDF")).toBeNull()
  expect(screen.getByText("raven-project.zip")).toBeTruthy()
})

it("marks a language that is new since the last export", () => {
  open({ newLanguages: ["es"] })
  next()
  expect(screen.getAllByText("New since your last export")).toHaveLength(1)
})

it("opens on Review with the reason after a failure, and goes there when it fails while open", () => {
  const watcher = { error: { format: "adt" as const, message: "The disk is full." } }
  open({ watcher })
  expect(step()).toContain("Review")
  expect(screen.getByRole("alert").textContent).toBe("The last export didn't finishThe disk is full.")
  expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy()
  cleanup()
  const update = open({ watcher: { isPreparing: true, preparingFormat: "adt" } })
  expect(screen.queryByRole("button", { name: /Change/ })).toBeNull()
  fireEvent.click(screen.getByRole("button", { name: "Back" }))
  fireEvent.click(screen.getByRole("button", { name: "Back" }))
  expect(step()).toContain("Format")
  update({ watcher })
  expect(step()).toContain("Review")
})

it("holds the choices back while what the book has is loading", () => {
  state.isReady = false
  open({ ready: false })
  next()
  expect(screen.queryByRole("switch")).toBeNull()
  expect((screen.getByRole("button", { name: "Loading export..." }) as HTMLButtonElement).disabled).toBe(true)
})

it("doesn't claim there is only text and images when what the book has couldn't be loaded", () => {
  const { toggleable } = state
  state.toggleable = { glossary: false, readAloud: false, quizzes: false, signLanguage: false }
  open({ ready: false, loadFailed: true })
  next()
  expect(document.body.textContent).not.toContain("Text and images")
  expect(screen.getByRole("alert").textContent).toContain("couldn't be loaded")
  expect((screen.getByRole("button", { name: /^Next/ }) as HTMLButtonElement).disabled).toBe(true)
  state.toggleable = toggleable
})
