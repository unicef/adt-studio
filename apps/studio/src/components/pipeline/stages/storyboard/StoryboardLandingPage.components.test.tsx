// @vitest-environment jsdom
import React from "react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"

type MergedConfig = Record<string, unknown>

const AI_BOOK: MergedConfig = {
  default_render_strategy: "llm",
  render_strategies: {
    llm: { render_type: "llm" },
    "llm-overlay": { render_type: "llm" },
    two_column: { render_type: "template" },
    fixed_layout: { render_type: "fixed_layout" },
  },
  section_types: {},
}

const state = vi.hoisted(() => ({
  persist: vi.fn(),
  running: false,
  pages: [] as Array<Record<string, unknown>>,
  design: undefined as unknown,
  config: { merged: {} as Record<string, unknown> },
}))

vi.mock("@lingui/react/macro", () => ({
  Trans: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  useLingui: () => ({
    t: (strings: TemplateStringsArray, ...values: unknown[]) =>
      strings.reduce((text, part, index) => text + part + (values[index] ?? ""), ""),
  }),
}))
vi.mock("@lingui/core/macro", () => ({ msg: (strings: TemplateStringsArray) => ({ id: strings[0] }) }))
vi.mock("@tanstack/react-router", () => ({ Link: ({ children }: { children: React.ReactNode }) => <span>{children}</span> }))
vi.mock("@/hooks/use-book-run", () => ({ useBookRun: () => ({ queueRun: vi.fn(), isCancelling: false, cancelRun: vi.fn() }) }))
vi.mock("@/hooks/use-api-key", () => ({ useApiKey: () => ({ apiKey: "fixture" }), useBookStructuredTextAvailability: () => true }))
vi.mock("@/hooks/use-stage-status", () => ({ useStageStatus: () => ({ isCompleted: false, isRunning: state.running, hasError: false }) }))
vi.mock("@/hooks/use-pages", () => ({ usePages: () => ({ data: state.pages, isPending: false, isFetching: false, isError: false }) }))
vi.mock("@/hooks/use-book-config", () => ({ useBookConfig: () => ({ data: { config: {} } }) }))
vi.mock("@/hooks/use-debug", () => ({ useActiveConfig: () => ({ data: state.config }) }))
vi.mock("@/hooks/use-storyboard-design", () => ({ useStoryboardDesign: () => ({ data: state.design }) }))
vi.mock("@/hooks/use-persist-config", () => ({ usePersistConfig: () => state.persist }))
vi.mock("@/hooks/use-downstream-with-output", () => ({ useDownstreamWithOutput: () => [] }))
vi.mock("@/components/pipeline/pipeline-i18n", () => ({ getStageLabelI18n: (stage: string) => stage }))
vi.mock("@/components/pipeline/components/MissingKeyNotice", () => ({ MissingKeyNotice: () => null }))
vi.mock("@/components/parts/PartialMergeNotice", () => ({ PartialMergeNotice: () => null }))
vi.mock("./components/StoryboardPreview", () => ({ StoryboardPreview: () => null }))
vi.mock("./components/RenderStrategyVisual", () => ({ RenderStrategyVisual: () => null }))
vi.mock("@/components/pipeline/components/CascadeWarning", () => ({ CascadeWarning: () => null }))
vi.mock("@/api/client", () => ({ api: { getStepStatus: vi.fn().mockResolvedValue({ protectedWork: [] }) } }))

const { i18n } = await import("@lingui/core")
i18n.load("en", {})
i18n.activate("en")
const { StoryboardLandingPage } = await import("./StoryboardLandingPage")
const { TooltipProvider } = await import("@/components/ui/tooltip")

let client: QueryClient

beforeEach(() => {
  vi.clearAllMocks()
  state.config = { merged: { ...AI_BOOK } }
  state.running = false
  state.pages = [{ pageId: "pg001", sectioningVersion: 1 }]
  state.design = undefined
  client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
})

afterEach(() => {
  cleanup()
  client.clear()
})

function mount(overrides: MergedConfig = {}) {
  state.config = { merged: { ...AI_BOOK, ...overrides } }
  render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <StoryboardLandingPage bookLabel="book" />
      </TooltipProvider>
    </QueryClientProvider>,
  )
}

const componentsSwitch = () => screen.queryByRole("switch", { name: "Shared book design" })

it("is on when the book has never set the option, and saves an explicit off", () => {
  mount()
  expect(componentsSwitch()?.getAttribute("aria-checked")).toBe("true")
  fireEvent.click(componentsSwitch()!)
  expect(state.persist).toHaveBeenCalledTimes(1)
  expect(state.persist).toHaveBeenCalledWith({ storyboard_components: false })
  expect(componentsSwitch()?.getAttribute("aria-checked")).toBe("false")
})

it("shows a saved off and saves an explicit on from the keyboard", () => {
  mount({ storyboard_components: false })
  expect(componentsSwitch()?.getAttribute("aria-checked")).toBe("false")
  fireEvent.keyDown(componentsSwitch()!, { key: " " })
  expect(state.persist).toHaveBeenCalledWith({ storyboard_components: true })
  expect(componentsSwitch()?.getAttribute("aria-checked")).toBe("true")
})

it("applies to the AI overlay strategy", () => {
  mount({ default_render_strategy: "llm-overlay" })
  expect(componentsSwitch()).not.toBeNull()
})

it("AC-1: applies to a custom AI strategy and to a template book with an AI section", () => {
  mount({ default_render_strategy: "mine", render_strategies: { mine: { render_type: "llm" } } })
  expect(componentsSwitch()).not.toBeNull()
  cleanup()
  mount({ default_render_strategy: "two_column", section_render_strategies: { chapter: "llm" } })
  expect(componentsSwitch()).not.toBeNull()
})

it("AC-1: applies to a template book with activities, which use the shared style", () => {
  mount({ default_render_strategy: "two_column", render_strategies: { two_column: { render_type: "template" }, matching: { render_type: "activity" } }, section_render_strategies: { activity_matching: "matching" } })
  expect(componentsSwitch()).not.toBeNull()
})

it("AC-9: cannot be changed while Storyboard runs, and says why", () => {
  state.running = true
  mount()
  const toggle = componentsSwitch()!
  expect(toggle.getAttribute("aria-disabled")).toBe("true")
  expect(document.getElementById(toggle.getAttribute("aria-describedby")!)?.textContent).toBe("You can change this when Storyboard finishes.")
  fireEvent.click(toggle)
  fireEvent.keyDown(toggle, { key: " " })
  expect(state.persist).not.toHaveBeenCalled()
})

const RERUN = "Re-run Storyboard to apply the current setting to every page."
const designed = (fingerprint?: string) => [{ pageId: "pg001", sectioningVersion: 1, hasRendering: true, storyboardDesignFingerprints: fingerprint ? [fingerprint] : [] }]
const current = (availability: string, fingerprint?: string, isPart = false) => ({ availability, isPart, version: fingerprint ? 2 : null, design: fingerprint ? { fingerprint } : null, previews: {} })

it.each([
  ["components are off but pages use them", designed("a"), current("turned-off", "a"), "Some pages were made with the shared book design"],
  ["components are on but pages lack them", designed(), current("available"), "The current pages were made without the shared book design"],
  ["pages use an earlier design", designed("a"), current("available", "b"), "Some pages use an earlier book design"],
])("AC-9: says a re-run applies the current setting when %s", (_name, pages, design, title) => {
  state.pages = pages
  state.design = design
  mount()
  expect(screen.getByText(title)).toBeTruthy()
  expect(screen.getByText(RERUN)).toBeTruthy()
  cleanup()
  state.running = true
  mount()
  expect(screen.queryByText(RERUN)).toBeNull()
})

it.each([
  ["pages match the current design", designed("a"), current("available", "a")],
  ["components are off and unused", designed(), current("turned-off")],
  ["the book is too small for a design", designed(), current("too-few-sections")],
  ["nothing is rendered", [{ pageId: "pg001", sectioningVersion: 1, hasRendering: false, storyboardDesignFingerprints: [] }], current("available")],
  ["a part has no design to apply", designed(), current("available", undefined, true)],
])("AC-9: stays quiet when %s", (_name, pages, design) => {
  state.pages = pages
  state.design = design
  mount()
  expect(screen.queryByText(RERUN)).toBeNull()
})

it.each([
  ["a template strategy", { default_render_strategy: "two_column" }],
  ["a fixed-layout book", { default_render_strategy: "fixed_layout" }],
  ["a book with a fixed-layout section strategy", { section_render_strategies: { text: "fixed_layout" } }],
])("is hidden for %s", (_name, overrides) => {
  mount(overrides)
  expect(componentsSwitch()).toBeNull()
  expect(screen.queryByText("Shared book design")).toBeNull()
})
