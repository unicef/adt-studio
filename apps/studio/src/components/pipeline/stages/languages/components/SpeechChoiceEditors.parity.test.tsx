// @vitest-environment node
/**
 * SPEC-0011 S G3 (#1367): the book-stage editors of the three global Speech
 * maps save per-entry choices that the runtime loaders resolve, keep drafts on
 * failure with a visible error, and Reset or restore single entries.
 *
 * Test-only cross-tier bridge: the real editors, Studio API client and query
 * hooks send through `fetch` to the real Hono speech routes over a temporary
 * books directory. Only the router, the floating save bar's UI (its registered
 * `onSave` is the editor's own Save), the run/key hooks, the provider voice
 * picker widget and the prompt viewer are replaced.
 */
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import type { ReactNode } from "react"
import { createRequire } from "node:module"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

interface JsdomModule {
  JSDOM: new (html: string, options: { url: string; pretendToBeVisual: boolean }) => { window: Window & typeof globalThis }
}
const { JSDOM } = createRequire(import.meta.url)("jsdom") as JsdomModule
const dom = new JSDOM("<!doctype html><html><body></body></html>", { url: "http://localhost/", pretendToBeVisual: true })
const install = (key: string, value: unknown) => Object.defineProperty(globalThis, key, { value, configurable: true, writable: true })
for (const key of Object.getOwnPropertyNames(dom.window)) {
  if (!(key in globalThis)) install(key, Reflect.get(dom.window, key))
}
for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document, navigator: dom.window.navigator, IS_REACT_ACT_ENVIRONMENT: true })) install(key, value)

const bar = vi.hoisted(() => ({ saves: new Map<string, () => Promise<void>>(), dirty: new Map<string, boolean>() }))
const interpolate = (strings: TemplateStringsArray, ...values: unknown[]) => strings.reduce((text, part, index) => text + part + (values[index] ?? ""), "")
vi.mock("@lingui/react/macro", () => ({ Trans: ({ children }: { children: ReactNode }) => <>{children}</>, useLingui: () => ({ t: interpolate, i18n: { _: (d: { id?: string }) => d.id ?? "" } }) }))
vi.mock("@lingui/core/macro", () => ({ msg: (strings: TemplateStringsArray, ...values: unknown[]) => ({ id: interpolate(strings, ...values) }) }))
vi.mock("@tanstack/react-router", () => ({ useNavigate: () => () => {} }))
vi.mock("@/components/pipeline/components/floating-save", () => ({
  useFloatingSave: (options: { id: string; onSave?: () => Promise<void>; onSaveStay: () => Promise<void>; dirty: boolean }) => {
    bar.saves.set(options.id, options.onSave ?? options.onSaveStay)
    bar.dirty.set(options.id, options.dirty)
  },
}))
vi.mock("@/hooks/use-settings-dirty-tabs", () => ({ useRegisterDirtyTabs: () => {} }))
vi.mock("@/hooks/use-settings-remount", () => ({ useSettingsRemount: () => () => {} }))
vi.mock("@/hooks/use-book-run", () => ({ useBookRun: () => ({ queueRun: () => {} }) }))
vi.mock("@/hooks/use-api-key", () => ({ useApiKey: () => ({ apiKey: "" }), useBookSpeechAvailability: () => false, useBookStructuredTextAvailability: () => false }))
vi.mock("@/hooks/use-debug", () => ({ useActiveConfig: () => ({ data: undefined }) }))
vi.mock("@/hooks/use-book-config", () => ({ useBookConfig: () => ({ data: undefined, isLoading: false }), useUpdateBookConfig: () => ({ mutateAsync: async () => {}, isPending: false }) }))
vi.mock("@/components/pipeline/components/PromptViewer", () => ({ PromptViewer: () => null, savePromptDraft: async () => {}, toPromptDraft: (content: string) => ({ content }) }))
vi.mock("./ProviderVoicePicker", () => ({
  ProviderVoicePicker: ({ provider, language, value, onChange }: { provider: string; language?: string; value: string; onChange: (voice: string) => void }) =>
    <input aria-label={`${provider} ${language ?? "default"}`} value={value} onChange={(event) => onChange(event.target.value)} />,
}))

const { createSpeechConfigRoutes } = await import("../../../../../../../api/src/routes/speech-config")
const { errorHandler } = await import("../../../../../../../api/src/middleware/error-handler")
const { loadCoreTtsProfiles, loadSpeechInstructions, loadVoicesConfig } = await import("../../../../../../../api/node_modules/@adt/pipeline/dist/index.js")
const { commitModelChoices, readModelChoices } = await import("../../../../../../../api/node_modules/@adt/storage/dist/index.js")
const { act, cleanup, fireEvent, render, screen, waitFor } = await import("@testing-library/react")
const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query")
const { SpeechPromptsEditor } = await import("./SpeechPromptsEditor")
const { CoreTtsProfilesEditor } = await import("./CoreTtsProfilesEditor")
const { VoiceMappingsEditor } = await import("./VoiceMappingsEditor")

let root: string, booksDir: string, configDir: string, configPath: string
let client: InstanceType<typeof QueryClient>
let fail: ((method: string, pathname: string) => boolean) | null
const shipped = (name: string) => fs.readFileSync(path.join(configDir, name), "utf8")

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "adt-speech-editors-"))
  booksDir = path.join(root, "books")
  configDir = path.join(root, "config")
  configPath = path.join(root, "config.yaml")
  fs.mkdirSync(booksDir)
  fs.mkdirSync(configDir)
  fs.writeFileSync(configPath, "role_types: {}\n")
  fs.writeFileSync(path.join(configDir, "speech_instructions.yaml"), "default: speak clearly\nes: spanish rules\n")
  fs.writeFileSync(path.join(configDir, "core_tts_profiles.yaml"), "default: general\nsw-tz: kiswahili\n")
  fs.writeFileSync(path.join(configDir, "voices.yaml"), "openai:\n  default: alloy\n  fr: onyx\n")
  const app = createSpeechConfigRoutes(configPath, booksDir)
  app.onError(errorHandler)
  fail = null
  bar.saves.clear()
  bar.dirty.clear()
  client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
  vi.stubGlobal("fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, "http://localhost")
    if (fail?.(init?.method ?? "GET", url.pathname)) return Response.json({ error: "Injected failure", code: "SETTINGS_NOT_SAVED" }, { status: 500 })
    return app.request(url.pathname.replace(/^\/api/, "") + url.search, init)
  })
})
afterEach(() => { cleanup(); client.clear(); vi.unstubAllGlobals(); fs.rmSync(root, { recursive: true, force: true }) })

const mount = (node: ReactNode) => render(<QueryClientProvider client={client}>{node}</QueryClientProvider>)
const save = (id: string) => act(() => bar.saves.get(id)!())
/** A failing Save rejects (so a Save & re-run stops); act must still flush the error state. */
async function saveRejected(id: string): Promise<unknown> {
  let rejected: unknown = null
  await act(async () => { await bar.saves.get(id)!().catch((error: unknown) => { rejected = error }) })
  return rejected
}
const field = (name: string) => screen.getByText(name).closest("div.space-y-1, div.space-y-2")!.querySelector("textarea")!

describe("speech instructions editor", () => {
  it("saves an explicit empty prompt as the user's choice, keeps the shipped file, and Reset restores the shipped prompt", async () => {
    const before = shipped("speech_instructions.yaml")
    mount(<SpeechPromptsEditor bookLabel="b" />)
    await screen.findByText("ES")
    fireEvent.change(field("ES"), { target: { value: "" } })
    await save("settings:speech-prompts")
    expect(shipped("speech_instructions.yaml")).toBe(before)
    expect(readModelChoices(booksDir).speech?.instructions.es).toMatchObject({ state: "user", value: "" })
    expect(loadSpeechInstructions(configDir, booksDir).es).toBe("")

    fireEvent.click(await screen.findByRole("button", { name: "Use the shipped prompt for es" }))
    await waitFor(() => expect(readModelChoices(booksDir).speech?.instructions.es?.state).toBe("absent"))
    await waitFor(() => expect(field("ES").value).toBe("spanish rules"))
  })

  it("removes a shipped prompt, lists it, and restores it", async () => {
    mount(<SpeechPromptsEditor bookLabel="b" />)
    await screen.findByText("ES")
    fireEvent.click(screen.getByRole("button", { name: "Remove es" }))
    await save("settings:speech-prompts")
    expect(readModelChoices(booksDir).speech?.instructions.es).toMatchObject({ state: "user", value: null })
    expect(loadSpeechInstructions(configDir, booksDir)).toEqual({ default: "speak clearly" })

    fireEvent.click(await screen.findByRole("button", { name: "Restore es" }))
    await screen.findByText("ES")
    expect(loadSpeechInstructions(configDir, booksDir).es).toBe("spanish rules")
  })

  it("keeps the draft and shows the error when a save fails or conflicts, then saves on retry", async () => {
    mount(<SpeechPromptsEditor bookLabel="b" />)
    await screen.findByText("ES")
    fireEvent.change(field("ES"), { target: { value: "mine" } })

    fail = (method, pathname) => method === "PUT" && pathname.endsWith("/speech-config/instructions")
    expect(await saveRejected("settings:speech-prompts")).toMatchObject({ code: "SETTINGS_NOT_SAVED" })
    expect((await screen.findByRole("alert")).textContent).toContain("couldn't be saved")
    expect(field("ES").value).toBe("mine")
    fail = null

    // Another window saves the same entry after this editor loaded.
    commitModelChoices(booksDir, 0, [{ speech: { map: "instructions", language: "es" }, action: "set", value: "theirs" }])
    commitModelChoices(booksDir, 1, [{ speech: { map: "instructions", language: "sq" }, action: "set", value: "albanian" }])
    expect(await saveRejected("settings:speech-prompts")).toMatchObject({ code: "SETTINGS_CONFLICT" })
    expect((await screen.findByRole("alert")).textContent).toContain("changed in another window")
    expect(field("ES").value).toBe("mine")
    expect(loadSpeechInstructions(configDir, booksDir).es).toBe("theirs")
    await screen.findByText("SQ")

    await save("settings:speech-prompts")
    expect(loadSpeechInstructions(configDir, booksDir).es).toBe("mine")
  })
})

describe("Core TTS profiles editor", () => {
  it("saves one edited profile only and offers Reset for it", async () => {
    mount(<CoreTtsProfilesEditor bookLabel="b" />)
    await screen.findByText("sw-tz")
    fireEvent.change(field("sw-tz"), { target: { value: "" } })
    await save("settings:core-tts-profiles")
    const speech = readModelChoices(booksDir).speech!
    expect(Object.keys(speech.core_tts_profiles)).toEqual(["sw-tz"])
    expect(loadCoreTtsProfiles(configDir, booksDir)).toEqual({ default: "general", "sw-tz": "" })
    fireEvent.click(await screen.findByRole("button", { name: "Use the shipped guidance for sw-tz" }))
    await waitFor(() => expect(loadCoreTtsProfiles(configDir, booksDir)["sw-tz"]).toBe("kiswahili"))
  })
})

describe("voice mappings editor", () => {
  it("saves one edited cell as a primary mapping, removes a shipped row and restores it", async () => {
    mount(<VoiceMappingsEditor bookLabel="b" />)
    fireEvent.change(await screen.findByLabelText("gemini fr"), { target: { value: "Kore" } })
    await save("settings:voice-mappings")
    expect(loadVoicesConfig(configDir, booksDir)).toEqual({ openai: { default: "alloy", fr: "onyx" }, gemini: { fr: "Kore" } })
    expect(Object.keys(readModelChoices(booksDir).speech!.voices)).toEqual(["gemini"])

    fireEvent.click(screen.getByRole("button", { name: "Remove fr" }))
    await waitFor(() => expect(screen.queryByLabelText("openai fr")).toBeNull())
    await save("settings:voice-mappings")
    expect(loadVoicesConfig(configDir, booksDir)).toEqual({ openai: { default: "alloy" } })

    fireEvent.click(await screen.findByRole("button", { name: "Restore fr (OpenAI)" }))
    await waitFor(() => expect(loadVoicesConfig(configDir, booksDir).openai).toEqual({ default: "alloy", fr: "onyx" }))
    expect(((await screen.findByLabelText("openai fr")) as HTMLInputElement).value).toBe("onyx")
  })
})
