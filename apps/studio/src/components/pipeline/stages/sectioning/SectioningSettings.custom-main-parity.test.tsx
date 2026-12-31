// @vitest-environment node
/**
 * SPEC-0011 C2/C3 (AC-4): a configured custom Sectioning main prompt
 * (`page_sectioning.prompt`) is the prompt the mounted Sectioning editor
 * previews, versions, resets and saves, for the model the stage runs it with.
 * Unsaved main drafts stay with the prompt they were typed for.
 *
 * Same test-only cross-tier bridge as SectioningSettings.parity.test.tsx: the
 * real SectioningSettings, PromptViewer, Studio API client and query hooks send
 * through `fetch` to the real Hono routes over a temporary books directory.
 * "Executed" is the stage's own resolution: buildPageSectioningConfig's prompt
 * name and model through the prompt engine it creates (no provider call).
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
const { loadBookConfig, buildPageSectioningConfig } = await import("../../../../../../api/node_modules/@adt/pipeline/dist/index.js")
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

const CUSTOM = "page_sectioning_custom"
const OTHER_CUSTOM = "page_sectioning_other"
const SOL = "openai:gpt-6.1-sol"
/** The main prompt the stage runs now (its configured name), as `executed` resolves it. */
function executedMain() {
  const { promptName } = buildPageSectioningConfig(loadBookConfig(label, booksDir, configPath))
  return { promptName, ...executed(promptName) }
}
function writeCustomPrompts(name: string) {
  writePrompt(`${name}.liquid`, `${name}:BASE`)
  writePrompt(`openai_gpt_6_1_sol/${name}.liquid`, `${name}:SOL`)
  writePrompt(`openai_gpt_6_luna/${name}.liquid`, `${name}:LUNA`)
  writePrompt(`openai_gpt_6_other/${name}.liquid`, `${name}:OTHER`)
}
async function configureMainPrompt(name: string, model = LUNA) {
  seedBook(`page_sectioning:\n  prompt: ${name}\n  model: ${model}\n`)
  await act(async () => { await client.invalidateQueries() })
}
async function chooseModel(model: string) {
  fireEvent.change(modelInput(), { target: { value: model } })
  fireEvent.keyDown(modelInput(), { key: "Enter" })
}
const promptRequests = () => sent.filter((call) => call.path.startsWith(`/api/books/${label}/prompts`))

describe("C2/C3 Sectioning configured custom main prompt ↔ execution parity (mounted, real API)", () => {
  it("an own task model: the configured prompt's variant is shown, saved, versioned and reset as the stage runs it", async () => {
    writeCustomPrompts(CUSTOM)
    seedBook(`page_sectioning:\n  prompt: ${CUSTOM}\n  model: ${LUNA}\n`)
    expect(executedMain()).toMatchObject({ promptName: CUSTOM, model: LUNA, content: TEMPLATE(`${CUSTOM}:LUNA`) })

    render(tree("sectioning-prompt"))
    await editorShows(TEMPLATE(`${CUSTOM}:LUNA`))
    expect(promptReads(CUSTOM).every((call) => call.search.get("task") === "page_sectioning")).toBe(true)
    expect(promptReads(MAIN)).toEqual([])

    await type(TEMPLATE("EDITED"))
    await save()
    expect(promptWrites()).toEqual([[CUSTOM, LUNA]])
    expect(executedMain()).toMatchObject({ promptName: CUSTOM, model: LUNA, content: TEMPLATE("EDITED") })
    // The built-in main prompt is untouched.
    expect(executed(MAIN).content).toBe(TEMPLATE(`${MAIN}:LUNA`))
    await editorShows(TEMPLATE("EDITED"))

    fireEvent.click(screen.getByRole("button", { name: /Versions/ }))
    await waitFor(() => expect(sent.filter((call) => call.method === "GET" && call.path === `/api/books/${label}/prompts/${CUSTOM}/versions`)
      .map((call) => call.search.get("model"))).toContain(LUNA))
    fireEvent.click(screen.getByRole("button", { name: /Reset/ }))
    await waitFor(() => expect(sent.filter((call) => call.method === "DELETE").map((call) => [call.path.split("/").at(-1), call.search.get("model")])).toEqual([[CUSTOM, LUNA]]))
    await editorShows(TEMPLATE(`${CUSTOM}:LUNA`))
    expect(executedMain().content).toBe(TEMPLATE(`${CUSTOM}:LUNA`))
  })

  it("an empty task field: the configured prompt's variant for the default model is shown and saved", async () => {
    writeCustomPrompts(CUSTOM)
    seedBook(`page_sectioning:\n  prompt: ${CUSTOM}\n`)
    expect(executedMain()).toMatchObject({ promptName: CUSTOM, model: SOL, content: TEMPLATE(`${CUSTOM}:SOL`) })
    render(tree("sectioning-prompt"))
    await editorShows(TEMPLATE(`${CUSTOM}:SOL`))
    expect(modelInput().value).toBe("")
    await type(TEMPLATE("EDITED"))
    await save()
    expect(promptWrites()).toEqual([[CUSTOM, SOL]])
    expect(executedMain()).toMatchObject({ promptName: CUSTOM, model: SOL, content: TEMPLATE("EDITED") })
  })

  it("an unsaved model choice: the configured prompt previews and saves the chosen model's variant", async () => {
    writeCustomPrompts(CUSTOM)
    seedBook(`page_sectioning:\n  prompt: ${CUSTOM}\n  model: ${LUNA}\n`)
    render(tree("sectioning-prompt"))
    await editorShows(TEMPLATE(`${CUSTOM}:LUNA`))
    await chooseModel(OTHER)
    await editorShows(TEMPLATE(`${CUSTOM}:OTHER`))
    await type(TEMPLATE("OTHER-EDITED"))
    await save()
    expect(promptWrites()).toEqual([[CUSTOM, OTHER]])
    expect(executedMain()).toMatchObject({ promptName: CUSTOM, model: OTHER, content: TEMPLATE("OTHER-EDITED") })
  })

  it("a configured prompt change keeps the unsaved draft with the prompt it was typed for, and never writes it to the new one", async () => {
    writeCustomPrompts(CUSTOM)
    writeCustomPrompts(OTHER_CUSTOM)
    seedBook(`page_sectioning:\n  prompt: ${CUSTOM}\n  model: ${LUNA}\n`)
    render(tree("sectioning-prompt"))
    await editorShows(TEMPLATE(`${CUSTOM}:LUNA`))
    await type(TEMPLATE("A-DRAFT"))

    await configureMainPrompt(OTHER_CUSTOM)
    await editorShows(TEMPLATE(`${OTHER_CUSTOM}:LUNA`))
    expect(bar.dirty).toBe(true)

    await save()
    expect(promptWrites()).toEqual([[CUSTOM, LUNA]])
    expect(executed(CUSTOM).content).toBe(TEMPLATE("A-DRAFT"))
    expect(executedMain()).toMatchObject({ promptName: OTHER_CUSTOM, content: TEMPLATE(`${OTHER_CUSTOM}:LUNA`) })
  })

  it("a configured prompt change to an already-read prompt with the same text and model shows that prompt unedited, and its own edit saves only to it", async () => {
    for (const name of [CUSTOM, OTHER_CUSTOM]) {
      writeCustomPrompts(name)
      writePrompt(`openai_gpt_6_luna/${name}.liquid`, "SHARED:LUNA")
    }
    seedBook(`page_sectioning:\n  prompt: ${CUSTOM}\n  model: ${LUNA}\n`)
    render(tree("sectioning-prompt"))
    await editorShows(TEMPLATE("SHARED:LUNA"))
    // Read B once so its read is cached, then come back to A and type there.
    await configureMainPrompt(OTHER_CUSTOM)
    await waitFor(() => expect(promptReads(OTHER_CUSTOM).length).toBeGreaterThan(0))
    await editorShows(TEMPLATE("SHARED:LUNA"))
    await configureMainPrompt(CUSTOM)
    await editorShows(TEMPLATE("SHARED:LUNA"))
    await type(TEMPLATE("A-DRAFT"))

    await configureMainPrompt(OTHER_CUSTOM)
    await editorShows(TEMPLATE("SHARED:LUNA"))
    await save()
    expect(promptWrites()).toEqual([[CUSTOM, LUNA]])
    await editorShows(TEMPLATE("SHARED:LUNA"))
    expect(bar.dirty).toBe(false)

    await type(TEMPLATE("B-EDIT"))
    await save()
    expect(promptWrites()).toEqual([[CUSTOM, LUNA], [OTHER_CUSTOM, LUNA]])
    expect(executed(OTHER_CUSTOM).content).toBe(TEMPLATE("B-EDIT"))
    expect(executed(CUSTOM).content).toBe(TEMPLATE("A-DRAFT"))
  })

  it("drafts for both configured prompts are both kept and each saved to its own prompt", async () => {
    writeCustomPrompts(CUSTOM)
    writeCustomPrompts(OTHER_CUSTOM)
    seedBook(`page_sectioning:\n  prompt: ${CUSTOM}\n  model: ${LUNA}\n`)
    render(tree("sectioning-prompt"))
    await editorShows(TEMPLATE(`${CUSTOM}:LUNA`))
    await type(TEMPLATE("A-DRAFT"))
    await configureMainPrompt(OTHER_CUSTOM)
    await editorShows(TEMPLATE(`${OTHER_CUSTOM}:LUNA`))
    await type(TEMPLATE("B-DRAFT"))
    // Back to the first prompt: its draft is still there.
    await configureMainPrompt(CUSTOM)
    await editorShows(TEMPLATE("A-DRAFT"))

    await save()
    expect(promptWrites()).toEqual([[CUSTOM, LUNA], [OTHER_CUSTOM, LUNA]])
    expect(executed(CUSTOM).content).toBe(TEMPLATE("A-DRAFT"))
    expect(executed(OTHER_CUSTOM).content).toBe(TEMPLATE("B-DRAFT"))
    expect(bar.dirty).toBe(false)
  })

  it("typing while Save is writing the draft keeps the newer text unsaved, and the next Save writes it", async () => {
    writeCustomPrompts(CUSTOM)
    seedBook(`page_sectioning:\n  prompt: ${CUSTOM}\n  model: ${LUNA}\n`)
    let release!: () => void
    const held = new Promise<void>((resolve) => { release = resolve })
    let holding = true
    const passThrough = globalThis.fetch
    vi.stubGlobal("fetch", async (input: string | URL | Request, init?: RequestInit) => {
      if (holding && init?.method === "PUT" && String(input).includes(`/prompts/${CUSTOM}`)) {
        holding = false
        await held
      }
      return passThrough(input, init)
    })
    render(tree("sectioning-prompt"))
    await editorShows(TEMPLATE(`${CUSTOM}:LUNA`))
    await type(TEMPLATE("FIRST"))
    await waitFor(() => expect(bar.save).not.toBeNull())
    let saving!: Promise<void>
    act(() => { saving = bar.save!() })
    await waitFor(() => expect(holding).toBe(false))
    await type(TEMPLATE("SUCCESSOR"))
    release()
    await act(async () => { await saving })

    expect(executedMain().content).toBe(TEMPLATE("FIRST"))
    await editorShows(TEMPLATE("SUCCESSOR"))
    expect(bar.dirty).toBe(true)
    await save()
    expect(executedMain().content).toBe(TEMPLATE("SUCCESSOR"))
  })

  it("a configured name the prompt routes reject is not requested and shows no prompt, and the stage cannot resolve it either", async () => {
    for (const name of ["page-sectioning", ""]) {
      seedBook(`page_sectioning:\n  prompt: "${name}"\n  model: ${LUNA}\n`)
      expect(() => executedMain()).toThrow()
      const view = render(tree("sectioning-prompt"))
      await waitFor(() => expect(screen.getByText("Prompt template not found.")).toBeTruthy())
      expect(screen.queryByLabelText("prompt editor")).toBeNull()
      expect(promptRequests()).toEqual([])
      view.unmount()
    }
  })
})
