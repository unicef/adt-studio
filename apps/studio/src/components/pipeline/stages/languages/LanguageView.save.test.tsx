// @vitest-environment jsdom
import React, { type ReactNode } from "react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"

const speechRouting = vi.hoisted(() => ({ languages: ["fr", "es"], config: {} as Record<string, unknown>, tts: { languages: {} } as { languages: Record<string, { entries: unknown[]; failed?: unknown[]; storageLanguage?: string; duplicateTextIds?: string[] }> }, available: [] as string[], globalAvailable: false, queueRun: vi.fn() }))
const saveActions = vi.hoisted(() => ({ stay: async () => {}, restoring: (_next: boolean) => {}, speechRestoring: false, discard: () => {}, speechEditing: (_id: string, _language: string, _editing: boolean) => {} }))
const join = (strings: TemplateStringsArray | { message: string }, ...values: unknown[]): string =>
  "message" in strings ? strings.message : strings.reduce((text, part, index) => text + part + (values[index] ?? ""), "")
vi.mock("@lingui/core/macro", () => ({ plural: (n: number, forms: { one: string; other: string }) => (n === 1 ? forms.one : forms.other).replace("#", String(n)),  msg: (strings: TemplateStringsArray, ...values: unknown[]) => ({ message: join(strings, ...values) }) }))
vi.mock("@lingui/react/macro", () => ({ Trans: ({ children }: { children: ReactNode }) => <>{children}</>, useLingui: () => ({ t: join, i18n: { locale: "en", _: (value: { message: string }) => value.message } }) }))
vi.mock("@tanstack/react-router", () => ({ Link: ({ children }: { children: ReactNode }) => <span>{children}</span> }))
vi.mock("@tanstack/react-virtual", () => ({ useVirtualizer: ({ count }: { count: number }) => ({ getTotalSize: () => count * 100, getVirtualItems: () => Array.from({ length: count }, (_, index) => ({ index, key: index, start: index * 100, size: 100 })), measureElement: () => {}, scrollToIndex: () => {} }) }))
vi.mock("@/hooks/use-book-config", () => ({ useBookConfig: () => ({ data: { config: {} } }), useUpdateBookConfig: () => ({ mutateAsync: vi.fn() }) }))
vi.mock("@/hooks/use-debug", () => ({ useActiveConfig: () => ({ data: { merged: { output_languages: speechRouting.languages, editing_language: "en", speech: speechRouting.config, translation_evaluation: { enabled: false } } } }) }))
vi.mock("@/hooks/use-books", () => ({ useBook: () => ({ data: { languageCode: "en" }, isLoading: false }) }))
vi.mock("@/hooks/use-book-run", () => ({ useBookRun: () => ({ stageState: () => "done", stepProgress: {}, queueRun: speechRouting.queueRun, cancelRun: vi.fn(), isCancelling: false }) }))
vi.mock("@/hooks/use-book-tasks", () => ({ useBookTasks: () => ({ isTaskRunning: () => false, tasks: [] }) }))
vi.mock("@/hooks/use-stage-missing-counts", () => ({ useStageMissingCounts: () => ({ translate: 0, speech: 0 }) }))
vi.mock("@/hooks/use-api-key", () => ({ useApiKey: () => ({ isAvailable: (_modality: string, model: string) => speechRouting.available.includes(model?.split(":")[0]), hasSpeechProvider: speechRouting.globalAvailable, hasTranscriber: false }), useBookStructuredTextAvailability: () => true, useWordHighlightingUnavailable: () => true }))
vi.mock("@/hooks/use-elevenlabs-voices", () => ({ useElevenLabsVoices: () => ({ describeVoice: () => "" }) }))
vi.mock("@/hooks/use-tts", () => ({ useTTSData: () => ({ data: speechRouting.tts }) }))
vi.mock("../../components/StepViewRouter", () => ({ useStepHeader: () => ({ headerSlotEl: document.body }) }))
vi.mock("../../components/OutputReview", () => ({ OutputReview: () => null, useOutputs: () => ({ data: { outputs: [] } }) }))
vi.mock("./components/CoreTtsSpeechEditor", () => ({ CoreTtsBadges: () => null, CoreTtsSpeechEditor: ({ onEditingChange, restoring }: { onEditingChange: typeof saveActions.speechEditing; restoring: boolean }) => { saveActions.speechEditing = onEditingChange; saveActions.speechRestoring = restoring; return null } }))
vi.mock("@/components/pipeline/components/VersionPicker", () => ({ VersionPicker: ({ onSave, onSaveStay, onDiscard, onRestoringChange, dirty, saving }: { onRestoringChange: (next: boolean) => void; onSave: () => Promise<void>; onSaveStay: () => Promise<void>; onDiscard: () => void; dirty: boolean; saving: boolean }) => {
  saveActions.stay = onSaveStay
  saveActions.discard = onDiscard
  saveActions.restoring = onRestoringChange
  return <button disabled={!dirty || saving} onClick={() => { void onSave().catch(() => {}) }}>Save translation</button>
} }))
vi.mock("@/api/client", async (importOriginal) => ({ ApiError: (await importOriginal<typeof import("@/api/client")>()).ApiError, BASE_URL: "", getAudioUrl: vi.fn(() => ""), api: { getTextCatalog: vi.fn(), getEasyRead: vi.fn().mockResolvedValue(null), listTranslatedImages: vi.fn().mockResolvedValue({ images: [] }), updateTranslation: vi.fn(), getVoiceMappings: vi.fn().mockResolvedValue({}), getWordTimestamps: vi.fn(), saveWordTimestamps: vi.fn() } }))

const { api, getAudioUrl, ApiError } = await import("@/api/client")
const { TooltipProvider } = await import("@/components/ui/tooltip")
const { LanguageView } = await import("./LanguageView")
const translationReply = (version: number, data: unknown) => ({ version, entries: (data as { entries: import("@/api/client").TextCatalogEntry[] }).entries })
const savedTranslation = (version: number) => async (_label: string, _language: string, data: unknown) => translationReply(version, data)
let client: QueryClient
beforeEach(() => { vi.clearAllMocks(); speechRouting.languages = ["fr", "es"]; speechRouting.config = {}; speechRouting.tts = { languages: {} }; speechRouting.available = []; speechRouting.globalAvailable = false; saveActions.stay = async () => { throw new Error("Save controls have not rendered") } })
afterEach(() => { cleanup(); client?.clear() })

it.each(["conflict", "successor"])("Save & leave retains a translation %s draft and permits a guarded retry", async mode => {
  const catalog = { version: 4, entries: [{ id: "pg001_text", text: "Original source" }], translations: { fr: { version: 1, sourceSignature: "source", entries: [{ id: "pg001_text", text: "Traduction originale" }] } } }
  client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
  client.setQueryData(["books", "book", "text-catalog"], catalog)
  vi.mocked(api.getTextCatalog).mockResolvedValue(catalog as never)
  let finish!: () => void
  vi.mocked(api.updateTranslation).mockImplementationOnce((_label, _language, data) => new Promise((resolve, reject) => { finish = () => mode === "conflict" ? reject(new Error("Translation changed")) : resolve(translationReply(2, data)) })).mockImplementation(savedTranslation(3))
  render(<QueryClientProvider client={client}><TooltipProvider><LanguageView bookLabel="book" /></TooltipProvider></QueryClientProvider>)
  fireEvent.change(await screen.findByPlaceholderText("Pending..."), { target: { value: "First submitted translation" } })
  let saved!: Promise<void>
  let settled = false
  await act(async () => { saved = saveActions.stay(); void saved.then(() => { settled = true }, () => { settled = true }) })
  expect(settled).toBe(false)
  await act(async () => { await expect(saveActions.stay()).rejects.toThrow("A save is still in progress") })
  expect(api.updateTranslation).toHaveBeenCalledTimes(1)
  if (mode === "successor") fireEvent.change(screen.getByPlaceholderText("Pending..."), { target: { value: "Newer translation draft" } })
  await act(async () => { finish(); await expect(saved).rejects.toBeInstanceOf(Error) })
  const retained = mode === "successor" ? "Newer translation draft" : "First submitted translation"
  expect((screen.getByPlaceholderText("Pending...") as HTMLTextAreaElement).value).toBe(retained)
  await act(async () => { await saveActions.stay() })
  expect(api.updateTranslation).toHaveBeenLastCalledWith("book", "fr", expect.objectContaining({ baseVersion: mode === "successor" ? 2 : 1, sourceVersion: 4, sourceSignature: "source", entries: [{ id: "pg001_text", text: retained }] }))
  expect((screen.getByRole("button", { name: "Save translation" }) as HTMLButtonElement).disabled).toBe(true)
})

function renderLanguages(stageSlug = "translate") {
  const catalog = { version: 4, entries: [{ id: "pg001_text", text: "Original source" }], translations: {
    fr: { version: 1, sourceSignature: "source-fr", entries: [{ id: "pg001_text", text: "Traduction originale" }] },
    es: { version: 7, sourceSignature: "source-es", entries: [{ id: "pg001_text", text: "Traducción original" }] },
  } }
  client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
  client.setQueryData(["books", "book", "text-catalog"], catalog)
  vi.mocked(api.getTextCatalog).mockResolvedValue(catalog as never)
  return render(<QueryClientProvider client={client}><TooltipProvider><LanguageView bookLabel="book" stageSlug={stageSlug} /></TooltipProvider></QueryClientProvider>)
}

it("keeps the selected language and unsaved translation when another language is clicked", async () => {
  renderLanguages()
  const input = await screen.findByPlaceholderText("Pending...")
  const spanish = screen.getByRole("button", { name: /Spanish.*es/ }) as HTMLButtonElement
  // The ref guard also covers a click in the same batch as the edit, before
  // React has rendered the disabled pill.
  act(() => {
    fireEvent.change(input, { target: { value: "French draft to keep" } })
    fireEvent.click(spanish)
  })
  expect(spanish.disabled).toBe(true)
  expect(spanish.title).toBe("Save or discard your edits first")
  expect(screen.getByText("Save or discard your edits first")).toBeTruthy()
  expect((screen.getByPlaceholderText("Pending...") as HTMLTextAreaElement).value).toBe("French draft to keep")
  expect(api.updateTranslation).not.toHaveBeenCalled()

  act(() => saveActions.discard())
  expect(spanish.disabled).toBe(false)
  fireEvent.click(spanish)
  expect((screen.getByPlaceholderText("Pending...") as HTMLTextAreaElement).value).toBe("Traducción original")
})

it("keeps a saving language selected after discard and uses the next language's own version", async () => {
  renderLanguages()
  let finish!: () => void
  vi.mocked(api.updateTranslation)
    .mockImplementationOnce((_label, _language, data) => new Promise(resolve => { finish = () => resolve(translationReply(2, data)) }))
    .mockImplementation(savedTranslation(8))
  fireEvent.change(await screen.findByPlaceholderText("Pending..."), { target: { value: "Submitted French" } })
  let saved!: Promise<void>
  await act(async () => { saved = saveActions.stay() })
  act(() => saveActions.discard())
  const spanish = screen.getByRole("button", { name: /Spanish.*es/ }) as HTMLButtonElement
  expect(spanish.disabled).toBe(true)
  expect(spanish.title).toBe("Please wait for the current operation to finish")
  fireEvent.click(spanish)
  expect((screen.getByPlaceholderText("Pending...") as HTMLTextAreaElement).value).toBe("Traduction originale")
  await act(async () => { finish(); await saved })
  expect(spanish.disabled).toBe(false)
  fireEvent.click(spanish)
  fireEvent.change(screen.getByPlaceholderText("Pending..."), { target: { value: "New Spanish translation" } })
  await act(async () => { await saveActions.stay() })
  expect(api.updateTranslation).toHaveBeenLastCalledWith("book", "es", {
    baseVersion: 7, sourceVersion: 4, sourceSignature: "source-es",
    entries: [{ id: "pg001_text", text: "New Spanish translation" }],
  })
})

it("keeps the selected language while a prepared speech editor has a draft", async () => {
  renderLanguages()
  await screen.findByPlaceholderText("Pending...")
  const spanish = screen.getByRole("button", { name: /Spanish.*es/ }) as HTMLButtonElement
  act(() => {
    saveActions.speechEditing("pg001_text", "fr", true)
    fireEvent.click(spanish)
  })
  expect(spanish.disabled).toBe(true)
  expect((screen.getByPlaceholderText("Pending...") as HTMLTextAreaElement).value).toBe("Traduction originale")
  act(() => saveActions.speechEditing("pg001_text", "fr", false))
  expect(spanish.disabled).toBe(false)
  fireEvent.click(spanish)
  expect((screen.getByPlaceholderText("Pending...") as HTMLTextAreaElement).value).toBe("Traducción original")
})

it("allows a language change after every text edit is reverted", async () => {
  renderLanguages()
  const input = await screen.findByPlaceholderText("Pending...")
  fireEvent.change(input, { target: { value: "Temporary French draft" } })
  fireEvent.change(input, { target: { value: "Traduction originale" } })
  const spanish = screen.getByRole("button", { name: /Spanish.*es/ }) as HTMLButtonElement
  expect(spanish.disabled).toBe(false)
  fireEvent.click(spanish)
  expect((screen.getByPlaceholderText("Pending...") as HTMLTextAreaElement).value).toBe("Traducción original")
  expect(api.updateTranslation).not.toHaveBeenCalled()
})

it.each(["success", "failure"])("ignores an old book's late translation %s while a new book is saving", async outcome => {
  const view = renderLanguages()
  const firstCatalog = client.getQueryData(["books", "book", "text-catalog"]) as { version: number; entries: {id: string; text: string}[]; translations: {fr: {version: number; sourceSignature: string; entries: {id: string; text: string}[]}} }
  const otherCatalog = { ...firstCatalog, translations: { fr: { ...firstCatalog.translations.fr, version: 7, sourceSignature: "other-source" } } }
  client.setQueryData(["books", "other", "text-catalog"], otherCatalog)
  vi.mocked(api.getTextCatalog).mockImplementation(async label => (label === "other" ? otherCatalog : firstCatalog) as never)
  let finishFirst!: () => void
  let finishOther!: () => void
  vi.mocked(api.updateTranslation)
    .mockImplementationOnce((_label, _language, data) => new Promise((resolve, reject) => { finishFirst = () => outcome === "failure" ? reject(new Error("First book changed")) : resolve(translationReply(2, data)) }))
    .mockImplementationOnce((_label, _language, data) => new Promise(resolve => { finishOther = () => resolve(translationReply(8, data)) }))
    .mockImplementation(savedTranslation(9))
  fireEvent.change(await screen.findByPlaceholderText("Pending..."), { target: { value: "First book submitted" } })
  fireEvent.click(screen.getByRole("button", { name: "Save translation" }))
  view.rerender(<QueryClientProvider client={client}><TooltipProvider><LanguageView bookLabel="other" /></TooltipProvider></QueryClientProvider>)
  fireEvent.change(await screen.findByPlaceholderText("Pending..."), { target: { value: "Other book submitted" } })
  fireEvent.click(screen.getByRole("button", { name: "Save translation" }))
  expect(api.updateTranslation).toHaveBeenLastCalledWith("other", "fr", expect.objectContaining({ baseVersion: 7, sourceSignature: "other-source" }))
  fireEvent.change(screen.getByPlaceholderText("Pending..."), { target: { value: "Other book successor" } })
  await act(async () => { finishFirst(); await new Promise(resolve => setTimeout(resolve, 450)) })
  expect((screen.getByPlaceholderText("Pending...") as HTMLTextAreaElement).value).toBe("Other book successor")
  expect((screen.getByRole("button", { name: "Save translation" }) as HTMLButtonElement).disabled).toBe(true)
  expect(screen.queryByText("First book changed")).toBeNull()
  await act(async () => { finishOther(); await new Promise(resolve => setTimeout(resolve, 450)) })
  await act(async () => { await saveActions.stay() })
  expect(api.updateTranslation).toHaveBeenLastCalledWith("other", "fr", expect.objectContaining({ baseVersion: 8, sourceSignature: "other-source", entries: [{ id: "pg001_text", text: "Other book successor" }] }))
})


it("blocks translation, language selection and prepared speech editing during restore", async () => {
  renderLanguages()
  fireEvent.change(await screen.findByPlaceholderText("Pending..."), {target: {value: "Retained translation draft"}})
  act(() => saveActions.restoring(true))
  const input = screen.getByPlaceholderText("Pending...") as HTMLTextAreaElement
  expect(input.matches(":disabled")).toBe(true)
  fireEvent.change(input, {target: {value: "Blocked translation"}})
  expect(input.value).toBe("Retained translation draft")
  expect(saveActions.speechRestoring).toBe(true)
  act(() => saveActions.restoring(false))
  expect(input.value).toBe("Retained translation draft")
  expect(input.matches(":disabled")).toBe(false)
  expect(saveActions.speechRestoring).toBe(false)
})

it("uses the server receipt for a first translation save without a stored row", async () => {
  const catalog = { version: 4, entries: [{ id: "pg001_text", text: "Original source" }], translations: {}, translationSourceSignatures: { fr: "first-fr-source", es: "first-es-source" } }
  client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
  client.setQueryData(["books", "book", "text-catalog"], catalog)
  vi.mocked(api.getTextCatalog).mockResolvedValue(catalog as never)
  vi.mocked(api.updateTranslation).mockImplementation(savedTranslation(1))
  render(<QueryClientProvider client={client}><TooltipProvider><LanguageView bookLabel="book" /></TooltipProvider></QueryClientProvider>)
  fireEvent.change(await screen.findByPlaceholderText("Pending..."), {target: {value: "Ma première traduction"}})
  fireEvent.click(await screen.findByRole("button", {name: "Save translation"}))
  await waitFor(() => expect(api.updateTranslation).toHaveBeenCalledTimes(1))
  expect(api.updateTranslation).toHaveBeenCalledWith("book", "fr", {entries: [{id: "pg001_text", text: "Ma première traduction"}], baseVersion: 0, sourceVersion: 4, sourceSignature: "first-fr-source"})
})


it.each([
  {name: "book default", config: {default_provider: "gemini"}, available: ["gemini"], global: false, enabled: true},
  {name: "source language omitted from outputs", config: {default_provider: "openai", providers: {gemini: {languages: ["en"]}}}, available: ["gemini"], global: false, enabled: true},
  {name: "language override", config: {default_provider: "openai", providers: {gemini: {languages: ["fr", "es"]}}}, available: ["gemini"], global: false, enabled: true},
  {name: "secondary narrator", config: {default_provider: "openai", secondary_voices: {fr: {provider: "gemini", voice: "Kore"}}}, available: ["gemini"], global: false, enabled: true},
  {name: "unconfigured provider", config: {default_provider: "gemini"}, available: ["openai"], global: true, enabled: false},
  {name: "unrelated secondary locale", config: {default_provider: "openai", secondary_voices: {sq: {provider: "gemini", voice: "Kore"}}}, available: ["gemini"], global: false, enabled: false},
])("Speech Run honors $name rather than global provider availability", async scenario => {
  speechRouting.config = scenario.config
  speechRouting.available = scenario.available
  speechRouting.globalAvailable = scenario.global
  renderLanguages("speech")
  const run = await screen.findByRole("button", {name: "Re-run speech"}) as HTMLButtonElement
  expect(run.disabled).toBe(!scenario.enabled)
  fireEvent.click(run)
  expect(speechRouting.queueRun).toHaveBeenCalledTimes(scenario.enabled ? 1 : 0)
  if (scenario.enabled) expect(speechRouting.queueRun).toHaveBeenCalledWith(expect.objectContaining({fromStage: "speech", toStage: "speech"}))
})

it("protects timing drafts across pending saves, language/voice selection and external removal", async () => {
  speechRouting.tts = { languages: { fr: { entries: ["primary", "secondary"].map(voiceSlot => ({ textId: "pg001_text", fileName: `legacy-${voiceSlot}.mp3`, voice: voiceSlot === "primary" ? "First narrator" : "Second narrator", voiceSlot })) } } }
  const timing = { textId: "pg001_text", language: "fr", version: 1, audioIdentity: "legacy", words: [{ word: "Bonjour", start: 0, end: 1 }], duration: 1 }
  vi.mocked(api.getWordTimestamps).mockResolvedValue({ entries: { pg001_text: timing }, generatedAt: "old" })
  let finish!: (value: unknown) => void
  vi.mocked(api.saveWordTimestamps).mockImplementationOnce((_label, _language, data) => new Promise(resolve => { finish = resolve })).mockRejectedValue(new Error("Audio changed"))
  renderLanguages("speech")
  fireEvent.click(await screen.findByRole("button", { name: /words/ }))
  act(() => {
    fireEvent.change(screen.getByTitle("Start"), { target: { value: "0.100" } })
    fireEvent.click(screen.getByRole("button", { name: /Spanish.*es/ }))
    fireEvent.click(screen.getByRole("button", { name: "Second narrator" }))
  })
  fireEvent.blur(screen.getByTitle("Start"))
  fireEvent.click(screen.getByRole("button", { name: "Save", exact: true }))
  await waitFor(() => expect(api.saveWordTimestamps).toHaveBeenCalledTimes(1))
  fireEvent.change(screen.getByTitle("Start"), { target: { value: "0.200" } })
  const spanish = screen.getByRole("button", { name: /Spanish.*es/ }) as HTMLButtonElement
  const secondVoice = screen.getByRole("button", { name: "Second narrator" }) as HTMLButtonElement
  expect(spanish.disabled).toBe(true)
  expect(secondVoice.disabled).toBe(true)
  expect((screen.getByTitle("Delete all speech") as HTMLButtonElement).disabled).toBe(true)
  fireEvent.click(spanish)
  fireEvent.click(secondVoice)
  await act(async () => { finish({ ok: true, entry: { ...timing, version: 2, audioHash: "snapshot", audioIdentity: "snapshot" } }) })
  expect((screen.getByTitle("Start") as HTMLInputElement).value).toBe("0.200")
  // Another writer removes the last source and its audio/timings. The draft
  // remains visible, and saving still uses our own old acknowledgement.
  speechRouting.tts = { languages: {} }
  act(() => {
    client.setQueryData(["books", "book", "text-catalog"], { version: 5, entries: [], translations: {} })
    client.setQueryData(["books", "book", "tts-timestamps", "fr"], { entries: {}, generatedAt: "new" })
  })
  expect((await screen.findByTitle("Start") as HTMLInputElement).value).toBe("0.200")
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Save", exact: true })) })
  expect(api.saveWordTimestamps).toHaveBeenLastCalledWith("book", "fr", "pg001_text", expect.objectContaining({ baseVersion: 2, audioIdentity: "snapshot", words: [{ word: "Bonjour", start: 0.2, end: 1 }] }))
  expect(screen.getByRole("alert").textContent).toBe("Audio changed")
  expect((screen.getByTitle("Start") as HTMLInputElement).value).toBe("0.200")
})


it("uses the returned physical namespace for selected and source-language audio", async () => {
  speechRouting.tts = { languages: Object.fromEntries(["en", "fr"].map(language => [language, {
    storageLanguage: `${language}_legacy`, entries: [{ textId: "pg001_text", fileName: `${language}.mp3`, voice: "Narrator", voiceSlot: "primary" }],
  }])) }
  vi.mocked(api.getWordTimestamps).mockResolvedValue({ entries: {}, generatedAt: "old" })
  renderLanguages("speech")
  await waitFor(() => expect(getAudioUrl).toHaveBeenCalledWith("book", "fr_legacy", "fr.mp3", undefined))
  expect(getAudioUrl).toHaveBeenCalledWith("book", "en_legacy", "en.mp3", undefined)
})


it("AC-2: a failed run says so at the top, with the reason, and marks a text that kept its earlier audio", async () => {
  const reason = "Gemini TTS response did not include audio data. The configured temperature 0 is at or below 0.4. Raise speech.temperature to 0.5 or above, or leave it unset."
  speechRouting.tts = { languages: { fr: {
    entries: [{ textId: "pg001_text", fileName: "fr.mp3", voice: "Narrator", voiceSlot: "primary" }],
    failed: [
      { textId: "pg001_text", error: reason, voiceSlot: "primary" },
      { textId: "pg002_text", error: `Not attempted: an earlier Gemini request in this run returned no audio. ${reason}`, voiceSlot: "primary", notAttempted: true },
      { textId: "pg003_text", error: "Another narrator's failure", voiceSlot: "secondary" },
    ],
  } } }
  vi.mocked(api.getWordTimestamps).mockResolvedValue({ entries: {}, generatedAt: "old" })
  renderLanguages("speech")
  const notice = await screen.findByTestId("speech-failures-notice")
  // The text whose request failed and the text that was never sent are counted apart.
  expect(notice.textContent).toContain("Speech could not be generated for 1 text in the last run.")
  expect(notice.textContent).toContain("1 text was not attempted: no further request was sent after the first one returned no audio.")
  expect(notice.textContent).toContain(reason)
  expect(notice.textContent).not.toContain("Not attempted:")
  expect(notice.textContent).not.toContain("Another narrator")
  expect(notice.textContent).toContain("Texts that already had audio keep their earlier recording.")
  const badge = screen.getByText("Update failed")
  expect(badge.getAttribute("title")).toBe(reason)
  expect(screen.queryByText("Failed")).toBeNull()
})

it("AC-2: a run stopped by its first request shows the failed text and the unsent texts apart", async () => {
  const reason = "Gemini TTS response did not include audio data. Response summary: finishReason=OTHER."
  speechRouting.tts = { languages: { fr: {
    entries: [],
    failed: [
      { textId: "pg001_text", error: reason, voiceSlot: "primary" },
      { textId: "pg002_text", error: `Not attempted: an earlier Gemini request in this run returned no audio. ${reason}`, voiceSlot: "primary", notAttempted: true },
      { textId: "pg003_text", error: `Not attempted: an earlier Gemini request in this run returned no audio. ${reason}`, voiceSlot: "primary", notAttempted: true },
    ],
  } } }
  renderLanguages("speech")
  const notice = await screen.findByTestId("speech-failures-notice")
  expect(notice.textContent).toContain("Speech could not be generated for 1 text in the last run.")
  expect(notice.textContent).toContain("2 texts were not attempted: no further request was sent after the first one returned no audio.")
  expect(notice.textContent).toContain(reason)
})

it("AC-2: a notice with only unsent texts does not call them failed", async () => {
  speechRouting.tts = { languages: { fr: {
    entries: [],
    failed: [{ textId: "pg001_text", error: "Not attempted: an earlier Gemini request in this run returned no audio. finishReason=OTHER", voiceSlot: "primary", notAttempted: true }],
  } } }
  renderLanguages("speech")
  const notice = await screen.findByTestId("speech-failures-notice")
  expect(notice.textContent).not.toContain("Speech could not be generated")
  expect(notice.textContent).toContain("1 text was not attempted")
  expect(screen.getByText("Not attempted")).toBeTruthy()
  expect(screen.queryByText("Failed")).toBeNull()
})

it("AC-2: a text with no earlier audio keeps the plain Failed badge, and a clean run shows no notice", async () => {
  speechRouting.tts = { languages: { fr: { entries: [], failed: [{ textId: "pg001_text", error: "Blocked by the provider", voiceSlot: "primary" }] } } }
  renderLanguages("speech")
  const notice = await screen.findByTestId("speech-failures-notice")
  expect(notice.textContent).toContain("Speech could not be generated for 1 text in the last run.")
  expect(notice.textContent).toContain("Blocked by the provider")
  expect(notice.textContent).not.toContain("keep their earlier recording")
  expect(screen.getByText("Failed")).toBeTruthy()
  expect(screen.queryByText("Update failed")).toBeNull()
  cleanup()
  vi.mocked(getAudioUrl).mockClear()
  speechRouting.tts = { languages: { fr: { entries: [{ textId: "pg001_text", fileName: "fr.mp3", voice: "Narrator", voiceSlot: "primary" }], failed: [] } } }
  vi.mocked(api.getWordTimestamps).mockResolvedValue({ entries: {}, generatedAt: "old" })
  renderLanguages("speech")
  await waitFor(() => expect(getAudioUrl).toHaveBeenCalledWith("book", "fr", "fr.mp3", undefined))
  expect(screen.queryByTestId("speech-failures-notice")).toBeNull()
})

it("AC-6: marks audio whose slice timing was estimated, and no other audio", async () => {
  const entry = { textId: "pg001_text", fileName: "fr.mp3", voice: "Narrator", voiceSlot: "primary" }
  speechRouting.tts = { languages: { fr: { entries: [{ ...entry, alignment: "interpolated" }] } } }
  vi.mocked(api.getWordTimestamps).mockResolvedValue({ entries: {}, generatedAt: "old" })
  renderLanguages("speech")
  expect(await screen.findByText("Timing estimated")).toBeTruthy()
  cleanup()
  vi.mocked(getAudioUrl).mockClear()
  speechRouting.tts = { languages: { fr: { entries: [entry] } } }
  renderLanguages("speech")
  await waitFor(() => expect(getAudioUrl).toHaveBeenCalledWith("book", "fr", "fr.mp3", undefined))
  expect(screen.queryByText("Timing estimated")).toBeNull()
})

it("AC-5: marks a text id the speech catalog lists more than once", async () => {
  const entries = [{ textId: "pg001_text", fileName: "fr.mp3", voice: "Narrator", voiceSlot: "primary" }]
  speechRouting.tts = { languages: { fr: { entries, duplicateTextIds: ["pg001_text"] } } }
  vi.mocked(api.getWordTimestamps).mockResolvedValue({ entries: {}, generatedAt: "old" })
  renderLanguages("speech")
  expect(await screen.findByText("Repeated ID")).toBeTruthy()
  cleanup()
  vi.mocked(getAudioUrl).mockClear()
  speechRouting.tts = { languages: { fr: { entries, duplicateTextIds: ["pg999_text"] } } }
  renderLanguages("speech")
  await waitFor(() => expect(getAudioUrl).toHaveBeenCalledWith("book", "fr", "fr.mp3", undefined))
  expect(screen.queryByText("Repeated ID")).toBeNull()
})

it("recovers an unrelated stale Save without collapsing interleaved active or retired duplicate groups", async () => {
  const stored = [
    { id: "pg001_a", text: "A" },
    { id: "pg001_b", text: "Visible B", source: "ai", locations: [{ pageId: "pg001", sectionId: "pg001_sec001" }] },
    { id: "retired", text: "Old first", source: "manual" },
    { id: "pg001_c", text: "C" },
    { id: "pg001_b", text: "Hidden B", source: "manual" },
    { id: "retired", text: "Old second" },
  ]
  const catalog = { version: 4, entries: ["a", "b", "c"].map(id => ({ id: `pg001_${id}`, text: id })), translations: { fr: { version: 1, sourceSignature: "source", entries: stored } } }
  const latest = { ...catalog, translations: { fr: { ...catalog.translations.fr, version: 2, entries: stored.map(entry => entry.id === "pg001_c" ? { ...entry, text: "External C" } : entry) } } }
  client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
  client.setQueryData(["books", "book", "text-catalog"], catalog)
  vi.mocked(api.getTextCatalog).mockResolvedValue(latest as never)
  vi.mocked(api.updateTranslation).mockRejectedValueOnce(new ApiError("Translation changed", 409)).mockImplementation(savedTranslation(3))
  render(<QueryClientProvider client={client}><TooltipProvider><LanguageView bookLabel="book" /></TooltipProvider></QueryClientProvider>)
  fireEvent.change((await screen.findAllByPlaceholderText("Pending..."))[0], { target: { value: "Local A" } })
  await act(async () => { await expect(saveActions.stay()).rejects.toThrow("Translation changed") })
  expect(screen.queryByText("Conflicting changes detected")).toBeNull()
  await act(async () => { await saveActions.stay() })
  expect(api.updateTranslation).toHaveBeenLastCalledWith("book", "fr", {
    baseVersion: 2, sourceVersion: 4, sourceSignature: "source",
    entries: latest.translations.fr.entries.map(entry => entry.id === "pg001_a" ? { ...entry, text: "Local A" } : entry),
  })
})

it("recovers a first-language draft after source settings change while the entity remains absent", async () => {
  const catalog = { version: 4, entries: [{ id: "pg001_text", text: "Original source" }], translations: {}, translationSourceSignatures: { fr: "original", es: "other" } }
  const latest = { ...catalog, version: 5, translationSourceSignatures: { fr: "refreshed", es: "other" } }
  client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
  client.setQueryData(["books", "book", "text-catalog"], catalog)
  vi.mocked(api.getTextCatalog).mockResolvedValue(latest as never)
  vi.mocked(api.updateTranslation).mockRejectedValueOnce(new ApiError("Source changed", 409)).mockImplementation(savedTranslation(1))
  render(<QueryClientProvider client={client}><TooltipProvider><LanguageView bookLabel="book" /></TooltipProvider></QueryClientProvider>)
  fireEvent.change(await screen.findByPlaceholderText("Pending..."), { target: { value: "First correction" } })
  await act(async () => { await expect(saveActions.stay()).rejects.toThrow("Source changed") })
  expect((screen.getByPlaceholderText("Pending...") as HTMLTextAreaElement).value).toBe("First correction")
  expect(screen.queryByText("Saved content is unavailable; your draft is retained")).toBeNull()
  await act(async () => { await saveActions.stay() })
  expect(api.updateTranslation).toHaveBeenLastCalledWith("book", "fr", { baseVersion: 0, sourceVersion: 5, sourceSignature: "refreshed", entries: [{ id: "pg001_text", text: "First correction" }] })
})

it("treats editing the visible duplicate to the hidden copy's text as an unsaved change", async () => {
  const catalog = { version: 4, entries: [{ id: "pg001_text", text: "Source" }], translations: { fr: { version: 1, sourceSignature: "source", entries: [{ id: "pg001_text", text: "Visible first" }, { id: "pg001_text", text: "Hidden second" }] } } }
  client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
  client.setQueryData(["books", "book", "text-catalog"], catalog)
  vi.mocked(api.getTextCatalog).mockResolvedValue(catalog as never)
  vi.mocked(api.updateTranslation).mockImplementation(savedTranslation(2))
  render(<QueryClientProvider client={client}><TooltipProvider><LanguageView bookLabel="book" /></TooltipProvider></QueryClientProvider>)
  fireEvent.change(await screen.findByPlaceholderText("Pending..."), { target: { value: "Hidden second" } })
  expect((screen.getByRole("button", { name: "Save translation" }) as HTMLButtonElement).disabled).toBe(false)
  expect((screen.getByRole("button", { name: /Spanish.*es/ }) as HTMLButtonElement).disabled).toBe(true)
  await act(async () => { await saveActions.stay() })
  expect(api.updateTranslation).toHaveBeenCalledWith("book", "fr", expect.objectContaining({ entries: [{ id: "pg001_text", text: "Hidden second" }, { id: "pg001_text", text: "Hidden second" }] }))
})


function renderRecovery(catalog: unknown, latest: unknown) {
  client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
  client.setQueryData(["books", "book", "text-catalog"], catalog)
  vi.mocked(api.getTextCatalog).mockResolvedValue(latest as never)
  vi.mocked(api.updateTranslation).mockRejectedValueOnce(new ApiError("Translation changed", 409)).mockImplementation(savedTranslation(3))
  return render(<QueryClientProvider client={client}><TooltipProvider><LanguageView bookLabel="book" /></TooltipProvider></QueryClientProvider>)
}

it.each(["Keep my changes", "Load latest saved values"])("resolves only an overlapping legacy group with %s and retains independent edits", async choice => {
  const stored = [{ id: "pg001_a", text: "A" }, { id: "pg001_b", text: "Visible B", source: "ai" }, { id: "pg001_c", text: "C" }, { id: "pg001_b", text: "Hidden B", source: "manual" }]
  const catalog = { version: 4, entries: ["a", "b", "c"].map(id => ({ id: `pg001_${id}`, text: id })), translations: { fr: { version: 1, sourceSignature: "source", entries: stored } } }
  const current = stored.map(entry => ({ ...entry, text: entry.id === "pg001_b" ? "External B" : entry.id === "pg001_c" ? "External C" : entry.text }))
  const latest = { ...catalog, translations: { fr: { ...catalog.translations.fr, version: 2, entries: current } } }
  renderRecovery(catalog, latest)
  const fields = await screen.findAllByPlaceholderText("Pending...")
  fireEvent.change(fields[0], { target: { value: "Local A" } })
  fireEvent.change(fields[1], { target: { value: "Local B" } })
  await act(async () => { await expect(saveActions.stay()).rejects.toThrow("Translation changed") })
  await act(async () => { await expect(saveActions.stay()).rejects.toThrow("Resolve conflicting edits") })
  expect(api.updateTranslation).toHaveBeenCalledTimes(1)
  // Edits typed after the conflict appears are retained by either choice.
  fireEvent.change(screen.getAllByPlaceholderText("Pending...")[0], { target: { value: "Newer local A" } })
  fireEvent.click(screen.getByRole("button", { name: choice }))
  await act(async () => { await saveActions.stay() })
  const sent = vi.mocked(api.updateTranslation).mock.calls.at(-1)![2]
  expect(sent).toMatchObject({ baseVersion: 2, sourceSignature: "source" })
  expect(sent.entries.map(entry => [entry.id, entry.text])).toEqual(current.map(entry => [entry.id, entry.id === "pg001_a" ? "Newer local A" : entry.id === "pg001_b" && choice === "Keep my changes" ? "Local B" : entry.text]))
})

it.each([false, true])("recovers onto a newly present canonical namespace and releases saving state (empty=%s)", async empty => {
  speechRouting.languages = ["pt-BR", "es"]
  const catalog = { version: 4, entries: [{ id: "pg001_text", text: "Source" }], translations: { pt_BR: { version: 1, sourceSignature: "legacy", entries: [{ id: "pg001_text", text: "Legacy" }] } } }
  const latest = { ...catalog, translations: { ...catalog.translations, "pt-BR": { version: 1, sourceSignature: "canonical", entries: empty ? [] : [{ id: "pg001_text", text: "Canonical" }] } } }
  renderRecovery(catalog, latest)
  fireEvent.change(await screen.findByPlaceholderText("Pending..."), { target: { value: "Local correction" } })
  await act(async () => { await expect(saveActions.stay()).rejects.toThrow("Translation changed") })
  expect(api.updateTranslation).toHaveBeenCalledWith("book", "pt_BR", expect.objectContaining({ baseVersion: 1, sourceSignature: "legacy" }))
  fireEvent.click(screen.getByRole("button", { name: "Keep my changes" }))
  expect((screen.getByRole("button", { name: "Save translation" }) as HTMLButtonElement).disabled).toBe(false)
  await act(async () => { await saveActions.stay() })
  expect(api.updateTranslation).toHaveBeenLastCalledWith("book", "pt-BR", { baseVersion: 1, sourceVersion: 4, sourceSignature: "canonical", entries: [{ id: "pg001_text", text: "Local correction" }] })
})

it.each(["catalog", "receipt", "canonical"])("retains the draft and original guards when recovery lacks a readable %s", async absent => {
  const catalog = { version: 4, entries: [{ id: "pg001_text", text: "Source" }], translations: {}, translationSourceSignatures: { fr: "original" } }
  const latest = absent === "catalog" ? null : { ...catalog, translationSourceSignatures: absent === "receipt" ? {} : { fr: "new" }, unavailableTranslations: absent === "canonical" ? ["fr"] : [] }
  renderRecovery(catalog, latest)
  fireEvent.change(await screen.findByPlaceholderText("Pending..."), { target: { value: "Retained draft" } })
  await act(async () => { await expect(saveActions.stay()).rejects.toThrow("Translation changed") })
  expect(screen.getByText("Saved content is unavailable; your draft is retained")).toBeTruthy()
  expect((screen.getByPlaceholderText("Pending...") as HTMLTextAreaElement).value).toBe("Retained draft")
  // A retry must not manufacture a new receipt or erase the original draft.
  vi.mocked(api.updateTranslation).mockRejectedValueOnce(new ApiError("Translation changed", 409))
  await act(async () => { await expect(saveActions.stay()).rejects.toThrow("Translation changed") })
  expect(api.updateTranslation).toHaveBeenLastCalledWith("book", "fr", expect.objectContaining({ sourceSignature: "original", entries: [{ id: "pg001_text", text: "Retained draft" }] }))
})

it("does not apply a late recovery receipt or draft to another book", async () => {
  const catalog = { version: 4, entries: [{ id: "pg001_text", text: "Source" }], translations: {}, translationSourceSignatures: { fr: "book-original" } }
  const view = renderRecovery(catalog, catalog)
  let finish!: (value: never) => void
  vi.mocked(api.getTextCatalog).mockImplementationOnce((_label, _language, data) => new Promise(resolve => { finish = resolve }))
  fireEvent.change(await screen.findByPlaceholderText("Pending..."), { target: { value: "Old book draft" } })
  let saving!: Promise<void>
  await act(async () => { saving = saveActions.stay(); void saving.catch(() => {}) })
  client.setQueryData(["books", "other", "text-catalog"], { ...catalog, translationSourceSignatures: { fr: "other" } })
  view.rerender(<QueryClientProvider client={client}><TooltipProvider><LanguageView bookLabel="other" /></TooltipProvider></QueryClientProvider>)
  fireEvent.change(await screen.findByPlaceholderText("Pending..."), { target: { value: "Other book draft" } })
  await act(async () => { finish({ ...catalog, version: 5, translationSourceSignatures: { fr: "late-old" } } as never); await expect(saving).rejects.toThrow("Translation changed") })
  expect((screen.getByPlaceholderText("Pending...") as HTMLTextAreaElement).value).toBe("Other book draft")
  await act(async () => { await saveActions.stay() })
  expect(api.updateTranslation).toHaveBeenLastCalledWith("other", "fr", expect.objectContaining({ sourceSignature: "other", sourceVersion: 4, entries: [{ id: "pg001_text", text: "Other book draft" }] }))
})


it.each([1, 3])("reapplies an explicitly chosen duplicate edit to the current %s copies", async count => {
  const stored = [{ id: "pg001_text", text: "Visible", source: "ai" }, { id: "pg001_text", text: "Hidden", source: "manual" }]
  const catalog = { version: 4, entries: [{ id: "pg001_text", text: "Source" }], translations: { fr: { version: 1, sourceSignature: "source", entries: stored } } }
  const current = Array.from({ length: count }, (_, index) => ({ id: "pg001_text", text: `External ${index}`, source: "manual" }))
  renderRecovery(catalog, { ...catalog, translations: { fr: { version: 2, sourceSignature: "source", entries: current } } })
  fireEvent.change(await screen.findByPlaceholderText("Pending..."), { target: { value: "Chosen local correction" } })
  await act(async () => { await expect(saveActions.stay()).rejects.toThrow("Translation changed") })
  fireEvent.click(screen.getByRole("button", { name: "Keep my changes" }))
  await act(async () => { await saveActions.stay() })
  expect(api.updateTranslation).toHaveBeenLastCalledWith("book", "fr", expect.objectContaining({ baseVersion: 2, entries: current.map(entry => ({ ...entry, text: "Chosen local correction" })) }))
})


it("binds each recovery receipt to its book when two delayed reloads finish together", async () => {
  const catalog = { version: 4, entries: [{ id: "pg001_text", text: "Source" }], translations: {}, translationSourceSignatures: { fr: "old-original" } }
  const view = renderRecovery(catalog, catalog)
  let finishOld!: (value: never) => void
  let finishNew!: (value: never) => void
  vi.mocked(api.getTextCatalog)
    .mockImplementationOnce((_label, _language, data) => new Promise(resolve => { finishOld = resolve }))
    .mockImplementationOnce((_label, _language, data) => new Promise(resolve => { finishNew = resolve }))
  vi.mocked(api.updateTranslation).mockRejectedValueOnce(new ApiError("Other source changed", 409))
  fireEvent.change(await screen.findByPlaceholderText("Pending..."), { target: { value: "Old draft" } })
  let oldSave!: Promise<void>, newSave!: Promise<void>
  await act(async () => { oldSave = saveActions.stay(); void oldSave.catch(() => {}) })
  client.setQueryData(["books", "other", "text-catalog"], { ...catalog, translationSourceSignatures: { fr: "new-original" } })
  view.rerender(<QueryClientProvider client={client}><TooltipProvider><LanguageView bookLabel="other" /></TooltipProvider></QueryClientProvider>)
  fireEvent.change(await screen.findByPlaceholderText("Pending..."), { target: { value: "New book draft" } })
  await act(async () => { newSave = saveActions.stay(); void newSave.catch(() => {}) })
  await act(async () => {
    finishNew({ ...catalog, version: 6, translationSourceSignatures: { fr: "new-recovered" } } as never)
    finishOld({ ...catalog, version: 5, translationSourceSignatures: { fr: "old-recovered" } } as never)
    await Promise.allSettled([oldSave, newSave])
  })
  await act(async () => { await saveActions.stay() })
  expect(api.updateTranslation).toHaveBeenLastCalledWith("other", "fr", expect.objectContaining({ sourceVersion: 6, sourceSignature: "new-recovered", entries: [{ id: "pg001_text", text: "New book draft" }] }))
})


it("does not treat a reverted visible duplicate edit as consent to change its current hidden copies", async () => {
  const stored = [{ id: "pg001_a", text: "A" }, { id: "pg001_b", text: "Visible", source: "ai" }, { id: "pg001_b", text: "Hidden", source: "manual" }]
  const catalog = { version: 4, entries: ["a", "b"].map(id => ({ id: `pg001_${id}`, text: id })), translations: { fr: { version: 1, sourceSignature: "source", entries: stored } } }
  const current = [stored[0], { id: "pg001_b", text: "External B", source: "manual" }]
  renderRecovery(catalog, { ...catalog, translations: { fr: { version: 2, sourceSignature: "source", entries: current } } })
  const fields = await screen.findAllByPlaceholderText("Pending...")
  fireEvent.change(fields[1], { target: { value: "Temporary" } })
  fireEvent.change(fields[1], { target: { value: "Visible" } })
  fireEvent.change(fields[0], { target: { value: "Local A" } })
  await act(async () => { await expect(saveActions.stay()).rejects.toThrow("Translation changed") })
  expect(screen.queryByText("Conflicting changes detected")).toBeNull()
  await act(async () => { await saveActions.stay() })
  expect(api.updateTranslation).toHaveBeenLastCalledWith("book", "fr", expect.objectContaining({ entries: [{ ...current[0], text: "Local A" }, current[1]] }))
})

it.each(["same", "unrelated"].flatMap(target => ["before", "after"].flatMap(timing => [false, true].map(navigation => ({ target, timing, navigation })))))
("keeps a normalized successor savable: $target edit $timing acknowledgement, navigation=$navigation", async ({ target, timing, navigation }) => {
  const original = [{ id: "pg001_a", text: "A" }, { id: "pg001_b", text: "Visible B" }, { id: "retired", text: "Retired first" }, { id: "pg001_b", text: "Hidden B" }, { id: "retired", text: "Retired second" }]
  const savedEntries = [original[0], { ...original[1], text: "Submitted B", source: "manual" }, original[2], original[4]]
  const catalog = { version: 4, entries: [original[0], original[1]], translations: { fr: { version: 1, sourceSignature: "source", entries: original } } }
  client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
  client.setQueryData(["books", "book", "text-catalog"], catalog)
  vi.mocked(api.getTextCatalog).mockResolvedValue({ ...catalog, translations: { fr: { ...catalog.translations.fr, version: 2, entries: savedEntries } } } as never)
  let acknowledge!: () => void
  vi.mocked(api.updateTranslation).mockImplementationOnce(() => new Promise(resolve => { acknowledge = () => resolve({ version: 2, entries: savedEntries } as never) }))
    .mockImplementation(async (_label, _language, data) => ({ version: 3, entries: (data as { entries: unknown[] }).entries }) as never)
  let releaseRefresh!: () => void
  vi.spyOn(client, "invalidateQueries").mockImplementationOnce(() => new Promise(resolve => { releaseRefresh = resolve }))
  render(<QueryClientProvider client={client}><TooltipProvider><LanguageView bookLabel="book" /></TooltipProvider></QueryClientProvider>)
  fireEvent.change((await screen.findAllByPlaceholderText("Pending..."))[1], { target: { value: "Submitted B" } })
  let first!: Promise<void>
  if (navigation) await act(async () => { first = saveActions.stay(); void first.catch(() => {}) })
  else fireEvent.click(screen.getByRole("button", { name: "Save translation" }))
  const typeSuccessor = () => fireEvent.change(screen.getAllByPlaceholderText("Pending...")[target === "same" ? 1 : 0], { target: { value: "Successor" } })
  if (timing === "before") typeSuccessor()
  await act(async () => { acknowledge() })
  if (timing === "after") typeSuccessor()
  await act(async () => { releaseRefresh(); if (navigation) await expect(first).rejects.toThrow("Newer edits are still unsaved"); else await new Promise(resolve => setTimeout(resolve, 450)) })
  await act(async () => { await saveActions.stay() })
  expect(api.updateTranslation).toHaveBeenLastCalledWith("book", "fr", { baseVersion: 2, sourceVersion: 4, sourceSignature: "source", entries: savedEntries.map(entry => entry.id === (target === "same" ? "pg001_b" : "pg001_a") ? { ...entry, text: "Successor" } : entry) })
  expect((screen.getByRole("button", { name: "Save translation" }) as HTMLButtonElement).disabled).toBe(true)
})

it.each(["fr", "pt_BR"].flatMap(namespace => ["same", "unrelated"].map(target => ({ namespace, target }))))
("uses its own saved snapshot before a third writer: $namespace/$target", async ({ namespace, target }) => {
  const canonical = namespace.replace("_", "-")
  speechRouting.languages = [canonical]
  const original = [{ id: "pg001_a", text: "A" }, { id: "pg001_b", text: "Visible B" }, { id: "pg001_c", text: "C" }, { id: "pg001_b", text: "Hidden B" }]
  const savedEntries = [original[0], { ...original[1], text: "Submitted B", source: "manual" }, original[2]]
  const external = savedEntries.map(entry => entry.id === "pg001_c" ? { ...entry, text: "External C", source: "manual" } : entry)
  const catalog = { version: 4, entries: original.slice(0, 3), translations: { [namespace]: { version: 1, sourceSignature: "original-receipt", entries: original } } }
  const latest = { ...catalog, translations: { [canonical]: { version: namespace === canonical ? 3 : 2, sourceSignature: "latest-receipt", entries: external } } }
  client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
  client.setQueryData(["books", "book", "text-catalog"], catalog)
  vi.mocked(api.getTextCatalog).mockResolvedValue(latest as never)
  let acknowledge!: () => void
  vi.mocked(api.updateTranslation).mockImplementationOnce(() => new Promise(resolve => { acknowledge = () => resolve({ version: 2, entries: savedEntries } as never) }))
    .mockRejectedValueOnce(new ApiError("Another writer changed the translation", 409))
    .mockImplementation(savedTranslation(4))
  render(<QueryClientProvider client={client}><TooltipProvider><LanguageView bookLabel="book" /></TooltipProvider></QueryClientProvider>)
  fireEvent.change((await screen.findAllByPlaceholderText("Pending..."))[1], { target: { value: "Submitted B" } })
  let first!: Promise<void>
  await act(async () => { first = saveActions.stay(); void first.catch(() => {}) })
  fireEvent.change(screen.getAllByPlaceholderText("Pending...")[target === "same" ? 1 : 0], { target: { value: "Successor" } })
  // Writer3 is visible in the cache before our response. It is not our receipt.
  await act(async () => { client.setQueryData(["books", "book", "text-catalog"], latest); acknowledge(); await expect(first).rejects.toThrow("Newer edits") })
  await act(async () => { await expect(saveActions.stay()).rejects.toThrow("Another writer") })
  expect(api.updateTranslation).toHaveBeenLastCalledWith("book", namespace, expect.objectContaining({ baseVersion: 2, sourceSignature: "original-receipt", entries: savedEntries.map(entry => entry.id === (target === "same" ? "pg001_b" : "pg001_a") ? { ...entry, text: "Successor" } : entry) }))
  expect(screen.queryByText("Conflicting changes detected")).toBeNull()
  await act(async () => { await saveActions.stay() })
  expect(api.updateTranslation).toHaveBeenLastCalledWith("book", canonical, expect.objectContaining({ baseVersion: latest.translations[canonical].version, sourceSignature: "latest-receipt", entries: external.map(entry => entry.id === (target === "same" ? "pg001_b" : "pg001_a") ? { ...entry, text: "Successor" } : entry) }))
})

it("clears a normalized acknowledged draft with no successor and starts the next edit from saved entries", async () => {
  const original = [{ id: "pg001_text", text: "Visible" }, { id: "pg001_text", text: "Hidden" }]
  const savedEntries = [{ id: "pg001_text", text: "Submitted", source: "manual" }]
  const catalog = { version: 4, entries: [original[0]], translations: { fr: { version: 1, sourceSignature: "source", entries: original } } }
  client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
  client.setQueryData(["books", "book", "text-catalog"], catalog)
  vi.mocked(api.getTextCatalog).mockResolvedValue({ ...catalog, translations: { fr: { ...catalog.translations.fr, version: 2, entries: savedEntries } } } as never)
  vi.mocked(api.updateTranslation).mockResolvedValueOnce({ version: 2, entries: savedEntries } as never).mockImplementation(savedTranslation(3))
  render(<QueryClientProvider client={client}><TooltipProvider><LanguageView bookLabel="book" /></TooltipProvider></QueryClientProvider>)
  fireEvent.change(await screen.findByPlaceholderText("Pending..."), { target: { value: "Submitted" } })
  await act(async () => { await saveActions.stay() })
  expect((screen.getByRole("button", { name: "Save translation" }) as HTMLButtonElement).disabled).toBe(true)
  fireEvent.change(screen.getByPlaceholderText("Pending..."), { target: { value: "Next" } })
  await act(async () => { await saveActions.stay() })
  expect(api.updateTranslation).toHaveBeenLastCalledWith("book", "fr", expect.objectContaining({ baseVersion: 2, entries: [{ ...savedEntries[0], text: "Next" }] }))
})

it.each(["before", "after"].flatMap(timing => ["same", "unrelated"].map(target => ({ timing, target }))))
("clears a net-clean successor $timing acknowledgement ($target)", async ({ timing, target }) => {
  const original = [{ id: "pg001_a", text: "A" }, { id: "pg001_b", text: "Visible B" }, { id: "pg001_b", text: "Hidden B" }]
  const savedEntries = [original[0], { ...original[1], text: "Submitted B", source: "manual" }]
  const catalog = { version: 4, entries: original.slice(0, 2), translations: { fr: { version: 1, sourceSignature: "source", entries: original } } }
  client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
  client.setQueryData(["books", "book", "text-catalog"], catalog)
  vi.mocked(api.getTextCatalog).mockResolvedValue({ ...catalog, translations: { fr: { ...catalog.translations.fr, version: 2, entries: savedEntries } } } as never)
  let acknowledge!: () => void, releaseRefresh!: () => void
  vi.mocked(api.updateTranslation).mockImplementationOnce(() => new Promise(resolve => { acknowledge = () => resolve({ version: 2, entries: savedEntries } as never) }))
  vi.spyOn(client, "invalidateQueries").mockImplementationOnce(() => new Promise(resolve => { releaseRefresh = resolve }))
  render(<QueryClientProvider client={client}><TooltipProvider><LanguageView bookLabel="book" /></TooltipProvider></QueryClientProvider>)
  fireEvent.change((await screen.findAllByPlaceholderText("Pending..."))[1], { target: { value: "Submitted B" } })
  let first!: Promise<void>
  await act(async () => { first = saveActions.stay(); void first.catch(() => {}) })
  const revert = () => {
    const input = screen.getAllByPlaceholderText("Pending...")[target === "same" ? 1 : 0]
    fireEvent.change(input, { target: { value: "Temporary successor" } })
    fireEvent.change(input, { target: { value: target === "same" ? "Submitted B" : "A" } })
  }
  if (timing === "before") revert()
  await act(async () => { acknowledge() })
  if (timing === "after") revert()
  await act(async () => { releaseRefresh(); await first })
  expect(api.updateTranslation).toHaveBeenCalledTimes(1)
  expect(screen.queryByText(/Newer edits are still unsaved/)).toBeNull()
  expect((screen.getByRole("button", { name: "Save translation" }) as HTMLButtonElement).disabled).toBe(true)
  const spanish = screen.getByRole("button", { name: /Spanish.*es/ }) as HTMLButtonElement
  expect(spanish.disabled).toBe(false)
})
