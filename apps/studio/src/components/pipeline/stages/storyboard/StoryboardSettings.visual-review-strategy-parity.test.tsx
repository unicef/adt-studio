// @vitest-environment node
/**
 * SPEC-0011 :227 / AC-4 (C map row 3, Visual Review, pre-D): with the top-level
 * `visual_review_prompt` unset, each Storyboard strategy reviews with its own
 * `visual_refinement.prompt`. The existing Visual Review prompt viewer offers
 * the configured review strategies (one entry per prompt family) and reads the
 * selected one through the existing `visual_review` task read with
 * `reviewContext` (a mapped section type, or empty for the default strategy),
 * which the API validates with the render strategy resolver admission uses:
 * displayed → edited and Saved → the reviewed sections send the saved text →
 * Reset → the shipped text. Selecting a strategy writes no config; a stored or
 * chosen top-level prompt still overrides every strategy.
 *
 * Same test-only cross-tier bridge as StoryboardSettings.visual-review-parity.test.tsx:
 * the real StoryboardSettings, PromptViewer, Studio API client and query hooks
 * send through `fetch` to the real Hono routes over a temporary books
 * directory. "Executed" is Storyboard admission: the review request
 * `storyboardInputRequests` derives from the saved config and the captured
 * Storyboard prompt engine over the book and prompts roots (no provider call).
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
// The strategy picker (Radix Select) dispatches events jsdom must accept: its own, not Node's.
for (const key of ["Event", "CustomEvent"]) install(key, Reflect.get(dom.window, key))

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

const LUNA = "openai:gpt-6-luna"
const CUSTOM = "house_review"
const bookConfigText = () => fs.readFileSync(path.join(booksDir, label, "config.yaml"), "utf8")
const bookKey = (key: string) => bookConfigText().match(new RegExp(`^${key}: (.*)$`, "m"))?.[1]
const type = async (content: string) => { fireEvent.change(await editor(), { target: { value: content } }) }
/** The book's saved variant (not a task read): what a Save wrote for `name` at `model`. */
async function bookVariant(name: string, model: string) {
  const response = await app.request(`/books/${label}/prompts/${name}?model=${encodeURIComponent(model)}`)
  const body = await response.json() as { content?: string; source?: string }
  return { source: body.source, content: body.content }
}
const promptWrites = () => sent.filter((call) => call.method === "PUT" && call.path.endsWith("/config"))
  .map((call) => (call.body as { storyboardSettingsDraft?: { prompts: Array<{ name: string; modelId: string | null; content: string }> } }).storyboardSettingsDraft?.prompts ?? [])

/** A new book on the default model Luna; the shipped reviewer model is Sol (hidden picker). */
function writeDefaultModelConfig(extra: string[] = []) {
  writeGlobalConfig([`visual_review:\n  model: ${SOL}`, ...extra])
  fs.writeFileSync(configPath, fs.readFileSync(configPath, "utf8").replace(`default_model: ${SOL}`, `default_model: ${LUNA}`))
}


const QUIZ = "review_quiz"
const DEFAULT_LABEL = "AI Generated"
const QUIZ_LABEL = "Quiz llm"
/** Default `llm` reviews with the built-in prompt; `quiz_llm` (mapped to quiz sections) with its own. */
function writeStrategyConfig(strategies: string[] = [], mappings: string[] = [], defaultReview = true) {
  writeGlobalConfig([
    "  quiz_llm:", "    render_type: llm", "    config:", `      prompt: ${PROMPT}`,
    "      visual_refinement:", "        enabled: true", `        prompt: ${QUIZ}`,
    ...strategies,
    "section_render_strategies:", "  quiz: quiz_llm",
    ...mappings,
  ])
  if (!defaultReview) fs.writeFileSync(configPath, fs.readFileSync(configPath, "utf8").replace("        enabled: true", "        enabled: false"))
}
const strategyPicker = () => screen.queryByRole("combobox", { name: "Checked with" })
async function pickStrategy(name: string) {
  HTMLElement.prototype.hasPointerCapture = () => false
  HTMLElement.prototype.scrollIntoView = () => {}
  await waitFor(() => expect(strategyPicker()).not.toBeNull())
  fireEvent.keyDown(strategyPicker()!, { key: "ArrowDown" })
  fireEvent.click(await screen.findByRole("option", { name }))
}
const optionNames = async () => {
  fireEvent.keyDown(strategyPicker()!, { key: "ArrowDown" })
  const options = await screen.findAllByRole("option")
  const names = options.map((option) => option.textContent ?? "")
  fireEvent.keyDown(options[0]!, { key: "Escape" })
  return names
}
const quizReads = () => reviewReads().filter((read) => read.startsWith(`${QUIZ}?`))

describe("Visual Review prompt per render strategy (SPEC-0011 :227 / AC-4)", () => {
  beforeEach(() => {
    writePrompt(`${QUIZ}.liquid`, "QUIZ-BASE")
    writePrompt(`openai_gpt_6_1_sol/${QUIZ}.liquid`, "QUIZ-SOL")
  })

  it("S1: a mapped strategy's review prompt is displayed, Saved, executed and Reset through the existing viewer", async () => {
    writeStrategyConfig()
    seedBook()
    render(settings())
    await editorShows(TEMPLATE("STRICT-SOL"))
    await pickStrategy(QUIZ_LABEL)
    await editorShows(TEMPLATE("QUIZ-SOL"))
    expect(await executed(QUIZ)).toEqual({ model: SOL, sent: "QUIZ-SOL" })
    expect(quizReads()).toEqual([`${QUIZ}?task=visual_review&reviewContext=quiz`])

    await type(TEMPLATE("QUIZ-EDIT"))
    await waitFor(() => expect(bar.dirty).toBe(true))
    await act(async () => { await bar.save!() })
    expect(promptWrites()).toEqual([[{ name: QUIZ, modelId: SOL, content: TEMPLATE("QUIZ-EDIT") }]])
    expect(await executed(QUIZ)).toEqual({ model: SOL, sent: "QUIZ-EDIT" })
    expect(await executed(REVIEW)).toEqual({ model: SOL, sent: "STRICT-SOL" })
    // Choosing a strategy is a view of the configuration, never a config write.
    expect(bookKey("visual_review_prompt")).toBeUndefined()
    await waitFor(() => expect(bar.dirty).toBe(false))
    await editorShows(TEMPLATE("QUIZ-EDIT"))

    fireEvent.click(await screen.findByRole("button", { name: /Reset/ }))
    await editorShows(TEMPLATE("QUIZ-SOL"))
    expect(await executed(QUIZ)).toEqual({ model: SOL, sent: "QUIZ-SOL" })
  })

  it("S2: unsaved edits stay with their prompt family across strategy switches and one Save writes both", async () => {
    writeStrategyConfig()
    seedBook()
    render(settings())
    await editorShows(TEMPLATE("STRICT-SOL"))
    await type(TEMPLATE("STRICT-EDIT"))
    await pickStrategy(QUIZ_LABEL)
    await editorShows(TEMPLATE("QUIZ-SOL"))
    await type(TEMPLATE("QUIZ-EDIT"))
    await pickStrategy(DEFAULT_LABEL)
    await editorShows(TEMPLATE("STRICT-EDIT"))
    await act(async () => { await bar.save!() })
    expect(promptWrites()[0]!.map((write) => [write.name, write.modelId, write.content]).sort()).toEqual([
      [QUIZ, SOL, TEMPLATE("QUIZ-EDIT")], [REVIEW, SOL, TEMPLATE("STRICT-EDIT")],
    ])
    expect((await executed(REVIEW)).sent).toBe("STRICT-EDIT")
    expect((await executed(QUIZ)).sent).toBe("QUIZ-EDIT")
  })

  it("S3: strategies sharing one review prompt are one entry (one physical prompt), not separate files", async () => {
    writeStrategyConfig([
      "  quiz_two:", "    render_type: llm", "    config:", `      prompt: ${PROMPT}`,
      "      visual_refinement:", "        enabled: true", `        prompt: ${QUIZ}`,
    ], ["  test: quiz_two"])
    seedBook()
    render(settings())
    await editorShows(TEMPLATE("STRICT-SOL"))
    expect(await optionNames()).toEqual([DEFAULT_LABEL, `${QUIZ_LABEL}, Quiz two`])
    await pickStrategy(`${QUIZ_LABEL}, Quiz two`)
    await editorShows(TEMPLATE("QUIZ-SOL"))
    await type(TEMPLATE("QUIZ-EDIT"))
    await act(async () => { await bar.save!() })
    expect(promptWrites()).toEqual([[{ name: QUIZ, modelId: SOL, content: TEMPLATE("QUIZ-EDIT") }]])
  })

  it("S4: a stored top-level prompt overrides every strategy, and choosing one in the radio collapses the picker", async () => {
    writeStrategyConfig()
    seedBook(`visual_review_prompt: ${FLEX}\n`)
    render(settings())
    await editorShows(TEMPLATE("FLEX-SOL"))
    expect(strategyPicker()).toBeNull()
    expect(storyboardInputRequests(loadBookConfig(label, booksDir, configPath)).prompts.filter((r: { name: string }) => /review/.test(r.name)).map((r: { name: string }) => r.name)).toEqual([FLEX])
    expect(reviewReads().every((read) => !read.includes("reviewContext"))).toBe(true)
    cleanup()

    seedBook()
    sent = []
    client.clear()
    render(settings())
    await pickStrategy(QUIZ_LABEL)
    await editorShows(TEMPLATE("QUIZ-SOL"))
    await choose("Flexible")
    await editorShows(TEMPLATE("FLEX-SOL"))
    expect(strategyPicker()).toBeNull()
    expect(reviewReads().at(-1)).toBe(`${FLEX}?task=visual_review&draftPrompt=${FLEX}`)
  })

  it("S5: with no default review and several families nothing is preselected", async () => {
    writeStrategyConfig([
      "  quiz_two:", "    render_type: llm", "    config:", `      prompt: ${PROMPT}`,
      "      visual_refinement:", "        enabled: true", `        prompt: ${FLEX}`,
    ], ["  test: quiz_two"], false)
    seedBook()
    render(settings())
    await waitFor(() => expect(strategyPicker()).not.toBeNull())
    expect(strategyPicker()!.textContent).toBe("Pick a layout")
    expect(screen.queryByLabelText("prompt editor")).toBeNull()
    expect(reviewReads()).toEqual([])
    await pickStrategy(QUIZ_LABEL)
    await editorShows(TEMPLATE("QUIZ-SOL"))
  })

  it("S7: with relaxed effort nothing is reviewed, so the editor keeps the existing top-level read", async () => {
    writeStrategyConfig([], ["storyboard_effort: relaxed"])
    seedBook()
    expect(storyboardInputRequests(loadBookConfig(label, booksDir, configPath)).prompts.filter((r: { name: string }) => /review/.test(r.name))).toEqual([])
    render(settings())
    await editorShows(TEMPLATE("STRICT-SOL"))
    expect(strategyPicker()).toBeNull()
    expect(screen.queryByText("Prompt template not found.")).toBeNull()
    expect(reviewReads()).toEqual([`${REVIEW}?task=visual_review&draftPrompt=${REVIEW}`])
  })

  it("S8: an unsaved General default strategy is what the default review reads, edits and Saves, and an earlier draft keeps its family", async () => {
    writeStrategyConfig()
    seedBook()
    HTMLElement.prototype.hasPointerCapture = () => false
    HTMLElement.prototype.scrollIntoView = () => {}
    const view = render(settings())
    await editorShows(TEMPLATE("STRICT-SOL"))
    await type(TEMPLATE("STRICT-EDIT"))
    act(() => goTo("general"))
    fireEvent.keyDown(screen.getAllByRole("combobox")[0]!, { key: "ArrowDown" })
    fireEvent.click(await screen.findByRole("option", { name: new RegExp(`^${QUIZ_LABEL}`) }))
    act(() => goTo("visual-review-prompt"))
    // The default and the quiz sections would both review with review_quiz after this Save: one family, no picker.
    await editorShows(TEMPLATE("QUIZ-SOL"))
    expect(strategyPicker()).toBeNull()
    expect(quizReads().at(-1)).toBe(`${QUIZ}?task=visual_review&reviewContext=&draftDefaultStrategy=quiz_llm`)
    await type(TEMPLATE("QUIZ-EDIT"))
    await act(async () => { await bar.save!() })
    expect(promptWrites()[0]!.map((write) => [write.name, write.modelId, write.content]).sort()).toEqual([
      [QUIZ, SOL, TEMPLATE("QUIZ-EDIT")], [REVIEW, SOL, TEMPLATE("STRICT-EDIT")],
    ])
    expect(bookKey("default_render_strategy")).toBe("quiz_llm")
    expect(bookKey("visual_review_prompt")).toBeUndefined()
    expect(storyboardInputRequests(loadBookConfig(label, booksDir, configPath)).prompts.filter((r: { name: string }) => /review/.test(r.name)).map((r: { name: string }) => r.name)).toEqual([QUIZ])
    expect(await executed(QUIZ)).toEqual({ model: SOL, sent: "QUIZ-EDIT" })
    // The earlier edit stays with its own prompt (not moved to review_quiz).
    expect(await bookVariant(REVIEW, SOL)).toEqual({ source: "book", content: TEMPLATE("STRICT-EDIT") })
    await waitFor(() => expect(bar.dirty).toBe(false))
    await editorShows(TEMPLATE("QUIZ-EDIT"))
  })

  it("S6: the API rejects a review prompt the declared strategy context does not run", async () => {
    writeStrategyConfig([
      "  quiz_off:", "    render_type: llm", "    config:", `      prompt: ${PROMPT}`,
    ], ["  plain: quiz_off"])
    seedBook()
    const read = async (name: string, query: string) => {
      const response = await app.request(`/books/${label}/prompts/${name}?task=visual_review&${query}`)
      return [response.status, ((await response.json()) as { error?: string; content?: string }).error ?? "ok"]
    }
    expect(await read(QUIZ, "reviewContext=quiz")).toEqual([200, "ok"])
    expect(await read(REVIEW, "reviewContext=")).toEqual([200, "ok"])
    expect(await read(FLEX, "reviewContext=")).toEqual([200, "ok"])
    expect((await read(REVIEW, "reviewContext=quiz"))[0]).toBe(400)
    expect((await read(QUIZ, "reviewContext=")).at(0)).toBe(400)
    // The automatic draftPrompt cannot stand in for the strategy context.
    expect((await read(QUIZ, `reviewContext=&draftPrompt=${QUIZ}`))[0]).toBe(400)
    expect((await read(REVIEW, "reviewContext=plain"))[0]).toBe(400)
    expect((await read(REVIEW, "reviewContext=nosuch"))[0]).toBe(400)
    const other = await app.request(`/books/${label}/prompts/easy_read?task=easy_read&reviewContext=`)
    expect(other.status).toBe(400)
    // An unsaved default strategy is read as Save persists it (empty: the book default is removed).
    expect(await read(QUIZ, "reviewContext=&draftDefaultStrategy=quiz_llm")).toEqual([200, "ok"])
    expect((await read(REVIEW, "reviewContext=&draftDefaultStrategy=quiz_llm"))[0]).toBe(400)
    expect(await read(REVIEW, "reviewContext=&draftDefaultStrategy=")).toEqual([200, "ok"])
    expect((await read(REVIEW, "reviewContext=&draftDefaultStrategy=nosuch"))[0]).toBe(400)
    expect((await read(REVIEW, "draftDefaultStrategy=quiz_llm"))[0]).toBe(400)
    // Without a context the existing read is unchanged.
    expect((await read(QUIZ, ""))[0]).toBe(400)
    expect(await read(QUIZ, `draftPrompt=${QUIZ}`)).toEqual([200, "ok"])
  })
})
