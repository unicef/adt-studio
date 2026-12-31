// @vitest-environment node
/**
 * SPEC-0011 :76/:227 (C map row 3, Rendering): the mounted Storyboard Rendering
 * prompt editor previews, saves and resets the prompt variant the Storyboard
 * stage executes for the default render strategy's effective model: its own
 * model, else the default.
 *
 * Test-only cross-tier bridge, as in SectioningSettings.parity.test.tsx: the
 * real StoryboardSettings, PromptViewer, Studio API client and query hooks send
 * through `fetch` to the real Hono prompt, book-config and debug routes over a
 * temporary books directory. "Executed" is the stage's own admission: the
 * request `storyboardInputRequests` derives from the saved config and the
 * captured Storyboard prompt engine over the book and prompts roots (no
 * provider call).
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
// Plain Save (`save`), not the prospective confirmation flow, which has its own tests.
vi.mock("@/hooks/use-stage-settings-bar", () => ({
  useStageSettingsBar: (options: { save: () => Promise<void>; dirty: boolean }) => {
    bar.save = options.save
    bar.dirty = options.dirty
    return { content: null, busy: false }
  },
}))
// Unrelated Storyboard Settings surfaces, as in the prospective test.
vi.mock("@/hooks/use-api-key", () => ({ useApiKey: () => ({ apiKey: "" }), useBookStructuredTextAvailability: () => true }))
vi.mock("@/hooks/use-presets", () => ({ useStyleguides: () => ({}), useTemplates: () => ({ data: { templates: [] } }), useGenerateStyleguide: () => ({}), useStyleguidePreview: () => ({}) }))
vi.mock("@/hooks/use-pages", () => ({ usePages: () => ({}), usePageImage: () => ({}) }))
vi.mock("./FontSettings", () => ({ FontSettings: () => null }))

// The API tier and the stage's own admission, from their packages (test-only).
const { createPromptRoutes } = await import("../../../../../../api/src/routes/prompts")
const { createBookRoutes } = await import("../../../../../../api/src/routes/books")
const { createDebugRoutes } = await import("../../../../../../api/src/routes/debug")
const { createPresetRoutes } = await import("../../../../../../api/src/routes/presets")
const { createProviderRoutes } = await import("../../../../../../api/src/routes/providers")
const { errorHandler } = await import("../../../../../../api/src/middleware/error-handler")
const { createBookStorage } = await import("../../../../../../api/node_modules/@adt/storage/dist/index.js")
const { loadBookConfig } = await import("../../../../../../api/node_modules/@adt/pipeline/dist/index.js")
const { captureStoryboardInputs, storyboardInputRequests, createStoryboardPromptEngine } =
  await import("../../../../../../api/node_modules/@adt/pipeline/dist/storyboard-captured-inputs.js")
const { act, cleanup, fireEvent, render, screen, waitFor } = await import("@testing-library/react")
const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query")
const { i18n } = await import("@lingui/core")
i18n.load("en", {})
i18n.activate("en")
const { StoryboardSettings } = await import("./StoryboardSettings")
const { TooltipProvider } = await import("@/components/ui/tooltip")

const label = "rendering-parity"
const SOL = "openai:gpt-6.1-sol"
const LUNA = "openai:gpt-6-luna"
const OTHER = "openai:gpt-6-other"
const PROMPT = "web_generation_html"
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

/**
 * What the Storyboard stage executes for the rendering prompt now: the request
 * the saved config admits (prompt and model) and the text the captured
 * Storyboard prompt engine renders for it.
 */
async function executed() {
  const config = loadBookConfig(label, booksDir, configPath)
  const request = storyboardInputRequests(config).prompts.find((entry: { name: string }) => entry.name === PROMPT)!
  const captured = captureStoryboardInputs(path.join(booksDir, label), config, { promptsDir, resolveStyleguide: () => undefined })
  const messages = await createStoryboardPromptEngine(captured).renderPrompt(PROMPT, {}, { modelId: request.modelId })
  const text = (content: unknown): string => typeof content === "string" ? content
    : Array.isArray(content) ? content.map((part: { text?: string }) => part.text ?? "").join("") : ""
  return { model: request.modelId, sent: messages.map((message: { content: unknown }) => text(message.content)).join("") }
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "adt-rendering-editor-parity-"))
  booksDir = path.join(root, "books")
  promptsDir = path.join(root, "prompts")
  configPath = path.join(root, "config.yaml")
  fs.mkdirSync(booksDir)
  fs.mkdirSync(promptsDir)
  // A new book on the shipped default model (Sol, unlike the base prompt
  // model) whose default strategy renders with an LLM and names no model.
  fs.writeFileSync(configPath, [
    "role_types:\n  section_text: Main body text\nstructure_types:\n  paragraph: Paragraph\nsection_types:\n  content: Content",
    `default_model: ${SOL}`,
    "default_render_strategy: llm",
    "render_strategies:",
    "  llm:",
    "    render_type: llm",
    "    config:",
    `      prompt: ${PROMPT}`,
    "",
  ].join("\n"))
  writePrompt(`${PROMPT}.liquid`, "BASE")
  writePrompt(`openai_gpt_6_1_sol/${PROMPT}.liquid`, "SOL")
  writePrompt(`openai_gpt_6_luna/${PROMPT}.liquid`, "LUNA")
  writePrompt(`openai_gpt_6_other/${PROMPT}.liquid`, "OTHER")
  app = createPromptRoutes(promptsDir, booksDir, configPath)
    .route("/", createBookRoutes(booksDir, undefined, configPath, undefined, undefined, promptsDir))
    .route("/", createDebugRoutes(booksDir, promptsDir, configPath))
    .route("/", createPresetRoutes(configPath, booksDir))
    // Save sends the provider headers the manifest names (no credentials here).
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

function tree() {
  return <QueryClientProvider client={client}><TooltipProvider>
    <StoryboardSettings bookLabel={label} tab="rendering-prompt" />
  </TooltipProvider></QueryClientProvider>
}
const editor = () => screen.findByLabelText("prompt editor") as Promise<HTMLTextAreaElement>
async function editorShows(content: string) {
  await waitFor(async () => expect((await editor()).value).toBe(content))
}
/** The prompt drafts a Storyboard Save sends with its config, as [name, Save target model]. */
const promptWrites = () => sent.filter((call) => call.method === "PUT" && call.path === `/api/books/${label}/config`)
  .flatMap((call) => ((call.body as { storyboardSettingsDraft?: { prompts: Array<{ name: string; modelId: string | null }> } }).storyboardSettingsDraft?.prompts ?? [])
    .map((prompt) => [prompt.name, prompt.modelId]))
async function type(content: string) { fireEvent.change(await editor(), { target: { value: content } }) }
async function save() {
  await waitFor(() => expect(bar.dirty).toBe(true))
  await act(async () => { await bar.save!() })
}
const modelInput = () => screen.getAllByRole("textbox").find((input) => input.tagName === "INPUT") as HTMLInputElement
async function chooseModel(model: string) {
  fireEvent.change(modelInput(), { target: { value: model } })
  fireEvent.keyDown(modelInput(), { key: "Enter" })
}

describe("C row 3 Rendering editor ↔ Storyboard execution parity (mounted, real API)", () => {
  it("R1: an empty Rendering model field shows, saves and resets the default model's variant the stage runs", async () => {
    seedBook()
    expect(await executed()).toEqual({ model: SOL, sent: "SOL" })

    render(tree())
    // Displayed = executed before any edit.
    await editorShows(TEMPLATE("SOL"))
    expect(modelInput().value).toBe("")
    expect(modelInput().placeholder).toBe(SOL)

    await type(TEMPLATE("EDITED"))
    await save()
    // Save targets the model that runs; the strategy keeps inheriting the default.
    expect(promptWrites()).toEqual([[PROMPT, SOL]])
    expect(await executed()).toEqual({ model: SOL, sent: "EDITED" })
    await editorShows(TEMPLATE("EDITED"))

    // Use default: the shipped variant of the model that runs, displayed and sent.
    fireEvent.click(await screen.findByRole("button", { name: /Reset/ }))
    await waitFor(() => expect(sent.filter((call) => call.method === "DELETE").map((call) => call.search.get("model"))).toEqual([SOL]))
    await editorShows(TEMPLATE("SOL"))
    expect(await executed()).toEqual({ model: SOL, sent: "SOL" })
  })

  it("R2: a chosen Rendering model is previewed, saved with the prompt and run; clearing it inherits the default again", async () => {
    seedBook()
    render(tree())
    await editorShows(TEMPLATE("SOL"))

    await chooseModel(LUNA)
    await editorShows(TEMPLATE("LUNA"))
    await type(TEMPLATE("LUNA-EDITED"))
    await save()
    expect(promptWrites()).toEqual([[PROMPT, LUNA]])
    // The chosen model is what the stage now runs, with the saved text.
    expect(await executed()).toEqual({ model: LUNA, sent: "LUNA-EDITED" })
    await editorShows(TEMPLATE("LUNA-EDITED"))

    // Clearing the field: Save removes the model and the default runs again.
    fireEvent.click(screen.getByRole("button", { name: "Clear model" }))
    await save()
    expect((await executed()).model).toBe(SOL)
    await waitFor(() => expect(modelInput().placeholder).toBe(SOL))
    // The editor shows what now runs. Under the legacy precedence in force before
    // D (SPEC-0011 :166) the Luna-only book edit stays Luna's; the default runs Sol's.
    await editorShows(TEMPLATE("SOL"))
    expect(await executed()).toEqual({ model: SOL, sent: "SOL" })
  })

  it("control: a saved explicit strategy model already previews and saves its own variant", async () => {
    fs.writeFileSync(configPath, fs.readFileSync(configPath, "utf8").replace(`      prompt: ${PROMPT}`, `      prompt: ${PROMPT}\n      model: ${OTHER}`))
    seedBook()
    expect(await executed()).toEqual({ model: OTHER, sent: "OTHER" })
    render(tree())
    await editorShows(TEMPLATE("OTHER"))
    expect(modelInput().value).toBe(OTHER)
    await type(TEMPLATE("OTHER-EDITED"))
    await save()
    expect(promptWrites()).toEqual([[PROMPT, OTHER]])
    expect(await executed()).toEqual({ model: OTHER, sent: "OTHER-EDITED" })
  })
})
