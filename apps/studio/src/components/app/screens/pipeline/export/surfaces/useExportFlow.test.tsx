// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"

const state = vi.hoisted(() => ({
  startExport: vi.fn(),
  refetch: vi.fn(),
  retry: vi.fn(),
  project: { isReady: true, failed: false } as { isReady: boolean; failed: boolean },
  config: { isPending: false, isError: false },
  languages: ["en", "pt-BR"],
  pages: [] as { hasRendering: boolean; sectionCount: number; prunedSections: number[] }[],
}))
const page = (hasRendering: boolean, pruned = false) => ({ hasRendering, sectionCount: 1, prunedSections: pruned ? [0] : [] })
const has = { glossary: true, readAloud: true, quizzes: true, signLanguage: true }
vi.mock("@lingui/react/macro", () => ({ useLingui: () => ({ t: (parts: TemplateStringsArray) => parts.join("") }) }))
vi.mock("@/hooks/use-export-watcher", () => ({ useExportWatcher: () => ({ startExport: state.startExport }) }))
vi.mock("@/hooks/use-export-features", () => ({
  useAllProjectFeatures: () => ({ ...state.project, retry: state.retry, toggleable: state.project.isReady ? has : { ...has, glossary: false, readAloud: false } }),
}))
vi.mock("@/hooks/use-preview-settings-listener", () => ({ useCapturedPreviewSettings: () => undefined }))
vi.mock("@/hooks/use-parts", () => ({ usePartInfo: () => ({ data: null }) }))
vi.mock("@/hooks/use-books", () => ({ useBook: () => ({ isPending: false, isError: false }) }))
vi.mock("@/hooks/use-pages", () => ({ usePages: () => ({ data: state.pages, isPending: false, isError: false, refetch: () => {} }) }))
vi.mock("@/hooks/use-book-config", () => ({ useBookConfig: () => ({ ...state.config, refetch: state.refetch }) }))
vi.mock("@/components/pipeline/stages/export/ExportDialog", () => ({ useExportLanguages: () => state.languages }))
vi.mock("@/components/pipeline/stages/export/export-formats", () => ({ buildExportFormatConfig: () => ({}) }))
const { useExportFlow } = await import("./useExportFlow")

let book = 0
const open = () => renderHook(() => useExportFlow(`book-${book}`))
beforeEach(() => {
  book += 1
  state.project = { isReady: true, failed: false }
  state.config = { isPending: false, isError: false }
  state.languages = ["en", "pt-BR"]
  state.pages = [page(true), page(false)]
})
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

it("exports nothing until it knows what the book has", () => {
  state.project = { isReady: false, failed: false }
  const { result, rerender } = open()
  expect(result.current).toMatchObject({ ready: false, loadFailed: false })
  act(() => result.current.start())
  expect(state.startExport).not.toHaveBeenCalled()
  state.project = { isReady: true, failed: false }
  rerender()
  act(() => result.current.start())
  expect(state.startExport.mock.calls[0][1]).toMatchObject(has)
})

it("says when it couldn't be loaded, and loads it again", () => {
  state.project = { isReady: false, failed: true }
  state.config = { isPending: false, isError: true }
  const { result } = open()
  expect(result.current.loadFailed).toBe(true)
  act(() => result.current.retryLoad())
  expect(state.retry).toHaveBeenCalled()
  expect(state.refetch).toHaveBeenCalled()
})

it("doesn't hold back the project archive, which has nothing to choose", () => {
  state.project = { isReady: false, failed: true }
  const { result } = open()
  act(() => result.current.setFormat("project"))
  expect(result.current).toMatchObject({ ready: true, loadFailed: false })
})

it("exports a language added after the choice was made, and still leaves out the one left out", () => {
  const first = open()
  act(() => first.result.current.setLanguageOrder(["pt-BR"]))
  act(() => first.result.current.start())
  first.unmount()
  state.languages = ["en", "pt-BR", "es"]
  const { result } = open()
  expect(result.current.languageOrder).toEqual(["pt-BR", "es"])
  act(() => result.current.start())
  expect(state.startExport.mock.calls[1][1].languages).toEqual(["pt-BR", "es"])
})

it("offers every format from one built page on", () => {
  const { result } = open()
  expect(result.current).toMatchObject({ block: null, format: "adt" })
})

it.each([
  ["no page is built", [page(false), page(false)], "storyboard-missing"],
  ["every page is pruned", [page(true, true), page(true, true)], "all-pruned"],
])("offers only the project archive when %s", (_, pages, block) => {
  state.pages = pages
  const { result } = open()
  expect(result.current).toMatchObject({ block, format: "project", ready: true })
  act(() => result.current.start("adt"))
  expect(state.startExport).not.toHaveBeenCalled()
  act(() => result.current.start())
  expect(state.startExport).toHaveBeenCalledWith("project", undefined, undefined)
})

it("knows which languages are new since the last export", () => {
  const first = open()
  expect(first.result.current.newLanguages).toEqual([])
  act(() => first.result.current.start())
  first.unmount()
  state.languages = ["en", "pt-BR", "es"]
  expect(open().result.current.newLanguages).toEqual(["es"])
})

it("keeps the remembered languages when the project archive is made before they are known", () => {
  const first = open()
  act(() => first.result.current.setLanguageOrder(["pt-BR"]))
  act(() => first.result.current.start())
  first.unmount()
  state.languages = []
  const archive = open()
  act(() => archive.result.current.start("project"))
  archive.unmount()
  state.languages = ["en", "pt-BR"]
  expect(open().result.current).toMatchObject({ languageOrder: ["pt-BR"], newLanguages: [] })
})

it("drops a language the book no longer has", () => {
  const first = open()
  act(() => first.result.current.setLanguageOrder(["pt-BR"]))
  act(() => first.result.current.start())
  first.unmount()
  state.languages = ["en"]
  expect(open().result.current.languageOrder).toBeNull()
})
