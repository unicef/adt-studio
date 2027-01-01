// @vitest-environment node
/**
 * SPEC-0011 C2/C3 (#1367): the mounted Sectioning prompt editor and its shared
 * reviewer prompt (no model picker of its own) preview and save the variant
 * the Sectioning stage executes, for the effective task, default and
 * shared-reviewer models.
 *
 * Test-only cross-tier bridge, as in EasyReadSettings.parity.test.tsx: the real
 * SectioningSettings, PromptViewer, Studio API client and query hooks send
 * through `fetch` to the real Hono prompt, book-config and debug routes over a
 * temporary books directory. "Executed" is the stage's own resolution: the
 * Sectioning config the stage builds and the prompt engine it creates over the
 * book and prompts roots (no provider call).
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

// No run is active (the mode confirmation only reads `isRunning`).
vi.mock("@/hooks/use-book-run", () => ({ useBookRun: () => ({ isRunning: false }) }))

// The API tier and the stage's own resolution, from their packages (test-only).
const { createPromptRoutes } = await import("../../../../../../api/src/routes/prompts")
const { createBookRoutes } = await import("../../../../../../api/src/routes/books")
const { createDebugRoutes } = await import("../../../../../../api/src/routes/debug")
const { createPresetRoutes } = await import("../../../../../../api/src/routes/presets")
const { errorHandler } = await import("../../../../../../api/src/middleware/error-handler")
const { createBookStorage } = await import("../../../../../../api/node_modules/@adt/storage/dist/index.js")
const { loadBookConfig, buildPageSectioningConfig, sectioningPromptRequests } = await import("../../../../../../api/node_modules/@adt/pipeline/dist/index.js")
const { admitSectioningPrompts, familyRoot } = await import("../../../../../../api/src/services/page-sectioning-prompt-family")
const { createPromptEngine } = await import("../../../../../../api/node_modules/@adt/llm/dist/index.js")
const { act, cleanup, fireEvent, render, screen, waitFor } = await import("@testing-library/react")
const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query")
const { i18n } = await import("@lingui/core")
i18n.load("en", {})
i18n.activate("en")
const { SectioningSettings } = await import("./SectioningSettings")
const { TooltipProvider } = await import("@/components/ui/tooltip")

const label = "parity"
const LUNA = "openai:gpt-6-luna"
const OTHER = "openai:gpt-6-other"
/** DEFAULT_BASE_PROMPT_MODEL_ID: the model whose variant is the base prompt. */
const BASE_PROMPT_MODEL = "openai:gpt-5.4"
const TEMPLATE = (marker: string) => `{% chat role: "user" %}${marker}{% endchat %}`
const MAIN = "page_sectioning"
const REVIEWER = "page_sectioning_refinement"
let root: string, booksDir: string, promptsDir: string, configPath: string
let app: ReturnType<typeof createPromptRoutes>
let client: InstanceType<typeof QueryClient>
let sent: Array<{ method: string; path: string; search: URLSearchParams }>

function writePrompt(relative: string, marker: string) {
  const file = path.join(promptsDir, relative)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, TEMPLATE(marker))
}

function seedBook(bookConfig: string) {
  const db = createBookStorage(label, booksDir)
  db.putNodeData("metadata", "book", { language_code: "en" })
  fs.writeFileSync(path.join(db.bookDir!, "config.yaml"), `editing_language: en\noutput_languages: [en]\n${bookConfig}`)
  db.close()
}

/**
 * What the Sectioning stage executes for `name` now: the model of the config
 * the stage builds and the template its prompt engine resolves for that model
 * (stage-runner.ts: createPromptEngine([bookPrompts, promptsDir]) +
 * buildPageSectioningConfig(loadBookConfig(...)).modelId, shared by the
 * sectioning and refinement passes).
 */
function executed(name: string) {
  const config = loadBookConfig(label, booksDir, configPath)
  const { modelId } = buildPageSectioningConfig(config)
  const engine = createPromptEngine([path.join(booksDir, label, "prompts"), promptsDir], { basePromptModelId: config.base_prompt_model })
  const resolution = engine.resolvePrompt(name, { modelId })
  return { model: modelId, resolvedName: resolution.resolvedName, content: fs.readFileSync(resolution.filePath, "utf8") }
}

/**
 * SPEC-0011 D: what the Sectioning stage executes for a committed `page_sectioning` family: the
 * stage's own admission capture (apps/api/src/services/stage-runner.ts, runSectioningStep:
 * `admitSectioningPrompts(familyRoot(...), promptsDir, sectioningPromptRequests(...), base)` then
 * `createPromptEngine(capture)`), and the exact bytes that engine reads. Managed saves live in the
 * family store, so the book's legacy prompt files are not what runs.
 */
function stageExecuted(name: string) {
  const config = loadBookConfig(label, booksDir, configPath)
  const { modelId } = buildPageSectioningConfig(config)
  const { captured, admission } = admitSectioningPrompts(familyRoot(booksDir, label), promptsDir, sectioningPromptRequests(config, "en", false), config.base_prompt_model)
  // A committed family: this check admits without migrating (nothing is written).
  expect(admission.kind).toBe("committed")
  const resolution = createPromptEngine(captured.capture).resolvePrompt(name, { modelId })
  return { model: modelId, resolvedName: resolution.resolvedName, content: captured.capture.files.get(resolution.filePath) }
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "adt-sectioning-editor-parity-"))
  booksDir = path.join(root, "books")
  promptsDir = path.join(root, "prompts")
  configPath = path.join(root, "config.yaml")
  fs.mkdirSync(booksDir)
  fs.mkdirSync(promptsDir)
  // No default_model: the built-in default (Sol) runs, as shipped.
  fs.writeFileSync(configPath, "role_types:\n  section_text: Main body text\nstructure_types:\n  paragraph: Paragraph\nsection_types:\n  content: Content\n")
  for (const name of [MAIN, REVIEWER]) {
    writePrompt(`${name}.liquid`, `${name}:BASE`)
    writePrompt(`openai_gpt_6_1_sol/${name}.liquid`, `${name}:SOL`)
    writePrompt(`openai_gpt_6_luna/${name}.liquid`, `${name}:LUNA`)
    writePrompt(`openai_gpt_6_other/${name}.liquid`, `${name}:OTHER`)
  }
  app = createPromptRoutes(promptsDir, booksDir, configPath)
    .route("/", createBookRoutes(booksDir, undefined, configPath, undefined, undefined, promptsDir))
    .route("/", createDebugRoutes(booksDir, promptsDir, configPath))
    .route("/", createPresetRoutes(configPath, booksDir))
  app.onError(errorHandler)
  sent = []
  bar.save = null
  bar.dirty = false
  client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} })
  vi.stubGlobal("fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, "http://localhost")
    sent.push({ method: init?.method ?? "GET", path: url.pathname, search: url.searchParams })
    return app.request(url.pathname.replace(/^\/api/, "") + url.search, init)
  })
})
afterEach(() => { cleanup(); client.clear(); vi.unstubAllGlobals(); fs.rmSync(root, { recursive: true, force: true }) })

type Tab = "sectioning-prompt" | "refinement-prompt"
function tree(tab: Tab) {
  return <QueryClientProvider client={client}><TooltipProvider>
    <SectioningSettings bookLabel={label} tab={tab} />
  </TooltipProvider></QueryClientProvider>
}
const editor = () => screen.findByLabelText("prompt editor") as Promise<HTMLTextAreaElement>
async function editorShows(content: string) {
  await waitFor(async () => expect((await editor()).value).toBe(content))
}
const promptReads = (name: string) => sent.filter((call) => call.method === "GET" && call.path === `/api/books/${label}/prompts/${name}`)
const promptWrites = () => sent.filter((call) => call.method === "PUT" && /\/prompts\/[^/]+$/.test(call.path))
  .map((call) => [call.path.split("/").at(-1), call.search.get("model")])
async function type(content: string) { fireEvent.change(await editor(), { target: { value: content } }) }
async function save() {
  await waitFor(() => expect(bar.save).not.toBeNull())
  await act(async () => { await bar.save!() })
}
const modelInput = () => screen.getAllByRole("textbox").find((input) => input.tagName === "INPUT") as HTMLInputElement
const bookConfigFile = () => fs.readFileSync(path.join(booksDir, label, "config.yaml"), "utf8")

describe("C2/C3 Sectioning editor and shared reviewer ↔ execution parity (mounted, real API)", () => {
  it("S3: a task model unlike the default — the reviewer without a picker previews and saves the task model's variant the stage runs", async () => {
    seedBook(`page_sectioning:\n  model: ${LUNA}\n`)
    expect(executed(REVIEWER)).toMatchObject({ model: LUNA, content: TEMPLATE(`${REVIEWER}:LUNA`) })

    const view = render(tree("sectioning-prompt"))
    await editorShows(executed(MAIN).content)
    view.rerender(tree("refinement-prompt"))
    await editorShows(executed(REVIEWER).content)
    expect(promptReads(REVIEWER).at(-1)!.search.get("task")).toBe("page_sectioning")

    await type(TEMPLATE("REVIEWER-EDITED"))
    await save()
    expect(promptWrites()).toEqual([[REVIEWER, LUNA]])
    expect(executed(REVIEWER)).toMatchObject({ model: LUNA, content: TEMPLATE("REVIEWER-EDITED") })
    // The base and the default's variant every other model runs are untouched.
    expect(fs.readFileSync(path.join(promptsDir, `${REVIEWER}.liquid`), "utf8")).toBe(TEMPLATE(`${REVIEWER}:BASE`))
    await editorShows(TEMPLATE("REVIEWER-EDITED"))
  })

  it("S6: an empty task field with a different default — both prompts preview and save the default model's variant the stage runs", async () => {
    fs.appendFileSync(configPath, `default_model: ${LUNA}\n`)
    seedBook("")
    expect(executed(MAIN)).toMatchObject({ model: LUNA, content: TEMPLATE(`${MAIN}:LUNA`) })

    const view = render(tree("sectioning-prompt"))
    await editorShows(executed(MAIN).content)
    expect(modelInput().value).toBe("")
    expect(modelInput().placeholder).toBe(LUNA)
    await type(TEMPLATE("MAIN-EDITED"))
    view.rerender(tree("refinement-prompt"))
    await editorShows(executed(REVIEWER).content)
    await type(TEMPLATE("REVIEWER-EDITED"))
    await save()

    expect(promptWrites()).toEqual([[MAIN, LUNA], [REVIEWER, LUNA]])
    expect(stageExecuted(MAIN)).toMatchObject({ model: LUNA, content: TEMPLATE("MAIN-EDITED") })
    expect(executed(REVIEWER)).toMatchObject({ model: LUNA, content: TEMPLATE("REVIEWER-EDITED") })
    expect(bookConfigFile()).not.toContain("model:")
  })

  it("an unsaved Sectioning model is the shared reviewer's model too: both previews and Save targets follow it", async () => {
    seedBook("")
    const view = render(tree("sectioning-prompt"))
    await editorShows(executed(MAIN).content)
    expect(executed(MAIN).content).toBe(TEMPLATE(`${MAIN}:SOL`))
    fireEvent.change(modelInput(), { target: { value: OTHER } })
    fireEvent.keyDown(modelInput(), { key: "Enter" })
    await editorShows(TEMPLATE(`${MAIN}:OTHER`))

    view.rerender(tree("refinement-prompt"))
    await editorShows(TEMPLATE(`${REVIEWER}:OTHER`))
    // Preview only: the stage still runs the saved (default) model.
    expect(executed(REVIEWER).content).toBe(TEMPLATE(`${REVIEWER}:SOL`))
    await type(TEMPLATE("REVIEWER-EDITED"))
    await save()

    expect(promptWrites()).toEqual([[REVIEWER, OTHER]])
    expect(bookConfigFile()).toContain(`model: ${OTHER}`)
    expect(executed(REVIEWER)).toMatchObject({ model: OTHER, content: TEMPLATE("REVIEWER-EDITED") })
  })

  it("R1: a reviewer draft typed before a Sectioning model change stays visible and saves to the model that runs", async () => {
    seedBook(`page_sectioning:\n  model: ${LUNA}\n`)
    const view = render(tree("refinement-prompt"))
    await editorShows(TEMPLATE(`${REVIEWER}:LUNA`))
    await type(TEMPLATE("REVIEWER-EDITED"))

    view.rerender(tree("sectioning-prompt"))
    await editorShows(TEMPLATE(`${MAIN}:LUNA`))
    fireEvent.change(modelInput(), { target: { value: OTHER } })
    fireEvent.keyDown(modelInput(), { key: "Enter" })
    await editorShows(TEMPLATE(`${MAIN}:OTHER`))

    view.rerender(tree("refinement-prompt"))
    // Not hidden: the unsaved text follows the reviewer to the model it now runs with.
    await editorShows(TEMPLATE("REVIEWER-EDITED"))
    await save()
    expect(promptWrites()).toEqual([[REVIEWER, OTHER]])
    expect(bookConfigFile()).toContain(`model: ${OTHER}`)
    expect(executed(REVIEWER)).toMatchObject({ model: OTHER, content: TEMPLATE("REVIEWER-EDITED") })
    // Nothing was written to the variant that no longer runs.
    expect(fs.existsSync(path.join(booksDir, label, "prompts", `${REVIEWER}__openai_gpt_6_luna.liquid`))).toBe(false)
    await editorShows(TEMPLATE("REVIEWER-EDITED"))
  })

  it("R1: Save from the Sectioning tab after a model change writes a pending reviewer draft to the model that runs", async () => {
    seedBook(`page_sectioning:\n  model: ${LUNA}\n`)
    const view = render(tree("refinement-prompt"))
    await editorShows(TEMPLATE(`${REVIEWER}:LUNA`))
    await type(TEMPLATE("REVIEWER-EDITED"))
    view.rerender(tree("sectioning-prompt"))
    await editorShows(TEMPLATE(`${MAIN}:LUNA`))
    fireEvent.change(modelInput(), { target: { value: OTHER } })
    fireEvent.keyDown(modelInput(), { key: "Enter" })
    await editorShows(TEMPLATE(`${MAIN}:OTHER`))
    await save()
    expect(promptWrites()).toEqual([[REVIEWER, OTHER]])
    expect(executed(REVIEWER)).toMatchObject({ model: OTHER, content: TEMPLATE("REVIEWER-EDITED") })
  })

  it("F1: Save from the Sectioning tab after switching to the base prompt model writes the base reviewer, not the old variant", async () => {
    seedBook(`page_sectioning:\n  model: ${LUNA}\n`)
    const view = render(tree("refinement-prompt"))
    await editorShows(TEMPLATE(`${REVIEWER}:LUNA`))
    await type(TEMPLATE("REVIEWER-EDITED"))
    view.rerender(tree("sectioning-prompt"))
    await editorShows(TEMPLATE(`${MAIN}:LUNA`))
    // The built-in base prompt model: its variant is the base prompt itself (target null).
    fireEvent.change(modelInput(), { target: { value: BASE_PROMPT_MODEL } })
    fireEvent.keyDown(modelInput(), { key: "Enter" })
    await editorShows(TEMPLATE(`${MAIN}:BASE`))
    await save()
    expect(promptWrites()).toEqual([[REVIEWER, null]])
    expect(bookConfigFile()).toContain(`model: ${BASE_PROMPT_MODEL}`)
    expect(executed(REVIEWER)).toMatchObject({ model: BASE_PROMPT_MODEL, content: TEMPLATE("REVIEWER-EDITED") })
    expect(fs.existsSync(path.join(booksDir, label, "prompts", `${REVIEWER}__openai_gpt_6_luna.liquid`))).toBe(false)
  })

  it("R1 guard: the Sectioning prompt's own draft still asks before a model change discards it", async () => {
    seedBook(`page_sectioning:\n  model: ${LUNA}\n`)
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false)
    render(tree("sectioning-prompt"))
    await editorShows(TEMPLATE(`${MAIN}:LUNA`))
    await type(TEMPLATE("MAIN-EDITED"))
    fireEvent.change(modelInput(), { target: { value: OTHER } })
    fireEvent.keyDown(modelInput(), { key: "Enter" })
    expect(confirm).toHaveBeenCalledTimes(1)
    // Declined: the model and the draft are kept.
    expect(modelInput().value).toBe(LUNA)
    await editorShows(TEMPLATE("MAIN-EDITED"))
    confirm.mockRestore()
  })

  it("a reviewer fallback keeps the task model's variant as Save, Versions and Reset target", async () => {
    seedBook(`page_sectioning:\n  model: ${LUNA}\n`)
    fs.rmSync(path.join(promptsDir, "openai_gpt_6_luna", `${REVIEWER}.liquid`))
    expect(executed(REVIEWER)).toMatchObject({ model: LUNA, content: TEMPLATE(`${REVIEWER}:BASE`) })

    render(tree("refinement-prompt"))
    await editorShows(TEMPLATE(`${REVIEWER}:BASE`))
    // The reviewer has no model toolbar (so no fallback badge); the read itself
    // reports the base text and the Sectioning model's variant as the target.
    const read = await (await app.request(`/books/${label}/prompts/${REVIEWER}?task=page_sectioning`)).json() as { resolvedName: string; input: { model: { promptModelId: string | null } } }
    expect(read).toMatchObject({ resolvedName: REVIEWER, input: { model: { promptModelId: LUNA } } })
    await type(TEMPLATE("FIRST"))
    await save()
    await editorShows(TEMPLATE("FIRST"))
    await type(TEMPLATE("SECOND"))
    await save()
    await editorShows(TEMPLATE("SECOND"))
    expect(promptWrites()).toEqual([[REVIEWER, LUNA], [REVIEWER, LUNA]])
    expect(executed(REVIEWER).content).toBe(TEMPLATE("SECOND"))

    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Versions" })) })
    await waitFor(() => expect(sent.some((call) => call.path.endsWith(`/prompts/${REVIEWER}/versions`))).toBe(true))
    expect(sent.filter((call) => call.path.endsWith("/versions")).map((call) => call.search.get("model"))).toEqual([LUNA])

    const reset = sent.length
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Reset" })) })
    await editorShows(TEMPLATE(`${REVIEWER}:BASE`))
    expect(sent.slice(reset).filter((call) => call.method === "DELETE").map((call) => call.search.get("model"))).toEqual([LUNA])
    expect(executed(REVIEWER).content).toBe(TEMPLATE(`${REVIEWER}:BASE`))
  })

  it("a Sectioning task read serves only the prompts Sectioning owns, and other tasks stay unsupported", async () => {
    seedBook("")
    writePrompt("easy_read.liquid", "EASY")
    writePrompt("html_edit_verify.liquid", "VERIFY")
    const status = async (query: string) => (await app.request(`/books/${label}/prompts/${query}`)).status
    expect(await status("html_edit_verify?task=page_sectioning")).toBe(200)
    expect(await status("easy_read?task=page_sectioning")).toBe(400)
    expect(await status(`${MAIN}?task=book_summary`)).toBe(400)
    // A prompt the other task does render: rejected by the task guard itself, not by the name check.
    writePrompt("book_summary.liquid", "SUMMARY")
    expect(await status("book_summary?task=book_summary")).toBe(400)
    // Sectioning has no prompt name field: a draft prompt name never renames what runs.
    expect(await status(`${REVIEWER}?task=page_sectioning&draftModel=&draftPrompt=${REVIEWER}`)).toBe(200)
    expect(await status(`${REVIEWER}?task=page_sectioning&draftPrompt=${MAIN}`)).toBe(400)
  })

  it("a configured custom Sectioning prompt is the main prompt the editor reads for the task model; the reviewer still follows it", async () => {
    writePrompt("openai_gpt_6_luna/page_sectioning_custom.liquid", "page_sectioning_custom:LUNA")
    seedBook(`page_sectioning:\n  prompt: page_sectioning_custom\n  model: ${LUNA}\n`)
    const view = render(tree("sectioning-prompt"))
    await editorShows(executed("page_sectioning_custom").content)
    expect(executed("page_sectioning_custom").content).toBe(TEMPLATE("page_sectioning_custom:LUNA"))
    expect(promptReads("page_sectioning_custom").every((call) => call.search.get("task") === "page_sectioning")).toBe(true)
    expect(promptReads(MAIN)).toEqual([])
    view.rerender(tree("refinement-prompt"))
    await editorShows(executed(REVIEWER).content)
    expect(executed(REVIEWER).content).toBe(TEMPLATE(`${REVIEWER}:LUNA`))
  })
})
