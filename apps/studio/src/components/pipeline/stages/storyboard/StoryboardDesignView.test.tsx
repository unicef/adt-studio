// @vitest-environment jsdom
import React from "react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import type { SectionDesignUsage, StoryboardDesign, StoryboardDesignResponse } from "@adt/types"

const state = vi.hoisted(() => ({ query: {} as Record<string, unknown> }))

vi.mock("@lingui/react/macro", async () => {
  const { i18n } = await import("@lingui/core")
  return {
    Trans: ({ children }: { children: React.ReactNode }) => <>{children}</>,
    useLingui: () => ({
      i18n,
      t: (strings: TemplateStringsArray, ...values: unknown[]) => strings.reduce((text, part, index) => text + part + (values[index] ?? ""), ""),
    }),
  }
})
vi.mock("@lingui/core/macro", () => ({ msg: (strings: TemplateStringsArray) => ({ id: strings[0] }) }))
vi.mock("@tanstack/react-router", () => ({ Link: ({ children, search }: { children: React.ReactNode; search: { tab: string } }) => <a href={`#${search.tab}`}>{children}</a> }))
vi.mock("@/hooks/use-storyboard-design", () => ({ useStoryboardDesign: () => state.query }))
vi.mock("@/components/pipeline/components/LoadingState", () => ({ LoadingState: ({ label }: { label: React.ReactNode }) => <p>{label}</p> }))
vi.mock("./components/BookPreviewFrame", () => ({ BookPreviewFrame: ({ html }: { html: string }) => <div data-testid="sanitized-preview">{html}</div> }))

const { i18n } = await import("@lingui/core")
i18n.load("en", {})
i18n.activate("en")
const { StoryboardDesignView } = await import("./StoryboardDesignView")
const { SectionDesignSummary } = await import("./SectionDesignSummary")

const DESIGN: StoryboardDesign = {
  schemaVersion: 3,
  fingerprint: "f",
  sectioningVersions: {},
  provenance: { modelId: "openai:gpt-test", foundationPromptName: "foundation", planPromptName: "plan", componentsPromptName: "components", contractVersion: 3 },
  sources: [{ pageId: "p1", pageNumber: 1, imageHash: "a" }, { pageId: "p4", pageNumber: 4, imageHash: "b" }],
  coverage: { totalPages: 40, sampledPageIds: ["p1"], referencePageIds: ["p4"], patternCount: 9, coveredPatternCount: 7, omittedPatterns: ["custom_type|caption|"], plannedComponents: 2, failedComponents: ["timeline"] },
  styleGuide: "Warm cream pages.",
  tokens: [{ name: "surface-accent", classes: "bg-[#FFF4D6]", description: "Tip panels" }],
  components: [{
    key: "callout",
    tag: "adt-c-callout",
    category: "callout",
    description: "Yellow tip box",
    sectionTypes: [],
    roles: ["tip"],
    hostClasses: "block my-6",
    template: '<aside onclick="steal()"><slot name="body"></slot></aside>',
    slots: [{ name: "body", description: "Text", required: true }],
    variants: [{ name: "tip", description: "Yellow", parts: [] }],
    example: "<adt-c-callout>raw</adt-c-callout>",
  }],
}

function show(overrides: Partial<StoryboardDesignResponse> = {}) {
  state.query = { data: { availability: "available", isPart: false, version: 3, design: DESIGN, previews: { callout: "<p>expanded</p>" }, ...overrides }, isPending: false, isError: false }
  return render(<StoryboardDesignView bookLabel="book" />)
}

beforeEach(() => { state.query = {} })
afterEach(cleanup)

it("AC-9: shows the stored design with honest coverage and failed components", () => {
  const { container } = show()
  const text = container.textContent!
  expect(text).toContain("Book design v3")
  expect(text).toContain("2 of 40 pages inspected (1, 4)")
  expect(text).toContain("7 of 9 section patterns covered")
  expect(text).toContain("1 of 2 planned components built")
  expect(text).toContain("custom type - caption")
  expect(text).toContain("Some components could not be built: timeline")
  expect(text).toContain("The next Storyboard run tries them again.")
  expect(text).toContain("Warm cream pages.")
  expect(text).toContain("bg-[#FFF4D6]")
  expect(text).toContain("openai:gpt-test")
})

it("AC-9: component details use the preview frame and show model-written HTML only as text", () => {
  const { container } = show()
  expect(screen.queryByTestId("sanitized-preview")).toBeNull()
  const toggle = screen.getByRole("button", { name: "Show details of callout" })
  expect(toggle.getAttribute("aria-expanded")).toBe("false")
  fireEvent.click(toggle)
  expect(screen.getByTestId("sanitized-preview").textContent).toBe("<p>expanded</p>")
  expect(container.textContent).toContain(DESIGN.components[0].template)
  expect(container.querySelector("aside, slot, adt-c-callout, [onclick]")).toBeNull()
})

it.each([
  ["no design yet", {}, "The design is prepared the next time Storyboard runs."],
  ["a part", { isPart: true }, "This is part of a larger book. Its design comes from the main book when Storyboard runs here."],
  ["components off", { availability: "turned-off" as const }, "The shared book design is turned off for this book."],
  ["fixed layout", { availability: "fixed-layout" as const }, "Fixed-layout books keep the original page layout, so they don't use a shared design."],
  ["templates only", { availability: "not-applicable" as const }, "No section of this book uses an AI layout that supports a shared design."],
  ["a small book", { availability: "too-few-sections" as const }, "Fewer than 8 sections of this book can use a shared design, so Storyboard doesn't prepare one."],
])("AC-9: explains the empty state for %s", (_name, overrides, reason) => {
  show({ version: null, design: null, previews: {}, ...overrides })
  expect(screen.getByText("No book design yet")).toBeTruthy()
  expect(screen.getByText(reason)).toBeTruthy()
})

it("AC-9: says when components were skipped and does not list steps that never ran", () => {
  const { container } = show({ design: { ...DESIGN, components: [], coverage: { ...DESIGN.coverage, plannedComponents: 0, failedComponents: [], componentsSkipped: "too-few-sections" } }, previews: {} })
  const text = container.textContent!
  expect(text).toContain("Components were skipped because fewer than 16 sections can use them. Pages still use the style guide and the shared styles.")
  expect(text).toContain("bg-[#FFF4D6]")
  expect(text).toContain("Prompts: foundation")
  expect(text).not.toContain("foundation, plan")
  expect(text).not.toContain("planned components built")
  expect(text).not.toContain("This design has no components.")
})

it("AC-9: keeps showing a stored design when components are off, and says it is unused", () => {
  show({ availability: "turned-off" })
  expect(screen.getByText("New pages don't use this design")).toBeTruthy()
  expect(screen.getByText("Warm cream pages.")).toBeTruthy()
})

it("reports a failed load", () => {
  state.query = { isPending: false, isError: true }
  render(<StoryboardDesignView bookLabel="book" />)
  expect(screen.getByText("The book design could not be loaded")).toBeTruthy()
})

it.each([
  ["used components still on the page", { fingerprint: "f", version: 3, components: [{ key: "callout" }, { key: "gone" }] }, "Components: callout"],
  ["no components", { fingerprint: "f", version: 3, components: [] }, "No components used"],
  ["a fallback", { fingerprint: "f", version: 3, components: [], fallback: "section-failed" as const }, "Reusable components did not work here, so this section uses standard page generation."],
])("AC-9: the section summary shows the design version and %s", (_name, usage: SectionDesignUsage, expected) => {
  render(<SectionDesignSummary bookLabel="book" usage={usage} html="<section><adt-c-callout><p>x</p></adt-c-callout></section>" />)
  expect(screen.getByRole("link", { name: "Book design v3" }).getAttribute("href")).toBe("#book-design")
  expect(screen.getByText(expected)).toBeTruthy()
})