// @vitest-environment jsdom
import React, { createContext, useContext, useState, type ReactNode } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"

const join = (strings: TemplateStringsArray | { message: string }, ...values: unknown[]): string =>
  "message" in strings ? strings.message :
  strings.reduce((text, part, index) => text + part + (index < values.length ? String(values[index]) : ""), "")
const saveActions = vi.hoisted(() => ({ stay: async () => {}, restoring: (_next: boolean) => {} }))

// Vitest does not compile Lingui macros.
vi.mock("@lingui/core/macro", () => ({ plural: (n: number, forms: { one: string; other: string }) => (n === 1 ? forms.one : forms.other).replace("#", String(n)), 
  msg: (strings: TemplateStringsArray, ...values: unknown[]) => ({ message: join(strings, ...values) }),
}))
vi.mock("@lingui/react/macro", () => ({
  Trans: ({ children }: { children: ReactNode }) => <>{children}</>,
  useLingui: () => ({ t: join, i18n: { _: (d: { message: string }) => d.message } }),
}))

const term = (id: string, word: string, extra: Record<string, unknown> = {}) => ({ id, word, definition: `${word} definition`, variations: [], emojis: [], ...extra })
// SPEC-0001 B6.7 / AC-42: `ai`, `manual` and absent-`source` (unknown) terms.
const glossary = {
  version: 1,
  identitySignature: "identity-1",
  generatedAt: "2026-01-01T00:00:00.000Z",
  items: [
    term("gl001", "Nile", { source: "ai" }),
    term("gl002", "Delta", { source: "manual" }),
    term("gl003", "Papyrus"),
    term("gl004", "Reed", { pruned: true }),
  ] as Array<Record<string, unknown>>,
}
let servedGlossary: typeof glossary = glossary
const HeaderContext = createContext<{ setExtra: (extra: ReactNode) => void }>({ setExtra: () => {} })
vi.mock("../../components/StepViewRouter", () => ({ useStepHeader: () => useContext(HeaderContext) }))
vi.mock("@/hooks/use-glossary", () => ({ useGlossary: () => ({ data: servedGlossary, isLoading: false }) }))
vi.mock("@/hooks/use-stage-status", () => ({ useStageStatus: () => ({ isCompleted: false, isRunning: false }) }))
vi.mock("./GlossaryLandingPage", () => ({ GlossaryLandingPage: () => <div>Glossary landing</div> }))
vi.mock("@/hooks/use-sign-language-videos", () => ({
  useSignLanguageVideos: () => ({ data: { videos: [] } }),
  useUploadSignLanguageVideo: () => ({ mutate: vi.fn(), isPending: false }),
  useAssignSignLanguageVideo: () => ({ mutate: vi.fn(), isPending: false }),
  useDeleteSignLanguageVideo: () => ({ mutate: vi.fn(), isPending: false }),
}))
vi.mock("@/hooks/use-book-run", () => ({ useBookRun: () => ({ stageState: () => "idle", queueRun: vi.fn() }) }))
vi.mock("@/hooks/use-api-key", () => ({ useApiKey: () => ({ apiKey: "" }), useBookStructuredTextAvailability: () => true }))
vi.mock("../../components/StageRunCard", () => ({ StageRunCard: () => null }))
vi.mock("../../components/VersionPicker", () => ({
  VersionPicker: ({ onSave, onSaveStay, onRestoringChange, dirty, saving }: { onRestoringChange: (next: boolean) => void; onSave: () => void; onSaveStay: () => Promise<void>; dirty: boolean; saving: boolean }) => {
    saveActions.stay = onSaveStay
    saveActions.restoring = onRestoringChange
    return <button type="button" disabled={!dirty || saving} onClick={onSave}>Save</button>
  },
}))
vi.mock("./AddGlossaryDialog", () => ({ AddGlossaryDialog: () => null }))
vi.mock("./components/GlossaryImagePickerDialog", () => ({ GlossaryImagePickerDialog: () => null }))
vi.mock("./components/GlossaryHintBanner", () => ({ GlossaryHintBanner: () => null }))
vi.mock("./lib/occurrences", () => ({ useGlossaryOccurrences: () => ({ byItem: new Map(), isLoading: false }) }))
vi.mock("@/api/client", () => ({ api: { updateGlossary: vi.fn() }, BASE_URL: "", getSignLanguageVideoUrl: () => "" }))

vi.mock("@/components/ui/sonner", () => ({ toast: { error: vi.fn() } }))
const { toast } = await import("@/components/ui/sonner")
const { api } = await import("@/api/client")
const { TooltipProvider } = await import("@/components/ui/tooltip")
const { GlossaryIndex } = await import("./GlossaryIndex")
let client: QueryClient


function mount() {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(<QueryClientProvider client={client}><TooltipProvider><Harness /></TooltipProvider></QueryClientProvider>)
}
function Harness() {
  const [extra, setExtra] = useState<ReactNode>(null)
  return <HeaderContext.Provider value={{ setExtra }}><header>{extra}</header><GlossaryIndex bookLabel="book" /></HeaderContext.Provider>
}
const words = () => ["Nile", "Delta", "Papyrus", "Reed"].filter((word) => screen.queryByText(word, { selector: "span" }))
const protectedSwitch = () => screen.getByRole("switch") as HTMLButtonElement

beforeEach(() => {
  vi.clearAllMocks()
  servedGlossary = glossary
  vi.stubGlobal("IntersectionObserver", class { observe() {} disconnect() {} })
})
afterEach(() => {
  cleanup()
  client?.clear()
  vi.unstubAllGlobals()
})

it("AC-42: shows each term's provenance with the shared legacy badge for unknown terms", async () => {
  mount()
  await screen.findByText("Papyrus", { selector: "span" })
  expect(screen.getAllByLabelText("Generated by AI")).toHaveLength(1)
  expect(screen.getAllByLabelText("Added manually")).toHaveLength(1)
  // Papyrus is listed under the default Active filter: one icon label plus one badge.
  expect(screen.getAllByLabelText("Legacy · protected")).toHaveLength(1)
  expect(screen.getAllByText("Legacy · protected", { selector: "span" })).toHaveLength(1)
})

it("AC-42: Protected only lists and counts manual and unknown terms, excludes ai, and combines with the active/pruned filter and search", async () => {
  mount()
  await screen.findByText("Nile", { selector: "span" })
  expect(protectedSwitch().textContent).toBe("Protected only2")
  fireEvent.click(protectedSwitch())
  expect(protectedSwitch().getAttribute("aria-checked")).toBe("true")
  expect(words()).toEqual(["Delta", "Papyrus"])
  fireEvent.click(screen.getByRole("button", { name: /^Pruned/ }))
  expect(words()).toEqual(["Reed"])
  fireEvent.click(screen.getByRole("button", { name: /^All/ }))
  expect(words()).toEqual(["Delta", "Papyrus", "Reed"])
  fireEvent.change(screen.getByPlaceholderText("Search terms or definitions…"), { target: { value: "pap" } })
  expect(words()).toEqual(["Papyrus"])
  fireEvent.change(screen.getByPlaceholderText("Search terms or definitions…"), { target: { value: "nile" } })
  expect(words()).toEqual([])
  expect(screen.getByText("No terms match your search")).toBeTruthy()
})

it("AC-42: pruning the last protected term resets the filter, and display writes no source", async () => {
  servedGlossary = { ...glossary, items: [glossary.items[0], glossary.items[2]] }
  mount()
  await screen.findByText("Papyrus", { selector: "span" })
  fireEvent.click(protectedSwitch())
  expect(words()).toEqual(["Papyrus"])
  fireEvent.click(screen.getByTitle("Prune this term — it will be hidden from output and excluded from future regenerations."))
  await waitFor(() => expect(protectedSwitch().getAttribute("aria-checked")).toBe("false"))
  expect(protectedSwitch().disabled).toBe(true)
  expect(words()).toEqual(["Nile"])
  fireEvent.click(await screen.findByRole("button", { name: "Save" }))
  await waitFor(() => expect(api.updateGlossary).toHaveBeenCalled())
  const saved = vi.mocked(api.updateGlossary).mock.calls[0][1] as { items: Array<Record<string, unknown>> }
  expect(saved.items.find((item) => item.id === "gl003")).toEqual({ ...glossary.items[2], pruned: true })
})
