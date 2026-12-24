// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, cleanup, render, waitFor } from "@testing-library/react"
import type { ReactNode } from "react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import type { PageDetail } from "@/api/client"
import type { BookPageDef } from "../../shared/bookpage/BookPageScreen"

const state = vi.hoisted(() => ({ def: null as unknown, outputs: [] as unknown[], larger: null as unknown }))
vi.mock("@lingui/core/macro", () => ({ msg: (strings: TemplateStringsArray) => ({ id: strings.join("") }), plural: (count: number, forms: { one: string; other: string }) => (count === 1 ? forms.one : forms.other).replace("#", String(count)) }))
vi.mock("@lingui/react/macro", () => ({
  Trans: ({ children }: { children: ReactNode }) => <>{children}</>,
  useLingui: () => ({ i18n: { locale: "en" }, t: (strings: TemplateStringsArray, ...values: unknown[]) => strings.reduce((text, part, index) => text + part + (values[index] ?? ""), "") }),
}))
vi.mock("../../shared/bookpage/BookPageScreen", () => ({ BookPageScreen: ({ def }: { def: unknown }) => { state.def = def; return null } }))
vi.mock("./CaptionPageRows", () => ({ CaptionPageRows: () => null }))
vi.mock("./LargerPicture", () => ({ LargerPicture: () => null }))
vi.mock("../../shared/pagebypage/help", () => ({ usePageByPageHelp: () => null }))
vi.mock("../../shared/results/ResultsStatusRow", () => ({ ResultsStatusRow: () => null }))
vi.mock("../../shared/queries", () => ({ useTextCatalog: () => ({ data: { entries: [{ id: "pg002_im001", text: "A raven" }] } }) }))
vi.mock("@/components/pipeline/pipeline-i18n", () => ({ getStageLabelI18n: (value: string) => value }))
vi.mock("@/components/app/screens/pipeline/runs/useRunActivity", () => ({ useOptionalStageActivity: () => ({ isActive: false }) }))
vi.mock("@/hooks/use-api-key", () => ({ useApiKey: () => ({ apiKey: "key" }) }))
vi.mock("@/hooks/use-book-run", () => ({ useBookRun: () => ({ stageState: () => "done", isRunning: false }) }))
vi.mock("@/components/pipeline/components/floating-save", () => ({ useFloatingSaveDirtyEntries: () => [] }))
vi.mock("@/hooks/use-outputs", () => ({ useOutputs: () => ({ data: { outputs: state.outputs, missingStages: [] } }) }))
const { api } = await import("@/api/client")
const { CaptionsPageByPage } = await import("./CaptionsPageByPage")

const output = (id: string, more = {}) => ({ identity: { kind: "caption", id }, signature: "s", contentHash: "c", usable: true, current: true, protected: false, manual: false, excluded: false, missing: false, updateNeeded: false, warnings: [], pageIds: [id.slice(0, 5)], sectionIds: [], ...more })
const caption = (imageId: string, text: string, more = {}) => ({ imageId, reasoning: "", caption: text, ...more })
const page = (n: number, captionCount: number, more = {}) => ({ pageId: `pg00${n}`, pageNumber: n, captionCount, uncaptionedCount: 0, decorativeCount: 0, editedCaptionCount: 0, sections: [], ...more })
let captions: Record<string, unknown[]>

beforeEach(() => {
  captions = {
    pg001: [caption("pg001_im001", "", { decorative: true }), caption("pg001_im002", "A hyena")],
    pg002: [caption("pg002_im001", "A raven")],
  }
  vi.spyOn(api, "getPage").mockImplementation(async (_label, pageId) => ({ pageId, imageCaptioning: captions[pageId] ? { captions: captions[pageId] } : null }) as unknown as PageDetail)
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const def = () => state.def as BookPageDef<string>
const items = (n: number) => def().groups?.find((group) => group.key === `pg00${n}`)?.items ?? []
const setup = (failed: string[] = []) => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
  const marks = { isFailed: (id: string) => failed.includes(id), failedCount: failed.length }
  const props = {
    stepProps: { label: "book", plugin: { slug: "captions", hex: "#000" }, pages: [page(1, 2, { decorativeCount: 1 }), page(2, 1), page(3, 0), page(4, 0)], frame: {} },
    loading: false,
    surface: { locked: false, retry: { run: () => {}, canRun: true, reason: null }, marks, dialogs: null },
  } as unknown as Parameters<typeof CaptionsPageByPage>[0]
  const ui = () => <QueryClientProvider client={client}><CaptionsPageByPage {...props} /></QueryClientProvider>
  render(ui())
  return client
}

it("lists every picture, also of pages that no run has described, and agrees with Update", async () => {
  state.outputs = [
    output("pg001_im001"),
    output("pg001_im002", { manual: true, protected: true, current: false, warnings: [{ reason: "source-changed" }] }),
    output("pg002_im001", { current: false, updateNeeded: true }),
    // Shown on page 4, cut from page 3: its description is page 3's.
    output("pg003_im001", { missing: true, usable: false, pageIds: ["pg004"] }),
  ]
  // Page 4 has no picture: a run that stopped has nothing to describe there.
  setup(["pg003", "pg004"])
  // Page 1 has a decorative picture and one to check: the page is read to tell which is which.
  await waitFor(() => expect(def().copy.title).toBe("3 descriptions need you"))
  const { groups, needs, copy, review } = def()
  expect(groups?.map((group) => [group.title, group.sub, group.marks.map((mark) => `${mark.kind}: ${mark.words}`)])).toEqual([
    ["Page 1", "2 pictures", ["check: 1 to check"]],
    ["Page 2", "1 picture", ["check: 1 to check"]],
    ["Page 3", "1 picture", ["failed: Not described"]],
  ])
  expect(needs.flatMap((group) => group.items.flatMap((item) => (item.need ? [`${item.key}: ${item.need.text}, ${item.need.mark.words}`] : [])))).toEqual([
    "pg001|pg001_im002: A hyena, Check your edit",
    "pg002|pg002_im001: A raven, Out of date",
    "pg003|pg003_im001: Picture 1, Couldn't describe",
  ])
  expect(copy.title).toBe("3 descriptions need you")
  expect([review.updates, review.plan.replace.length]).toEqual([2, 1])
})

it("numbers the open page's pictures and marks the decorative ones", async () => {
  state.outputs = [output("pg001_im001"), output("pg001_im002"), output("pg002_im001")]
  setup()
  act(() => def().onPage?.("pg001"))
  await waitFor(() => expect(items(1).map((item) => item.badge)).toEqual([{ number: 1, decorative: true }, { number: 2, decorative: false }]))
  expect(items(2)[0].badge).toEqual({ number: null, decorative: false })
})

it("keeps a picture in its filter after it stops matching, until the filter changes", async () => {
  state.outputs = [output("pg001_im001"), output("pg001_im002"), output("pg002_im001")]
  const client = setup()
  act(() => def().onPage?.("pg001"))
  act(() => def().header.chips?.onChange("decorative"))
  await waitFor(() => expect(items(1).map((item) => item.key)).toEqual(["pg001|pg001_im001"]))
  expect(def().groups?.map((group) => group.key)).toEqual(["pg001"])
  // Not decorative any more: its row stays where it is.
  captions.pg001 = [caption("pg001_im001", "Clouds"), caption("pg001_im002", "A hyena")]
  await act(() => client.refetchQueries({ queryKey: ["books", "book", "pages", "pg001"] }))
  await waitFor(() => expect(items(1)[0].badge?.decorative).toBe(false))
  expect(items(1).map((item) => item.key)).toEqual(["pg001|pg001_im001"])
  act(() => def().header.chips?.onChange(null))
  expect(items(1)).toHaveLength(2)
})

it("doesn't say Not described of a failed page that kept its descriptions", () => {
  state.outputs = [output("pg001_im001"), output("pg001_im002"), output("pg002_im001")]
  setup(["pg002"])
  expect(def().groups?.find((group) => group.key === "pg002")?.marks).toEqual([{ kind: "failed", words: "Failed" }])
})

it("asks nothing for a decorative picture, and Update leaves it alone", async () => {
  // Page 1's first picture is decorative; its second was written with an older prompt too.
  state.outputs = [output("pg001_im001", { current: false, updateNeeded: true }), output("pg001_im002", { current: false, updateNeeded: true }), output("pg002_im001")]
  setup()
  // Before page 1 is in, which of its pictures are decorative isn't known: none of them asks yet.
  expect(def().review.updates).toBe(0)
  await waitFor(() => expect(def().needs.flatMap((group) => group.items.flatMap((item) => (item.need ? [item.key] : [])))).toEqual(["pg001|pg001_im002"]))
  expect(def().review.plan.update.map((item) => item.identity.id)).toEqual(["pg001_im002"])
  expect(def().groups?.[0].sub).toBe("2 pictures")
})

it("finds a page by its number, with all its pictures, and an ID by its words", async () => {
  state.outputs = [output("pg001_im001"), output("pg001_im002"), output("pg002_im001")]
  setup()
  act(() => def().onPage?.("pg001"))
  act(() => def().header.search?.onChange("1"))
  // Every picture's ID has a 1 in it: only page 1 answers to its number.
  await waitFor(() => expect(def().groups?.map((group) => group.key)).toEqual(["pg001"]))
  await waitFor(() => expect(items(1)).toHaveLength(2))
  act(() => def().header.search?.onChange("pg002_im"))
  await waitFor(() => expect(def().groups?.map((group) => group.key)).toEqual(["pg002"]))
})

it("shows only the pictures that have a description", async () => {
  state.outputs = [output("pg001_im001"), output("pg001_im002"), output("pg002_im001")]
  setup()
  act(() => def().onPage?.("pg001"))
  act(() => def().header.chips?.onChange("captioned"))
  await waitFor(() => expect(items(1).map((item) => item.key)).toEqual(["pg001|pg001_im002"]))
  expect(def().header.chips?.value).toBe("captioned")
})
