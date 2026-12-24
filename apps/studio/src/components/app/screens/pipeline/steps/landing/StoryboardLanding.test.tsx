// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import type { ReactNode } from "react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"

const state = vi.hoisted(() => ({ provider: false, config: { merged: {} as unknown }, done: ["extract", "sectioning"], queueRun: null as unknown as ReturnType<typeof vi.fn> }))
vi.mock("@lingui/core/macro", () => ({ msg: (strings: TemplateStringsArray) => ({ id: strings.join("") }), plural: (count: number, forms: { one: string; other: string }) => (count === 1 ? forms.one : forms.other).replace("#", String(count)) }))
vi.mock("@lingui/react/macro", () => ({
  Trans: ({ children }: { children: ReactNode }) => <>{children}</>,
  useLingui: () => ({ i18n: { locale: "en", _: (m: { id: string }) => m.id }, t: (strings: TemplateStringsArray, ...values: unknown[]) => strings.reduce((text, part, index) => text + part + (values[index] ?? ""), "") }),
}))
vi.mock("@/hooks/use-debug", () => ({ useActiveConfig: () => ({ data: state.config }) }))
vi.mock("@/hooks/use-api-key", () => ({ useApiKey: () => ({ apiKey: "" }), useBookStructuredTextAvailability: () => state.provider }))
vi.mock("@/hooks/use-pages", () => ({ usePages: () => ({ data: [{ pageId: "pg001" }] }) }))
vi.mock("@/hooks/use-persist-config", () => ({ usePersistConfig: () => () => {} }))
vi.mock("@/hooks/use-stage-status", () => ({ useStageStatus: (stage: string) => ({ isCompleted: state.done.includes(stage), isRunning: false, hasError: false }) }))
vi.mock("./book-canvas/useKeptSections", () => ({ useKeptSections: () => ({ pages: [{}], sectionCount: 1 }) }))
vi.mock("@/components/app/screens/pipeline/runs/ProtectedRunConsent", () => ({ useConsentedQueueRun: () => state.queueRun }))
vi.mock("@/components/pipeline/components/CascadeWarning", () => ({ CascadeWarning: () => null }))
vi.mock("../shared/RunErrorNotice", () => ({ RunErrorNotice: () => null }))
vi.mock("./guides/SettingGuide", () => ({ SettingGuide: () => null }))
vi.mock("./nr-canvas/stages/Storyboard", () => ({ StoryboardNrCanvas: () => null }))
vi.mock("@/components/app/screens/pipeline/canvas/StoryboardLandingCanvas", () => ({ StoryboardLandingCanvas: () => null }))
vi.mock("./StepLandingShell", () => ({
  StepLandingShell: ({ extraDisabled, onRun, disabledReason }: { extraDisabled: boolean; onRun: () => void; disabledReason?: ReactNode }) => <><button disabled={extraDisabled} onClick={onRun}>Run</button>{disabledReason}</>,
}))
const { StoryboardLanding } = await import("./StoryboardLanding")

const fixed = { default_render_strategy: "fixed", render_strategies: { fixed: { render_type: "fixed_layout" } } }
const written = { default_render_strategy: "ai", render_strategies: { ai: { render_type: "llm" } } }
const run = () => screen.getByRole<HTMLButtonElement>("button", { name: "Run" })

beforeEach(() => {
  state.queueRun = vi.fn()
  state.done = ["extract", "sectioning"]
})
afterEach(cleanup)

it("asks for AI access when AI lays out the pages", () => {
  state.config = { merged: written }
  render(<StoryboardLanding bookLabel="book" />)
  expect(run().disabled).toBe(true)
  expect(screen.getByText(/Set up AI access/)).toBeTruthy()
})

it("places a fixed layout without AI access", () => {
  state.config = { merged: fixed }
  render(<StoryboardLanding bookLabel="book" />)
  fireEvent.click(run())
  expect(state.queueRun).toHaveBeenCalledWith({ fromStage: "storyboard", toStage: "storyboard", apiKey: "" })
})

it("needs AI access for a fixed layout while Sectioning is still to run", () => {
  state.config = { merged: fixed }
  state.done = ["extract"]
  render(<StoryboardLanding bookLabel="book" />)
  expect(run().disabled).toBe(true)
})
