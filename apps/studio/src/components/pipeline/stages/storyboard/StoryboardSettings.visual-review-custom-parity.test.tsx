// @vitest-environment node
/**
 * SPEC-0011 AC-4 (C map row 3, Visual Review): a supported custom top-level
 * `visual_review_prompt` (a prompt family other than the two built-in review
 * prompts). Storyboard admission reviews with that family at the reviewer
 * model, so the mounted editor (hidden model picker) shows it and its
 * existing Versions and Reset target it, and an unrelated Storyboard Save keeps
 * the configured name instead of replacing it with a built-in one. An explicit
 * Strict/Flexible choice still selects that built-in prompt. No picker or radio
 * choice is added. The radio keeps its existing presentation
 * (Flexible only for that prompt, otherwise Strict), so it can show Strict while
 * a custom prompt is configured; how to represent a custom value is not decided here.
 *
 * Same test-only cross-tier bridge as StoryboardSettings.visual-review-parity.test.tsx:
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
const chosen = () => onOptions(() => (["Strict", "Flexible"] as const).map((name) => strictness(name).getAttribute("aria-checked")))
const editor = () => screen.findByLabelText("prompt editor") as Promise<HTMLTextAreaElement>
async function editorShows(content: string) {
  await waitFor(async () => expect((await editor()).value).toBe(content))
}
/** The review task reads the viewer sent, as `name?query`. */
const reviewReads = () => sent.filter((call) => call.method === "GET" && call.search.get("task") === REVIEW)
  .map((call) => `${path.basename(call.path)}?${call.search.toString()}`)

const CUSTOM = "house_review"
const bookConfigText = () => fs.readFileSync(path.join(booksDir, label, "config.yaml"), "utf8")
const bookKey = (key: string) => bookConfigText().match(new RegExp(`^${key}: (.*)$`, "m"))?.[1]
const maxIterations = () => screen.getByLabelText("Check rounds") as HTMLInputElement
async function saveWithMaxIterations(value: string) {
  await onOptions(() => { fireEvent.change(maxIterations(), { target: { value } }) })
  await waitFor(() => expect(bar.dirty).toBe(true))
  await act(async () => { await bar.save!() })
}

describe("C row 3 Visual Review custom top-level prompt ↔ Storyboard review parity (mounted, real API)", () => {
  beforeEach(() => {
    writePrompt(`${CUSTOM}.liquid`, "CUSTOM-BASE")
    writePrompt(`openai_gpt_6_1_sol/${CUSTOM}.liquid`, "CUSTOM-SOL")
  })

  it("C1: a book's custom review prompt is shown at the reviewer model; the radio keeps its existing Strict presentation", async () => {
    seedBook(`visual_review_prompt: ${CUSTOM}\n`)
    expect(await executed(CUSTOM)).toEqual({ model: SOL, sent: "CUSTOM-SOL" })
    render(settings())
    await editorShows(TEMPLATE("CUSTOM-SOL"))
    expect(reviewReads()).toEqual([`${CUSTOM}?task=${REVIEW}&draftPrompt=${CUSTOM}`])
    expect(await chosen()).toEqual(["true", "false"])
    expect(bar.dirty).toBe(false)
  })

  it("C2: an unrelated Save keeps the book's custom review prompt and what review sends", async () => {
    seedBook(`visual_review_prompt: ${CUSTOM}\n`)
    render(settings())
    await editorShows(TEMPLATE("CUSTOM-SOL"))
    await saveWithMaxIterations("5")
    expect(bookKey("visual_review_max_iterations")).toBe("5")
    expect(bookKey("visual_review_prompt")).toBe(CUSTOM)
    expect(await executed(CUSTOM)).toEqual({ model: SOL, sent: "CUSTOM-SOL" })
    await editorShows(TEMPLATE("CUSTOM-SOL"))
  })

  it("C3: a global custom review prompt is shown, and an unrelated Save does not copy it into the book", async () => {
    writeGlobalConfig([`visual_review_prompt: ${CUSTOM}`])
    seedBook()
    render(settings())
    await editorShows(TEMPLATE("CUSTOM-SOL"))
    await saveWithMaxIterations("4")
    expect(bookKey("visual_review_max_iterations")).toBe("4")
    expect(bookKey("visual_review_prompt")).toBeUndefined()
    expect(await executed(CUSTOM)).toEqual({ model: SOL, sent: "CUSTOM-SOL" })
  })

  it("C4: existing Versions and Reset target the custom family at the reviewer model", async () => {
    seedBook(`visual_review_prompt: ${CUSTOM}\n`)
    const put = await app.request(`/books/${label}/prompts/${CUSTOM}?model=${encodeURIComponent(SOL)}`, {
      method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ content: TEMPLATE("CUSTOM-BOOK") }),
    })
    expect(put.status).toBe(200)
    expect(await executed(CUSTOM)).toEqual({ model: SOL, sent: "CUSTOM-BOOK" })
    render(settings())
    await editorShows(TEMPLATE("CUSTOM-BOOK"))

    fireEvent.click(screen.getByRole("button", { name: /Versions/ }))
    await waitFor(() => expect(sent.filter((call) => call.method === "GET" && call.path.endsWith("/versions"))
      .map((call) => `${call.path.split("/").at(-2)}@${call.search.get("model")}`)).toContain(`${CUSTOM}@${SOL}`))

    fireEvent.click(screen.getByRole("button", { name: /Reset/ }))
    await waitFor(() => expect(sent.filter((call) => call.method === "DELETE")
      .map((call) => `${path.basename(call.path)}@${call.search.get("model")}`)).toEqual([`${CUSTOM}@${SOL}`]))
    await editorShows(TEMPLATE("CUSTOM-SOL"))
    expect(await executed(CUSTOM)).toEqual({ model: SOL, sent: "CUSTOM-SOL" })
  })

  it("C5: an explicit Strict or Flexible choice replaces the custom prompt, previewed before Save", async () => {
    seedBook(`visual_review_prompt: ${CUSTOM}\n`)
    render(settings())
    await editorShows(TEMPLATE("CUSTOM-SOL"))
    await choose("Flexible")
    await editorShows(TEMPLATE("FLEX-SOL"))
    await choose("Strict")
    await editorShows(TEMPLATE("STRICT-SOL"))
    expect(await chosen()).toEqual(["true", "false"])
    await waitFor(() => expect(bar.dirty).toBe(true))
    expect(bookKey("visual_review_prompt")).toBe(CUSTOM)
    await act(async () => { await bar.save!() })
    expect(bookKey("visual_review_prompt")).toBe(REVIEW)
    expect(await executed(REVIEW)).toEqual({ model: SOL, sent: "STRICT-SOL" })
  })

  it.each([["bad-name", "bad-name"], ['""', ""]])("C6: an unreadable name (%s) is not read or replaced, and Save keeps it", async (yaml, value) => {
    seedBook(`visual_review_prompt: ${yaml}\nvisual_review_max_iterations: 7\n`)
    render(settings())
    // The loaded config is applied (both fields are hydrated together).
    await onOptions(() => waitFor(() => expect(maxIterations().value).toBe("7")))
    await screen.findByText("Prompt template not found.")
    expect(reviewReads()).toEqual([])
    expect(await chosen()).toEqual(["true", "false"])
    await saveWithMaxIterations("2")
    expect(bookKey("visual_review_max_iterations")).toBe("2")
    expect(loadBookConfig(label, booksDir, configPath).visual_review_prompt).toBe(value)
    // After the loaded config and the Save: still no read built from that name.
    expect(reviewReads()).toEqual([])
    expect(screen.getByText("Prompt template not found.")).toBeTruthy()
  })
})
