// @vitest-environment jsdom
import React, { type ReactNode } from "react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"

// The hooks hand back the same objects on every render, as TanStack Query does.
const book = vi.hoisted(() => ({ active: { merged: {} as Record<string, unknown> }, config: { config: {} }, book: { languageCode: "en" } }))
const join = (strings: TemplateStringsArray | { message: string }, ...values: unknown[]): string =>
  "message" in strings ? strings.message : strings.reduce((text, part, index) => text + part + (values[index] ?? ""), "")
vi.mock("@lingui/core/macro", () => ({ msg: (strings: TemplateStringsArray, ...values: unknown[]) => ({ message: join(strings, ...values) }) }))
vi.mock("@lingui/react/macro", () => ({ Trans: ({ children }: { children: ReactNode }) => <>{children}</>, useLingui: () => ({ t: join, i18n: { locale: "en", _: (value: { message: string }) => value.message } }) }))
vi.mock("@tanstack/react-router", () => ({ Link: ({ children }: { children: ReactNode }) => <span>{children}</span> }))
vi.mock("@/hooks/use-book-config", () => ({ useBookConfig: () => ({ data: book.config }), useUpdateBookConfig: () => ({ mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false }) }))
vi.mock("@/hooks/use-debug", () => ({ useActiveConfig: () => ({ data: book.active }) }))
vi.mock("@/hooks/use-books", () => ({ useBook: () => ({ data: book.book }) }))
vi.mock("@/hooks/use-api-key", () => ({ useApiKey: () => ({ hasApiKey: true, hasAzureKey: true, hasGeminiKey: true, hasElevenLabsKey: true }), useWordHighlightingUnavailable: () => false }))
vi.mock("@/hooks/use-stage-settings-bar", () => ({ useStageSettingsBar: () => {} }))
vi.mock("@/api/client", () => ({ BASE_URL: "", api: { getVoiceMappings: vi.fn().mockResolvedValue({}), getSpeechInstructions: vi.fn().mockResolvedValue({}), listCaptionedImages: vi.fn().mockResolvedValue({ images: [] }) } }))
vi.mock("@/components/pipeline/components/ModelSelect", () => ({ ModelSelect: () => null, OPENAI_TTS_MODELS: [], AZURE_TTS_MODELS: [], GEMINI_TTS_MODELS: [], ELEVENLABS_TTS_MODELS: [], IMAGE_MODEL_GROUPS: [], LLM_MODEL_GROUPS: [] }))
vi.mock("@/components/pipeline/components/PromptViewer", () => ({ PromptViewer: () => null, savePromptDraft: vi.fn(), toPromptDraft: vi.fn() }))
vi.mock("@/components/LanguagePicker", () => ({ LanguagePicker: () => null }))
vi.mock("./components/SpeechPromptsEditor", () => ({ SpeechPromptsEditor: () => null }))
vi.mock("./components/CoreTtsProfilesEditor", () => ({ CoreTtsProfilesEditor: () => null }))
vi.mock("./components/VoiceMappingsEditor", () => ({ VoiceMappingsEditor: () => null }))
vi.mock("./components/SelectImagesDialog", () => ({ SelectImagesDialog: () => null }))
vi.mock("./components/WordHighlightPreview", () => ({ WordHighlightPreview: () => null }))
vi.mock("./components/ElevenLabsVoiceTuning", () => ({ ElevenLabsVoiceTuning: () => null }))
vi.mock("./components/ProviderVoicePicker", () => ({ ProviderVoicePicker: () => null }))

const { TooltipProvider } = await import("@/components/ui/tooltip")
const { LanguageSettings } = await import("./LanguageSettings")
let client: QueryClient
function renderSpeechSettings(speech: Record<string, unknown>) {
  book.active = { merged: { editing_language: "en", output_languages: ["fr"], speech } }
  client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
  return render(<QueryClientProvider client={client}><TooltipProvider><LanguageSettings bookLabel="book" tab="speech" stageSlug="speech" /></TooltipProvider></QueryClientProvider>)
}
const temperatureInput = () => screen.getByText("Temperature").parentElement!.querySelector("input")!
const temperatureWarning = () => screen.queryByText(/makes Gemini's text-to-speech models return no audio/)
beforeEach(() => { vi.clearAllMocks() })
afterEach(() => { cleanup(); client?.clear() })

it("AC-8: scopes Gemini controls to books with a language routed to Gemini", () => {
  renderSpeechSettings({ default_provider: "openai" })
  expect(screen.queryByText("Gemini settings")).toBeNull()
  expect(screen.queryByText("Sampling")).toBeNull()
  expect(screen.queryByText("Temperature")).toBeNull()
  expect(screen.queryByText("Seed")).toBeNull()
  cleanup()

  renderSpeechSettings({ default_provider: "openai", providers: { gemini: { languages: ["fr"] } } })
  expect(screen.getByText("Gemini settings")).toBeTruthy()
  expect(screen.getByText("Sampling")).toBeTruthy()
  expect(screen.getByText("Temperature")).toBeTruthy()
  expect(screen.getByText("Seed")).toBeTruthy()
})

it("AC-2: warns at a saved temperature of 0.4 or below and names that range", () => {
  renderSpeechSettings({ default_provider: "gemini", temperature: 0.4 })
  expect(temperatureInput().value).toBe("0.4")
  expect(temperatureWarning()?.textContent).toContain("A temperature of 0.4 or below")
})

it("AC-2: judges a typed temperature when the field is left, not on each keystroke, and keeps the value", () => {
  renderSpeechSettings({ default_provider: "gemini" })
  const type = (value: string) => fireEvent.change(temperatureInput(), { target: { value } })

  // On the way to 0.7 the field passes through "0" and "0.": no warning yet.
  fireEvent.focus(temperatureInput())
  type("0")
  expect(temperatureWarning()).toBeNull()
  type("0.")
  expect(temperatureWarning()).toBeNull()
  type("0.7")
  fireEvent.blur(temperatureInput())
  expect(temperatureWarning()).toBeNull()

  fireEvent.focus(temperatureInput())
  type("0.4")
  expect(temperatureWarning()).toBeNull()
  fireEvent.blur(temperatureInput())
  expect(temperatureWarning()).not.toBeNull()
  expect(temperatureInput().value).toBe("0.4")

  // Coming back to fix it: a warning already shown stays while the value is
  // still in the range, and goes the moment the value leaves it.
  fireEvent.focus(temperatureInput())
  expect(temperatureWarning()).not.toBeNull()
  type("0.3")
  expect(temperatureWarning()).not.toBeNull()
  type("0.45")
  expect(temperatureWarning()).toBeNull()
  // Once gone, it waits for the field to be left again.
  type("0.4")
  expect(temperatureWarning()).toBeNull()
  fireEvent.blur(temperatureInput())
  expect(temperatureWarning()).not.toBeNull()

  fireEvent.focus(temperatureInput())
  type("")
  fireEvent.blur(temperatureInput())
  expect(temperatureWarning()).toBeNull()
})

it("AC-7: judges a typed character cap when the field is left, not on each keystroke", () => {
  renderSpeechSettings({ default_provider: "gemini", batch_by_page: true })
  const input = () => screen.getByText("Split requests longer than (characters)").parentElement!.querySelector("input")!
  const notice = () => screen.queryByText(/Values below 120 are raised to 120 when you save/)
  const type = (value: string) => fireEvent.change(input(), { target: { value } })

  // On the way to 120 the field passes through "1" and "12": no notice yet.
  fireEvent.focus(input())
  type("1")
  expect(notice()).toBeNull()
  type("12")
  expect(notice()).toBeNull()
  type("120")
  fireEvent.blur(input())
  expect(notice()).toBeNull()

  fireEvent.focus(input())
  type("50")
  expect(notice()).toBeNull()
  fireEvent.blur(input())
  expect(notice()).not.toBeNull()
  expect(input().value).toBe("50")

  // A notice already shown stays while the value is still too low.
  fireEvent.focus(input())
  type("5")
  expect(notice()).not.toBeNull()
  type("500")
  expect(notice()).toBeNull()
})

it("AC-7: shows the notice for a saved character cap below the floor", () => {
  renderSpeechSettings({ default_provider: "gemini", batch_by_page: true, batch_max_chars: 50 })
  expect(screen.queryByText(/Values below 120 are raised to 120 when you save/)).not.toBeNull()
})
