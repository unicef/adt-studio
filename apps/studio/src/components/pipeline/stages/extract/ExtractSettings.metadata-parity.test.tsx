// @vitest-environment node
/**
 * SPEC-0011 C row 3 (AC-4, M03): the Extract Metadata prompt editor shows, saves
 * and resets the prompt the metadata step sends. Mounted end to end: the real
 * ExtractSettings metadata-prompt tab, PromptViewer, Studio client and API
 * routes over a temporary book. "Executed" is what the Extract stage sends:
 * buildMetadataConfig's model through the stage's live prompt engine over the
 * book and prompts roots (stage-runner.ts runExtractStep).
 */
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import type { ReactNode } from "react"
import { createRequire } from "node:module"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

/** The part of jsdom this test uses (jsdom ships no declarations). */
interface JsdomModule {
  JSDOM: new (html: string, options: { url: string; pretendToBeVisual: boolean }) => {
    window: Window & typeof globalThis
  }
}

const { JSDOM } = createRequire(import.meta.url)("jsdom") as JsdomModule
const dom = new JSDOM("<!doctype html><html><body></body></html>", { url: "http://localhost/", pretendToBeVisual: true })
const install = (key: string, value: unknown) => Object.defineProperty(globalThis, key, { value, configurable: true, writable: true })
for (const key of Object.getOwnPropertyNames(dom.window)) {
  if (!(key in globalThis)) install(key, Reflect.get(dom.window, key))
}
for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document, navigator: dom.window.navigator, IS_REACT_ACT_ENVIRONMENT: true })) install(key, value)

const bar = vi.hoisted(() => ({ save: null as null | (() => Promise<void>), dirty: false }))
const interpolate = (strings: TemplateStringsArray, ...values: unknown[]) => strings.reduce((text, part, index) => text + part + (values[index] ?? ""), "")
vi.mock("@lingui/react/macro", () => ({ Trans: ({ children }: { children: ReactNode }) => <>{children}</>, useLingui: () => ({ t: interpolate, i18n: { _: (d: { id?: string }) => d.id ?? "" } }) }))
vi.mock("@lingui/core/macro", () => ({ msg: (strings: TemplateStringsArray, ...values: unknown[]) => ({ id: interpolate(strings, ...values) }) }))
vi.mock("@monaco-editor/react", () => ({
  default: ({ value, onChange }: { value: string; onChange: (value: string | undefined) => void }) =>
    <textarea aria-label="prompt editor" value={value} onChange={(event) => onChange(event.target.value)} />,
}))
vi.mock("@/components/ui/resizable", () => ({
  ResizablePanelGroup: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  ResizablePanel: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  ResizableHandle: () => null,
}))
vi.mock("@/hooks/use-stage-settings-bar", () => ({
  useStageSettingsBar: (options: { save: () => Promise<void>; dirty: boolean }) => {
    bar.save = options.save
    bar.dirty = options.dirty
    return { content: null, busy: false }
  },
}))
// Unrelated Storyboard Settings surfaces, as in the prospective test.
vi.mock("@/hooks/use-api-key", () => ({ useApiKey: () => ({ apiKey: "" }), useBookStructuredTextAvailability: () => true }))
// Re-run offers are covered by ExtractSettings.rerun.test.tsx; inert here.
vi.mock("./use-extract-rerun", () => ({ useExtractRerun: () => ({ dialog: null, action: null, blocked: false }) }))

const { createPromptRoutes } = await import("../../../../../../api/src/routes/prompts")
const { createBookRoutes } = await import("../../../../../../api/src/routes/books")
const { createDebugRoutes } = await import("../../../../../../api/src/routes/debug")
const { createPresetRoutes } = await import("../../../../../../api/src/routes/presets")
const { createProviderRoutes } = await import("../../../../../../api/src/routes/providers")
const { errorHandler } = await import("../../../../../../api/src/middleware/error-handler")
const { createBookStorage } = await import("../../../../../../api/node_modules/@adt/storage/dist/index.js")
const { loadBookConfig, buildMetadataConfig } = await import("../../../../../../api/node_modules/@adt/pipeline/dist/index.js")
const { createPromptEngine } = await import("../../../../../../api/node_modules/@adt/llm/dist/index.js")
const { act, cleanup, fireEvent, render, screen, waitFor } = await import("@testing-library/react")
const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query")
const { i18n } = await import("@lingui/core")
i18n.load("en", {})
i18n.activate("en")
const { ExtractSettings } = await import("./ExtractSettings")
const { TooltipProvider } = await import("@/components/ui/tooltip")

const label = "metadata-parity"
const SOL = "openai:gpt-6.1-sol"
const LUNA = "openai:gpt-6-luna"
const OTHER = "openai:gpt-6-other"
const PROMPT = "metadata_extraction"
const TEMPLATE = (marker: string) => `{% chat role: "user" %}${marker}{% endchat %}`
let root: string, booksDir: string, promptsDir: string, configPath: string
let app: ReturnType<typeof createPromptRoutes>
let client: InstanceType<typeof QueryClient>
let sent: Array<{ method: string; path: string; search: URLSearchParams; body?: unknown }>

function writePrompt(relative: string, marker: string) {
  const file = path.join(promptsDir, relative)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, TEMPLATE(marker))
}
function seedBook(bookConfig = "") {
  const db = createBookStorage(label, booksDir)
  db.putNodeData("metadata", "book", { language_code: "en" })
  fs.writeFileSync(path.join(db.bookDir!, "config.yaml"), `editing_language: en\noutput_languages: [en]\n${bookConfig}`)
  db.close()
}
/** `defaultModel` null: no `default_model` (the built-in default applies). */
function writeGlobalConfig(defaultModel: string | null) {
  fs.writeFileSync(configPath, [
    "role_types:\n  section_text: Main body text\nstructure_types:\n  paragraph: Paragraph\nsection_types:\n  content: Content",
    ...(defaultModel === null ? [] : [`default_model: ${defaultModel}`]),
    "metadata:\n  prompt: metadata_extraction",
    "",
  ].join("\n"))
}
/** What the Extract stage sends for the metadata prompt (stage-runner.ts runExtractStep). */
async function executed() {
  const config = loadBookConfig(label, booksDir, configPath)
  const metadata = buildMetadataConfig(config)
  const engine = createPromptEngine([path.join(booksDir, label, "prompts"), promptsDir], { basePromptModelId: config.base_prompt_model })
  const messages = await engine.renderPrompt(metadata.promptName, {}, { modelId: metadata.modelId })
  const text = (content: unknown): string => typeof content === "string" ? content
    : Array.isArray(content) ? content.map((part: { text?: string }) => part.text ?? "").join("") : ""
  return { model: metadata.modelId, sent: messages.map((message: { content: unknown }) => text(message.content)).join("") }
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "adt-metadata-parity-"))
  booksDir = path.join(root, "books"); promptsDir = path.join(root, "prompts"); configPath = path.join(root, "config.yaml")
  fs.mkdirSync(booksDir); fs.mkdirSync(promptsDir)
  writePrompt(`${PROMPT}.liquid`, "BASE")
  writePrompt(`openai_gpt_6_other/${PROMPT}.liquid`, "OTHER")
  for (const name of ["image_meaningfulness", "image_cropping", "image_segmentation"]) writePrompt(`${name}.liquid`, name)
  app = createPromptRoutes(promptsDir, booksDir, configPath)
    .route("/", createBookRoutes(booksDir, undefined, configPath, undefined, undefined, promptsDir))
    .route("/", createDebugRoutes(booksDir, promptsDir, configPath))
    .route("/", createPresetRoutes(configPath, booksDir))
    .route("/", createProviderRoutes(configPath))
  app.onError(errorHandler)
  sent = []
  bar.save = null
  bar.dirty = false
  client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} })
  vi.stubGlobal("fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, "http://localhost")
    sent.push({ method: init?.method ?? "GET", path: url.pathname, search: url.searchParams, body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined })
    return app.request(url.pathname.replace(/^\/api/, "") + url.search, init)
  })
})
afterEach(() => { cleanup(); client.clear(); vi.unstubAllGlobals(); fs.rmSync(root, { recursive: true, force: true }) })

const tree = () => <QueryClientProvider client={client}><TooltipProvider><ExtractSettings bookLabel={label} tab="metadata-prompt" /></TooltipProvider></QueryClientProvider>
const editor = () => screen.findByLabelText("prompt editor") as Promise<HTMLTextAreaElement>
async function editorShows(content: string) {
  await waitFor(async () => expect((await editor()).value).toBe(content))
}
const modelInput = () => screen.getAllByRole("textbox").find((input) => input.tagName === "INPUT") as HTMLInputElement
/** The metadata prompt writes a Save sent, by their `model` target (null: the base prompt). */
const promptWrites = () => sent.filter((call) => call.method === "PUT" && call.path === `/api/books/${label}/prompts/${PROMPT}`).map((call) => call.search.get("model"))
const promptReads = () => sent.filter((call) => call.method === "GET" && call.path === `/api/books/${label}/prompts/${PROMPT}`)
async function type(content: string) { fireEvent.change(await editor(), { target: { value: content } }) }
async function save() {
  await waitFor(() => expect(bar.dirty).toBe(true))
  await act(async () => { await bar.save!() })
}
async function chooseModel(model: string) {
  fireEvent.change(modelInput(), { target: { value: model } })
  fireEvent.keyDown(modelInput(), { key: "Enter" })
}
/** A task read sent before the book's config loaded carries the not-yet-loaded empty model field. */
const loadingTaskReads = () => promptReads().filter((call) => call.search.get("task") === "metadata" && call.search.get("draftModel") === "")
async function taskRead(query = "") {
  const response = await app.request(`/books/${label}/prompts/${PROMPT}?task=metadata&draftPrompt=${PROMPT}${query}`)
  return { status: response.status, body: await response.json() as { content?: string; input?: { model: { effective: string; source: unknown } } } }
}

describe("C row 3 Extract Metadata editor ↔ metadata execution parity (mounted, real API)", () => {
  it("A: with an empty model field a prompts-dir variant of the default model is shown, saved, versioned and reset", async () => {
    writePrompt(`openai_gpt_6_luna/${PROMPT}.liquid`, "LUNA")
    writeGlobalConfig(LUNA); seedBook()
    expect(await executed()).toEqual({ model: LUNA, sent: "LUNA" })
    expect((await taskRead()).body.input?.model).toMatchObject({ effective: LUNA, source: { kind: "default" } })

    render(tree())
    await editorShows(TEMPLATE("LUNA"))
    expect(modelInput().value).toBe("")
    await waitFor(() => expect(modelInput().placeholder).toBe(LUNA))

    await type(TEMPLATE("EDITED"))
    await save()
    expect(promptWrites()).toEqual([LUNA])
    expect(await executed()).toEqual({ model: LUNA, sent: "EDITED" })
    await editorShows(TEMPLATE("EDITED"))

    fireEvent.click(screen.getByRole("button", { name: /Versions/ }))
    await waitFor(() => expect(sent.filter((call) => call.method === "GET" && call.path.endsWith(`/prompts/${PROMPT}/versions`))
      .map((call) => call.search.get("model"))).toContain(LUNA))

    fireEvent.click(screen.getByRole("button", { name: /Reset/ }))
    await waitFor(() => expect(sent.filter((call) => call.method === "DELETE").map((call) => call.search.get("model"))).toEqual([LUNA]))
    await editorShows(TEMPLATE("LUNA"))
    expect(await executed()).toEqual({ model: LUNA, sent: "LUNA" })
  })

  it("B: bundled base only; a Luna edit saved in this editor keeps being shown and saved after the model is cleared", async () => {
    writeGlobalConfig(LUNA); seedBook()
    expect(await executed()).toEqual({ model: LUNA, sent: "BASE" })
    render(tree())
    await editorShows(TEMPLATE("BASE"))

    // Choose Luna, edit and Save: the book's Luna variant is written and the model pinned.
    await chooseModel(LUNA)
    await type(TEMPLATE("LUNA-BOOK"))
    await save()
    expect(promptWrites()).toEqual([LUNA])
    expect(await executed()).toEqual({ model: LUNA, sent: "LUNA-BOOK" })

    // Clear the model and Save: the default (Luna) runs, with the book's Luna edit.
    fireEvent.click(screen.getByRole("button", { name: "Clear model" }))
    await save()
    expect(await executed()).toEqual({ model: LUNA, sent: "LUNA-BOOK" })
    await waitFor(() => expect(modelInput().value).toBe(""))
    await editorShows(TEMPLATE("LUNA-BOOK"))

    await type(TEMPLATE("EDITED"))
    await save()
    expect(promptWrites()).toEqual([LUNA, LUNA])
    expect(await executed()).toEqual({ model: LUNA, sent: "EDITED" })
  })

  it("control: a saved explicit model previews, saves and runs its own variant, with no task read before the config loads", async () => {
    writeGlobalConfig(LUNA); seedBook(`metadata:\n  model: ${OTHER}\n`)
    expect(await executed()).toEqual({ model: OTHER, sent: "OTHER" })
    expect((await taskRead()).body.input?.model).toMatchObject({ effective: OTHER, source: { kind: "own" } })
    render(tree())
    await waitFor(() => expect(modelInput().value).toBe(OTHER))
    await editorShows(TEMPLATE("OTHER"))
    await type(TEMPLATE("OTHER-EDITED"))
    await save()
    expect(promptWrites()).toEqual([OTHER])
    expect(await executed()).toEqual({ model: OTHER, sent: "OTHER-EDITED" })
    // The field was never cleared, so an empty draft model can only come from a read before the config loaded.
    expect(loadingTaskReads()).toEqual([])
  })

  it("empty draft: clearing an explicit model previews the default model's variant, and Save unsets it", async () => {
    writePrompt(`openai_gpt_6_luna/${PROMPT}.liquid`, "LUNA")
    writeGlobalConfig(LUNA); seedBook(`metadata:\n  model: ${OTHER}\n`)
    render(tree())
    await waitFor(() => expect(modelInput().value).toBe(OTHER))
    await editorShows(TEMPLATE("OTHER"))

    fireEvent.click(screen.getByRole("button", { name: "Clear model" }))
    await waitFor(() => expect(loadingTaskReads().length).toBeGreaterThan(0))
    await editorShows(TEMPLATE("LUNA"))
    expect(await executed()).toEqual({ model: OTHER, sent: "OTHER" })

    await type(TEMPLATE("LUNA-EDITED"))
    await save()
    expect(promptWrites()).toEqual([LUNA])
    expect(await executed()).toEqual({ model: LUNA, sent: "LUNA-EDITED" })
  })

  it("API: the built-in default model applies without a default_model, and a configured empty model fails the capture's validation", async () => {
    writeGlobalConfig(null); seedBook()
    const builtIn = await executed()
    expect((await taskRead()).body.input?.model).toMatchObject({ effective: builtIn.model, source: { kind: "default" } })

    seedBook(`metadata:\n  model: ""\n`)
    const response = await app.request(`/books/${label}/prompts/${PROMPT}?task=metadata&draftPrompt=${PROMPT}`)
    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ code: "PROMPT_INPUT_INVALID" })
  })
})
