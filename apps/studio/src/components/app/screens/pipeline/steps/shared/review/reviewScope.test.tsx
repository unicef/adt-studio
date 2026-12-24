// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import type { ReactNode } from "react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import type { OutputIdentity, OutputStatus, StageName } from "@adt/types"

const calls = vi.hoisted(() => ({ run: vi.fn(), review: vi.fn(), status: vi.fn(), outputs: [] as unknown[], pills: [] as string[], summary: {} as unknown, stage: "done" }))
vi.mock("@lingui/react/macro", () => ({
  Trans: ({ children }: { children: ReactNode }) => <>{children}</>,
  useLingui: () => ({ i18n: { locale: "en" }, t: (strings: TemplateStringsArray, ...values: unknown[]) => strings.reduce((text, part, index) => text + part + (values[index] ?? ""), "") }),
}))
vi.mock("@/hooks/use-api-key", () => ({ useApiKey: () => ({ apiKey: "key" }) }))
vi.mock("@/hooks/use-book-run", () => ({ useBookRun: () => ({ isRunning: false, stageState: () => calls.stage }) }))
vi.mock("@/hooks/use-outputs", () => ({
  useOutputs: () => ({ data: { outputs: calls.outputs, missingStages: ["translate", "speech"] } }),
  useOutputSummary: () => ({ data: calls.summary }),
}))
vi.mock("@/components/pipeline/components/floating-save", () => ({ useFloatingSaveDirtyEntries: () => [] }))
vi.mock("@/components/pipeline/pipeline-i18n", () => ({ getStageLabelI18n: (value: string) => value }))
vi.mock("@/api/client", () => ({ api: { runStages: calls.run, reviewOutput: calls.review, getStagesStatus: calls.status } }))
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

function Screen({ stage, language }: { stage: StageName; language: string }) {
  const review = useStageReview("book", stage, { language, voiceSlot: stage === "speech" ? "primary" : undefined })
  return (
    <>
      <p>{`issues: ${[...review.issues.values()].join()}`}</p>
      <p>{`busy: ${[...review.byKey.values()].filter(review.isWriting).map((output) => output.identity.id).join()}`}</p>
      <p>{`now: ${review.updating ? `updating ${review.writing}` : review.done ? `${review.done.action} ${review.done.count}` : "idle"}`}</p>
      <button onClick={() => review.run("keep")}>Keep</button>
      <button onClick={() => review.run("update")}>Update</button>
    </>
  )
}
let client: QueryClient
const ui = (stage: StageName, language: string) => <QueryClientProvider client={client}><Screen key={stage} stage={stage} language={language} /></QueryClientProvider>
const button = (name: string) => screen.getByRole("button", { name })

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
  calls.stage = "done"
})

it("counts the picked language only, however its code is written", () => {
  calls.outputs = [translation("a", "pt_br"), translation("b", "fr"), translation("a", "fr")]
  const { rerender } = render(ui("translate", "pt-BR"))
  expect(screen.getByText("issues: update")).toBeTruthy()
  rerender(ui("translate", "fr"))
  expect(screen.getByText("issues: update,update")).toBeTruthy()
})

it("counts a clip once, under its first issue, when its audio and word timing both need attention", () => {
  const audio = clip("audio", "a")
  calls.outputs = [audio, clip("timestamps", "a", { updateNeeded: false, warnings: [{ reason: "upstream", source: audio.identity }] })]
  render(ui("speech", "en"))
  expect(screen.getByText("issues: update")).toBeTruthy()
})

it("counts a clip whose speech text was edited as one to review", () => {
  const text = clip("preparation", "a", { updateNeeded: false, protected: true, manual: true, warnings: [{ reason: "source-changed" }] })
  calls.outputs = [text, clip("audio", "a", { updateNeeded: false, warnings: [{ reason: "upstream", source: text.identity }] })]
  render(ui("speech", "en"))
  expect(screen.getByText("issues: review")).toBeTruthy()
})

it("does not say another language's items were kept", async () => {
  calls.outputs = [translation("a", "fr", { updateNeeded: false, protected: true, warnings: [{ reason: "source-changed" }] })]
  const { rerender } = render(ui("translate", "fr"))
  fireEvent.click(button("Keep"))
  await waitFor(() => expect(calls.review).toHaveBeenCalledTimes(1))
  calls.outputs = [translation("a", "fr", fresh)]
  rerender(ui("translate", "fr"))
  await waitFor(() => expect(screen.getByText("now: keep 1")).toBeTruthy())
  rerender(ui("translate", "es"))
  expect(screen.getByText("now: idle")).toBeTruthy()
})

it("shows an update only on the screen it was started for", async () => {
  calls.outputs = [translation("a", "fr"), translation("a", "es"), clip("audio", "a")]
  const { rerender } = render(ui("translate", "fr"))
  fireEvent.click(button("Update"))
  await waitFor(() => expect(screen.getByText("now: updating 1")).toBeTruthy())
  rerender(ui("translate", "es"))
  expect(screen.getByText("now: idle")).toBeTruthy()
  expect(screen.getByText("issues: update")).toBeTruthy()
  rerender(ui("speech", "en"))
  expect(screen.getByText("now: idle")).toBeTruthy()
  // Coming back, the update still shows.
  rerender(ui("translate", "fr"))
  expect(screen.getByText("now: updating 1")).toBeTruthy()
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

const outOfDate = { updateNeeded: true, current: false }
const missing = { missing: true, usable: false, updateNeeded: false }
const mine = { protected: true, manual: true, updateNeeded: false, warnings: [{ reason: "source-changed" }] }

it("marks only what a run of the whole step makes: missing or out of date, never a person's edit or older content", () => {
  calls.outputs = [translation("old", "fr", outOfDate), translation("none", "fr", missing), translation("mine", "fr", mine), translation("legacy", "fr", { ...outOfDate, protected: true }), translation("fine", "fr", fresh)]
  const { rerender } = render(ui("translate", "fr"))
  expect(screen.getByText("busy:")).toBeTruthy()
  calls.stage = "running"
  rerender(ui("translate", "fr"))
  expect(screen.getByText("busy: old,none")).toBeTruthy()
  expect(screen.getByText("now: updating 2")).toBeTruthy()
  // One is done: it can be read again while the run goes on.
  calls.outputs = [translation("old", "fr", fresh), translation("none", "fr", missing), translation("mine", "fr", mine)]
  rerender(ui("translate", "fr"))
  expect(screen.getByText("busy: none")).toBeTruthy()
})

it("marks nothing when the run has nothing to redo", () => {
  calls.outputs = [translation("mine", "fr", mine), translation("fine", "fr", fresh)]
  calls.stage = "running"
  render(ui("translate", "fr"))
  expect(screen.getByText("busy:")).toBeTruthy()
  expect(screen.getByText("now: idle")).toBeTruthy()
})

it("leaves a clip that only waits for its speech text unmarked: Languages prepares that, not this run", () => {
  const speech = clip("preparation", "a", { ...fresh, warnings: [{ reason: "preparation-outdated" }] })
  calls.outputs = [speech, clip("audio", "a", { updateNeeded: false, warnings: [{ reason: "upstream", source: speech.identity }] }), clip("audio", "b", outOfDate)]
  calls.stage = "running"
  render(ui("speech", "en"))
  expect(screen.getByText("busy: b")).toBeTruthy()
  expect(screen.getByText("now: updating 1")).toBeTruthy()
})

it("knows how much the run had to do when it started, and that a finished step with nothing out of date needs none", () => {
  const Work = () => {
    const review = useStageReview("book", "translate", { language: "fr" })
    return <p>{`work: ${review.runWork ? `${review.runWork.redo} of ${review.runWork.redo + review.runWork.current}` : "none"}, idle: ${review.nothingToRun}`}</p>
  }
  const view = () => <QueryClientProvider client={client}><Work /></QueryClientProvider>
  calls.outputs = [translation("a", "fr", outOfDate), translation("b", "es", outOfDate), translation("c", "fr", fresh)]
  const { rerender } = render(view())
  expect(screen.getByText("work: none, idle: false")).toBeTruthy()
  calls.stage = "running"
  rerender(view())
  expect(screen.getByText("work: 2 of 3, idle: false")).toBeTruthy()
  calls.outputs = [translation("a", "fr", fresh), translation("b", "es", outOfDate), translation("c", "fr", fresh)]
  rerender(view())
  expect(screen.getByText("work: 2 of 3, idle: false")).toBeTruthy()
  calls.outputs = [translation("a", "fr", fresh), translation("b", "es", fresh), translation("c", "fr", fresh)]
  calls.stage = "done"
  rerender(view())
  expect(screen.getByText("work: none, idle: true")).toBeTruthy()
  // A step that failed is always worth another try.
  calls.stage = "error"
  rerender(view())
  expect(screen.getByText("work: none, idle: false")).toBeTruthy()
})

it("keeps the other items unmarked while one item's update runs, and in the moment it ends", async () => {
  calls.outputs = [translation("a", "fr", outOfDate), translation("a", "es", outOfDate)]
  const { rerender } = render(ui("translate", "fr"))
  fireEvent.click(button("Update"))
  await waitFor(() => expect(screen.getByText("busy: a")).toBeTruthy())
  calls.stage = "running"
  rerender(ui("translate", "es"))
  expect(screen.getByText("busy:")).toBeTruthy()
  // The update's own status says it ended first; the step still shows running for a moment.
  calls.status.mockResolvedValue({ id: "r1", status: "completed" })
  await client.invalidateQueries({ queryKey: ["books", "book", "output-review-status"] })
  await waitFor(() => expect(client.getQueryData<{ status: string }>(["books", "book", "output-review-status", ["r1"]])?.status).toBe("completed"))
  rerender(ui("translate", "es"))
  expect(screen.getByText("busy:")).toBeTruthy()
})
