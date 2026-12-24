// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import type { ReactNode } from "react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import type { OutputIdentity, OutputStatus, StageName } from "@adt/types"

const calls = vi.hoisted(() => ({ run: vi.fn(), review: vi.fn(), status: vi.fn(), outputs: [] as unknown[], pills: [] as string[], summary: {} as unknown }))
vi.mock("@lingui/react/macro", () => ({
  Trans: ({ children }: { children: ReactNode }) => <>{children}</>,
  useLingui: () => ({ i18n: { locale: "en" }, t: (strings: TemplateStringsArray, ...values: unknown[]) => strings.reduce((text, part, index) => text + part + (values[index] ?? ""), "") }),
}))
vi.mock("@/hooks/use-api-key", () => ({ useApiKey: () => ({ apiKey: "key" }) }))
vi.mock("@/hooks/use-book-run", () => ({ useBookRun: () => ({ isRunning: false }) }))
vi.mock("@/hooks/use-outputs", () => ({
  useOutputs: () => ({ data: { outputs: calls.outputs, missingStages: ["translate", "speech"] } }),
  useOutputSummary: () => ({ data: calls.summary }),
}))
vi.mock("@/components/pipeline/components/floating-save", () => ({ useFloatingSaveDirtyEntries: () => [] }))
vi.mock("@/components/pipeline/pipeline-i18n", () => ({ getStageLabelI18n: (value: string) => value }))
vi.mock("@/api/client", () => ({ api: { runStages: calls.run, reviewOutput: calls.review, getStagesStatus: calls.status } }))
const { ReviewBand } = await import("./ReviewBand")
const { ReviewPill } = await import("./ReviewPill")
const { useReviewFilter } = await import("./useReviewFilter")
const { useStageReview } = await import("./useStageReview")
const { useStagesToReview } = await import("./useStagesToReview")

const output = (identity: OutputIdentity, overrides: Partial<OutputStatus> = {}): OutputStatus => ({
  identity, text: identity.id, signature: "s", contentHash: "c", usable: true, current: false,
  protected: false, manual: false, excluded: false, missing: false, updateNeeded: true, warnings: [], pageIds: ["pg001"], sectionIds: [], ...overrides,
})
const translation = (id: string, language: string, overrides?: Partial<OutputStatus>) => output({ kind: "translation", id, language }, overrides)
const clip = (kind: "audio" | "timestamps" | "preparation", id: string, overrides?: Partial<OutputStatus>) =>
  output({ kind, id, language: "en", ...(kind === "preparation" ? {} : { voiceSlot: "primary" as const }) }, overrides)
const fresh = { updateNeeded: false, current: true }

const copy = { count: (n: number) => `${n} items`, updating: (n: number) => `Updating ${n}`, updated: (n: number) => `${n} updated`, kept: (n: number) => `${n} kept`, editsKept: () => null }
const NO_IDS: ReadonlySet<string> = new Set(["a", "b"])
function Screen({ stage, language }: { stage: StageName; language: string }) {
  const review = useStageReview("book", stage, { language, voiceSlot: stage === "speech" ? "primary" : undefined })
  const filter = useReviewFilter(review, NO_IDS)
  return (
    <>
      <ReviewBand review={review} copy={copy} only={filter.only} onOnly={filter.setOnly} />
      <output data-testid="ids">{filter.ids ? [...filter.ids].join() : "all"}</output>
    </>
  )
}
let client: QueryClient
const ui = (stage: StageName, language: string) => <QueryClientProvider client={client}><Screen key={stage} stage={stage} language={language} /></QueryClientProvider>
const button = (name: string) => screen.queryByRole("button", { name })
const band = (container: HTMLElement) => container.querySelector("[data-review-band]")

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  calls.run.mockResolvedValue({ id: "r1" })
  calls.status.mockResolvedValue({ id: "r1", status: "running" })
})
afterEach(() => {
  cleanup()
  client.clear()
  vi.resetAllMocks()
  calls.outputs = []
})

it("counts the picked language only, however its code is written", () => {
  calls.outputs = [translation("a", "pt_br"), translation("b", "fr"), translation("a", "fr")]
  const { rerender } = render(ui("translate", "pt-BR"))
  expect(screen.getByText("1 items")).toBeTruthy()
  rerender(ui("translate", "fr"))
  expect(screen.getByText("2 items")).toBeTruthy()
})

it("counts a clip once, under its first issue, when its audio and word timing both need attention", () => {
  const audio = clip("audio", "a")
  calls.outputs = [audio, clip("timestamps", "a", { updateNeeded: false, warnings: [{ reason: "upstream", source: audio.identity }] })]
  const { container } = render(ui("speech", "en"))
  expect(screen.getByText("1 items")).toBeTruthy()
  expect(band(container)?.textContent).toContain("Out of sync 1")
  expect(band(container)?.textContent).not.toContain("Warnings")
})

it("counts a clip whose speech text was edited as one to review", () => {
  const text = clip("preparation", "a", { updateNeeded: false, protected: true, manual: true, warnings: [{ reason: "source-changed" }] })
  calls.outputs = [text, clip("audio", "a", { updateNeeded: false, warnings: [{ reason: "upstream", source: text.identity }] })]
  const { container } = render(ui("speech", "en"))
  expect(screen.getByText("1 items")).toBeTruthy()
  expect(band(container)?.textContent).toContain("Needs review 1")
  expect(band(container)?.textContent).not.toContain("Warnings")
})

it("does not say another language's items were kept", async () => {
  calls.outputs = [translation("a", "fr", { updateNeeded: false, protected: true, warnings: [{ reason: "source-changed" }] })]
  const { container, rerender } = render(ui("translate", "fr"))
  fireEvent.click(button("Keep all existing content")!)
  await waitFor(() => expect(calls.review).toHaveBeenCalledTimes(1))
  calls.outputs = [translation("a", "fr", fresh)]
  rerender(ui("translate", "fr"))
  await waitFor(() => expect(screen.getByText("1 kept")).toBeTruthy())
  rerender(ui("translate", "es"))
  expect(band(container)).toBeNull()
})

it("shows an update only on the screen it was started for", async () => {
  calls.outputs = [translation("a", "fr"), translation("a", "es"), clip("audio", "a")]
  const { rerender } = render(ui("translate", "fr"))
  fireEvent.click(button("Update all")!)
  await waitFor(() => expect(screen.getByText("Updating 1")).toBeTruthy())
  rerender(ui("translate", "es"))
  expect(screen.queryByText(/^Updating \d/)).toBeNull()
  expect(screen.getByText("May need attention")).toBeTruthy()
  rerender(ui("speech", "en"))
  expect(screen.queryByText(/^Updating \d/)).toBeNull()
  // Coming back, the update still shows.
  rerender(ui("translate", "fr"))
  expect(screen.getByText("Updating 1")).toBeTruthy()
})

it("narrows to the affected items, the missing ones too, and keeps a settled one in place", () => {
  calls.outputs = [translation("a", "fr"), translation("b", "fr", { updateNeeded: false, missing: true })]
  const { rerender } = render(ui("translate", "fr"))
  expect(screen.getByTestId("ids").textContent).toBe("all")
  fireEvent.click(button("Review items")!)
  expect(screen.getByTestId("ids").textContent).toBe("a,b")
  calls.outputs = [translation("a", "fr", fresh), translation("b", "fr", { updateNeeded: false, missing: true })]
  rerender(ui("translate", "fr"))
  expect(screen.getByTestId("ids").textContent).toBe("a,b")
  // Another language starts with everything.
  rerender(ui("translate", "es"))
  expect(screen.getByTestId("ids").textContent).toBe("all")
})

it("offers no Review items when none of the affected items is on the screen", () => {
  calls.outputs = [translation("picture", "fr")]
  render(ui("translate", "fr"))
  expect(screen.getByText("1 items")).toBeTruthy()
  expect(button("Review items")).toBeNull()
})

it("marks a clip with what needs attention, not with what only waits for it", () => {
  const audio = clip("audio", "a")
  const timing = clip("timestamps", "a", { updateNeeded: false, warnings: [{ reason: "upstream", source: audio.identity }] })
  const own = clip("timestamps", "b")
  const outputs = [clip("preparation", "a", { ...fresh, manual: true }), audio, timing]
  calls.outputs = [...outputs, own]
  const { rerender } = render(<QueryClientProvider client={client}><ReviewPill label="book" outputs={outputs} onlyAttention /></QueryClientProvider>)
  expect(screen.getAllByRole("button").map((node) => node.textContent)).toEqual(["Out of sync"])
  rerender(<QueryClientProvider client={client}><ReviewPill label="book" outputs={[clip("audio", "b", fresh), own]} onlyAttention /></QueryClientProvider>)
  expect(screen.getAllByRole("button").map((node) => node.textContent)).toEqual(["Timing out of sync"])
})

it("gives the dock every step with something to review, and not a step that never ran", () => {
  const some = { updates: 1, warnings: 0, missing: 0 }
  calls.summary = { missingStages: ["translate"], stages: { translate: { updates: 0, warnings: 0, missing: 2 }, speech: { updates: 0, warnings: 0, missing: 9 } }, stagesWithoutMissing: { "easy-read": some, captions: { ...some, updates: 0 } } }
  const Dock = () => <p>{useStagesToReview("book").join()}</p>
  calls.outputs = [translation("t1", "fr", { missing: true, updateNeeded: false, sourceText: "words" })]
  expect(render(<Dock />).container.textContent).toBe("easy-read,translate")
  cleanup()
  // A picture without a description yet: its translation has nothing to work from, and the screen doesn't list it.
  calls.outputs = [translation("pg001_im001", "fr", { missing: true, updateNeeded: false, sourceText: "" })]
  expect(render(<Dock />).container.textContent).toBe("easy-read")
})
