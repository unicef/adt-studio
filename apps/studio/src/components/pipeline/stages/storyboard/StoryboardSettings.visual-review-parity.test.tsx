// @vitest-environment node
/**
 * SPEC-0011 AC-4 / :227 (C map row 3, Visual Review): the mounted
 * Storyboard Visual Review prompt editor (hidden model picker) shows the review
 * prompt variant Storyboard sends the reviewer: the selected review prompt at
 * the reviewer model (`visual_review.model`, else the default). Its existing
 * Versions and Reset target that variant. Editing and Save are covered by
 * StoryboardSettings.visual-review-editable-parity.test.tsx.
 *
 * Test-only cross-tier bridge, as in StoryboardSettings.rendering-parity.test.tsx:
 * the real StoryboardSettings, PromptViewer, Studio API client and query hooks
 * send through `fetch` to the real Hono routes over a temporary books
 * directory. "Executed" is Storyboard admission: the review request
 * `storyboardInputRequests` derives from the saved config and the captured
 * Storyboard prompt engine over the book and prompts roots (no provider call).
 * Strategy-specific `visual_refinement.prompt` settings are not exercised.
 */
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import type { ReactNode } from "react"
import { createRequire } from "node:module"
import { useState } from "react"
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
vi.mock("@lingui/core/macro", () => ({ msg: (strings: TemplateStringsArray, ...values: unknown[]) => ({ id: interpolate(strings, ...values) }), plural: (value: number, forms: { one: string; other: string }) => (value === 1 ? forms.one : forms.other).replace("#", String(value)) }))
vi.mock("@monaco-editor/react", () => ({
  default: ({ value, onChange, options }: { value: string; onChange: (value: string | undefined) => void; options?: { readOnly?: boolean } }) =>
    <textarea aria-label="prompt editor" value={value} readOnly={options?.readOnly} onChange={(event) => onChange(event.target.value)} />,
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
const { PromptViewer } = await import("@/components/pipeline/components/PromptViewer")
const { TooltipProvider } = await import("@/components/ui/tooltip")

const label = "visual-review-parity"
const SOL = "openai:gpt-6.1-sol"
const OTHER = "openai:gpt-6-other"
const PROMPT = "web_generation_html"
const REVIEW = "visual_review"
const FLEX = "visual_review_flexible"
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

/** The review request Storyboard admits for `name` (its model) and the text its captured engine renders. */
async function executed(name: string) {
  const config = loadBookConfig(label, booksDir, configPath)
  const request = storyboardInputRequests(config).prompts.find((entry: { name: string }) => entry.name === name)!
  const captured = captureStoryboardInputs(path.join(booksDir, label), config, { promptsDir, resolveStyleguide: () => undefined })
  const messages = await createStoryboardPromptEngine(captured).renderPrompt(name, {}, { modelId: request.modelId })
  const text = (content: unknown): string => typeof content === "string" ? content
    : Array.isArray(content) ? content.map((part: { text?: string }) => part.text ?? "").join("") : ""
  return { model: request.modelId, sent: messages.map((message: { content: unknown }) => text(message.content)).join("") }
}

/** A new book on the shipped default model (Sol, unlike the base prompt model) with visual review on. */
function writeGlobalConfig(extra: string[] = []) {
  fs.writeFileSync(configPath, [
    "role_types:\n  section_text: Main body text\nstructure_types:\n  paragraph: Paragraph\nsection_types:\n  content: Content",
    `default_model: ${SOL}`,
    "default_render_strategy: llm",
    "render_strategies:",
    "  llm:",
    "    render_type: llm",
    "    config:",
    `      prompt: ${PROMPT}`,
    "      visual_refinement:",
    "        enabled: true",
    ...extra,
    "",
  ].join("\n"))
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "adt-visual-review-parity-"))
  booksDir = path.join(root, "books")
  promptsDir = path.join(root, "prompts")
  configPath = path.join(root, "config.yaml")
  fs.mkdirSync(booksDir)
  fs.mkdirSync(promptsDir)
  writeGlobalConfig()
  writePrompt(`${PROMPT}.liquid`, "RENDER")
  for (const [name, tag] of [[REVIEW, "STRICT"], [FLEX, "FLEX"]]) {
    writePrompt(`${name}.liquid`, `${tag}-BASE`)
    writePrompt(`openai_gpt_6_1_sol/${name}.liquid`, `${tag}-SOL`)
    writePrompt(`openai_gpt_6_other/${name}.liquid`, `${tag}-OTHER`)
  }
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

const wrap = (children: ReactNode) => <QueryClientProvider client={client}><TooltipProvider>{children}</TooltipProvider></QueryClientProvider>
/** The settings window keeps one StoryboardSettings mounted while the person moves between its levels. */
let goTo: (tab: string) => void = () => {}
function Levels() {
  const [tab, setTab] = useState("visual-review-prompt")
  goTo = setTab
  return <StoryboardSettings bookLabel={label} tab={tab} />
}
const settings = () => wrap(<Levels />)
/** "Match the original" and "Check rounds" are on the options level; the instruction is one level down. */
const onOptions = async <T,>(use: () => T | Promise<T>): Promise<T> => {
  act(() => goTo("general"))
  const result = await use()
  act(() => goTo("visual-review-prompt"))
  return result
}
const strictness = (name: "Strict" | "Flexible") => screen.getByRole("radio", { name }) as HTMLElement
const choose = (name: "Strict" | "Flexible") => onOptions(() => { fireEvent.click(strictness(name)) })
const editor = () => screen.findByLabelText("prompt editor") as Promise<HTMLTextAreaElement>
async function editorShows(content: string) {
  await waitFor(async () => expect((await editor()).value).toBe(content))
}
/** The review task reads the viewer sent, as `name?query`. */
const reviewReads = () => sent.filter((call) => call.method === "GET" && call.search.get("task") === REVIEW)
  .map((call) => `${path.basename(call.path)}?${call.search.toString()}`)

describe("C row 3 Visual Review viewer ↔ Storyboard review parity (mounted, real API)", () => {
  it("V1: with no reviewer model, the viewer shows the default model's variant the review is sent", async () => {
    seedBook()
    expect(await executed(REVIEW)).toEqual({ model: SOL, sent: "STRICT-SOL" })
    render(settings())
    await editorShows(TEMPLATE("STRICT-SOL"))
    // A hidden picker: no model field and no model draft sent, so the persisted
    // reviewer model is read. The editor is editable (SPEC-0011 :227 edit/Save).
    expect((await editor()).readOnly).toBe(false)
    expect(screen.queryAllByRole("textbox").filter((element) => element.tagName === "INPUT")).toEqual([])
    expect(reviewReads()).toEqual([`${REVIEW}?task=${REVIEW}&draftPrompt=${REVIEW}`])
    expect(bar.dirty).toBe(false)
  })

  it("V2: a reviewer's own model is shown, as the review runs with it", async () => {
    writeGlobalConfig([`visual_review:\n  model: ${OTHER}`])
    seedBook()
    expect(await executed(REVIEW)).toEqual({ model: OTHER, sent: "STRICT-OTHER" })
    render(settings())
    await editorShows(TEMPLATE("STRICT-OTHER"))
  })

  it("V3: the selected review prompt is shown at the reviewer model, saved or not yet saved", async () => {
    seedBook(`visual_review_prompt: ${FLEX}\n`)
    expect(await executed(FLEX)).toEqual({ model: SOL, sent: "FLEX-SOL" })
    render(settings())
    await editorShows(TEMPLATE("FLEX-SOL"))
    // The unsaved strict selection previews what Save then sends.
    await choose("Strict")
    await editorShows(TEMPLATE("STRICT-SOL"))
    await waitFor(() => expect(bar.dirty).toBe(true))
    await act(async () => { await bar.save!() })
    expect(await executed(REVIEW)).toEqual({ model: SOL, sent: "STRICT-SOL" })
  })

  it("V4: existing Versions and Reset target the variant the review is sent", async () => {
    seedBook()
    // A book edit of the reviewer model's variant (made outside this viewer).
    const put = await app.request(`/books/${label}/prompts/${REVIEW}?model=${encodeURIComponent(SOL)}`, {
      method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ content: TEMPLATE("STRICT-BOOK") }),
    })
    expect(put.status).toBe(200)
    expect(await executed(REVIEW)).toEqual({ model: SOL, sent: "STRICT-BOOK" })
    render(settings())
    await editorShows(TEMPLATE("STRICT-BOOK"))

    fireEvent.click(screen.getByRole("button", { name: /Versions/ }))
    await waitFor(() => expect(sent.filter((call) => call.method === "GET" && call.path.endsWith(`/prompts/${REVIEW}/versions`))
      .map((call) => call.search.get("model"))).toContain(SOL))

    fireEvent.click(screen.getByRole("button", { name: /Reset/ }))
    await waitFor(() => expect(sent.filter((call) => call.method === "DELETE").map((call) => call.search.get("model"))).toEqual([SOL]))
    await editorShows(TEMPLATE("STRICT-SOL"))
    expect(await executed(REVIEW)).toEqual({ model: SOL, sent: "STRICT-SOL" })
  })

  it("draft model: an absent model prop sends none; an explicit empty field is sent and inherits", async () => {
    // The book's own reviewer model: an empty draft field unsets it, as Save would.
    seedBook(`visual_review:\n  model: ${OTHER}\n`)
    const view = render(wrap(<PromptViewer promptName={REVIEW} bookLabel={label} title="review" description="" task={REVIEW} hideModel readOnly />))
    await editorShows(TEMPLATE("STRICT-OTHER"))
    expect(reviewReads()).toEqual([`${REVIEW}?task=${REVIEW}&draftPrompt=${REVIEW}`])
    view.unmount()

    sent = []
    render(wrap(<PromptViewer promptName={REVIEW} bookLabel={label} title="review" description="" task={REVIEW} hideModel readOnly model="" />))
    // Empty means unset, exactly as for Easy Read and Sectioning: the book's
    // reviewer model is dropped and the default model is read.
    await editorShows(TEMPLATE("STRICT-SOL"))
    expect(reviewReads()).toEqual([`${REVIEW}?task=${REVIEW}&draftModel=&draftPrompt=${REVIEW}`])
  })
})
