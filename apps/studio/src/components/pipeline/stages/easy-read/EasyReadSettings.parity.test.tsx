// @vitest-environment node
/**
 * SPEC-0011 C2 (#1367): the mounted Easy Read prompt editor previews, saves,
 * versions and resets the prompt the Easy Read task actually executes.
 *
 * Test-only cross-tier bridge: the real EasyReadSettings, PromptViewer, Studio
 * API client and query hooks send through `fetch` to the real Hono prompt,
 * book-config and debug routes over a temporary books directory. Only Monaco
 * (a textarea), the Lingui macros and the floating save bar's UI are replaced;
 * the bar's registered `save` is the screen's own Save path.
 */
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import type { ReactNode } from "react"
import { createRequire } from "node:module"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

/**
 * The part of jsdom this test uses. jsdom ships no declarations and Studio has
 * no `@types/jsdom`, so the module is loaded through this typed boundary
 * instead of an untyped import.
 */
interface JsdomModule {
  JSDOM: new (html: string, options: { url: string; pretendToBeVisual: boolean }) => {
    window: Window & typeof globalThis
  }
}

// Node environment (server-side transform, so the API tier's file URLs stay
// file URLs) with a jsdom window installed before React and Testing Library load.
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
// Layout only: the resizable split measures panels, which this window does not lay out.
vi.mock("@/components/ui/resizable", () => ({
  ResizablePanelGroup: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  ResizablePanel: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  ResizableHandle: () => null,
}))
vi.mock("@/hooks/use-stage-settings-bar", () => ({
  useStageSettingsBar: (options: { save: () => Promise<void>; dirty: boolean }) => { bar.save = options.save; bar.dirty = options.dirty },
}))

// The API tier, resolved from its own package (test-only; production Studio code never imports it).
const { createPromptRoutes } = await import("../../../../../../api/src/routes/prompts")
const { createBookRoutes } = await import("../../../../../../api/src/routes/books")
const { createDebugRoutes } = await import("../../../../../../api/src/routes/debug")
const { createPresetRoutes } = await import("../../../../../../api/src/routes/presets")
const { errorHandler } = await import("../../../../../../api/src/middleware/error-handler")
const { createBookStorage, readModelChoices } = await import("../../../../../../api/node_modules/@adt/storage/dist/index.js")
const { act, cleanup, fireEvent, render, screen, waitFor } = await import("@testing-library/react")
const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query")
const { i18n } = await import("@lingui/core")
i18n.load("en", {})
i18n.activate("en")
const { EasyReadSettings } = await import("./EasyReadSettings")
const { TooltipProvider } = await import("@/components/ui/tooltip")
const { useUpdateBookConfig } = await import("@/hooks/use-book-config")
const { useTaskModels } = await import("@/components/app/screens/settings/taskModels/useTaskModels")

const label = "parity"
const TEMPLATE = (marker: string) => `{% chat role: "user" %}${marker}{% endchat %}`
let root: string, booksDir: string, promptsDir: string, configPath: string
let app: ReturnType<typeof createPromptRoutes>
let client: InstanceType<typeof QueryClient>
let sent: Array<{ method: string; path: string; search: URLSearchParams; body: unknown }>
/** Holds a matching request until released, to type while Save is in flight. */
let hold: { match: (method: string, pathname: string) => boolean; release: Promise<void> } | null
let fail: ((method: string, pathname: string) => boolean) | null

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

/** What the Easy Read task executes now, read straight from the API (no Studio code). */
async function executed() {
  const response = await app.request(`/books/${label}/prompts/easy_read?task=easy_read`)
  expect(response.status, await response.clone().text()).toBe(200)
  return response.json() as Promise<{ content: string; source: string; resolvedName: string; modelId: string | null; input: { model: { effective: string; promptModelId: string | null } } }>
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "adt-easy-read-editor-parity-"))
  booksDir = path.join(root, "books")
  promptsDir = path.join(root, "prompts")
  configPath = path.join(root, "config.yaml")
  fs.mkdirSync(booksDir)
  fs.mkdirSync(promptsDir)
  fs.writeFileSync(configPath, "default_model: ollama:default-model\nrole_types:\n  section_text: Main body text\nstructure_types:\n  paragraph: Paragraph\n")
  writePrompt("easy_read.liquid", "BASE")
  writePrompt("ollama_default_model/easy_read.liquid", "DEFAULT-VARIANT")
  // Composed on the prompt router (Studio resolves no `hono`); the fetch bridge strips the server's /api mount.
  app = createPromptRoutes(promptsDir, booksDir, configPath)
    .route("/", createBookRoutes(booksDir, undefined, configPath, undefined, undefined, promptsDir))
    .route("/", createDebugRoutes(booksDir, promptsDir, configPath))
    .route("/", createPresetRoutes(configPath, booksDir))
  app.onError(errorHandler)
  sent = []
  hold = null
  fail = null
  bar.save = null
  bar.dirty = false
  client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} })
  vi.stubGlobal("fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, "http://localhost")
    const method = init?.method ?? "GET"
    sent.push({ method, path: url.pathname, search: url.searchParams, body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined })
    if (hold?.match(method, url.pathname)) await hold.release
    if (fail?.(method, url.pathname)) return Response.json({ error: "Injected failure" }, { status: 500 })
    return app.request(url.pathname.replace(/^\/api/, "") + url.search, init)
  })
})
afterEach(() => { cleanup(); client.clear(); vi.unstubAllGlobals(); fs.rmSync(root, { recursive: true, force: true }) })

let configUpdater: ReturnType<typeof useUpdateBookConfig> | null = null
function ConfigUpdater() { configUpdater = useUpdateBookConfig(); return null }

let taskModels: ReturnType<typeof useTaskModels> | null = null
/** Settings → Models: the global task-model writer, as the app mounts it. */
function TaskModelsWriter() { taskModels = useTaskModels(); return null }

function tree(showEditor = true) {
  return <QueryClientProvider client={client}><TooltipProvider>
    {showEditor && <EasyReadSettings bookLabel={label} />}
    <ConfigUpdater />
    <TaskModelsWriter />
  </TooltipProvider></QueryClientProvider>
}
function mount() {
  return render(tree())
}
const editor = () => screen.findByLabelText("prompt editor") as Promise<HTMLTextAreaElement>
async function editorShows(content: string) {
  await waitFor(async () => expect((await editor()).value).toBe(content))
}
const promptReads = () => sent.filter((call) => call.method === "GET" && /\/prompts\/[^/]+$/.test(call.path))
const promptWrites = () => sent.filter((call) => call.method === "PUT" && /\/prompts\/[^/]+$/.test(call.path))
async function type(content: string) { fireEvent.change(await editor(), { target: { value: content } }) }
async function save() {
  await waitFor(() => expect(bar.save).not.toBeNull())
  await act(async () => { await bar.save!() })
}
/** The prompt name field (its placeholder is the default prompt). */
const promptNameInput = () => screen.getByPlaceholderText("easy_read") as HTMLInputElement
/** The toolbar model field: the one text input besides the prompt name. */
const modelInput = () => screen.getAllByRole("textbox").find((input) => input.tagName === "INPUT" && input !== promptNameInput()) as HTMLInputElement
async function chooseModel(model: string) {
  const input = modelInput()
  fireEvent.change(input, { target: { value: model } })
  fireEvent.keyDown(input, { key: "Enter" })
}
const bookConfigFile = () => fs.readFileSync(path.join(booksDir, label, "config.yaml"), "utf8")

describe("C2 Easy Read editor ↔ execution parity (mounted, real API)", () => {
  it("Translation-only with a different default: preview and Save target the inherited Translation variant the task runs", async () => {
    seedBook("translation:\n  model: ollama:trans-model\n")
    writePrompt("ollama_trans_model/easy_read.liquid", "TRANSLATION-VARIANT")
    const runs = await executed()
    expect(runs.input.model).toMatchObject({ effective: "ollama:trans-model", promptModelId: "ollama:trans-model" })

    mount()
    await editorShows(runs.content)
    expect(runs.content).toBe(TEMPLATE("TRANSLATION-VARIANT"))
    // The editor asked for the task's prompt, not a client-picked model.
    expect(promptReads().at(-1)!.search.get("task")).toBe("easy_read")
    expect(promptReads().at(-1)!.search.get("model")).toBeNull()

    await type(TEMPLATE("EDITED"))
    await save()
    expect(promptWrites()).toHaveLength(1)
    expect(promptWrites()[0].search.get("model")).toBe("ollama:trans-model")
    // What the task now executes is the saved edit; the base and the default variant are untouched.
    const after = await executed()
    expect(after).toMatchObject({ content: TEMPLATE("EDITED"), source: "book", resolvedName: "easy_read__ollama_trans_model" })
    expect(await (await app.request(`/books/${label}/prompts/easy_read`)).json()).toMatchObject({ content: TEMPLATE("BASE"), source: "global" })
    await editorShows(TEMPLATE("EDITED"))
  })

  it("a resolved fallback keeps the requested variant as the Save target: base text, Translation-model destination", async () => {
    seedBook("translation:\n  model: ollama:trans-model\n")
    const runs = await executed()
    // The task requests the Translation model; no such variant exists, so the base text resolves.
    expect(runs).toMatchObject({ resolvedName: "easy_read", modelId: null, content: TEMPLATE("BASE") })
    expect(runs.input.model.promptModelId).toBe("ollama:trans-model")

    mount()
    await editorShows(TEMPLATE("BASE"))
    await screen.findByText("Using fallback")
    await type(TEMPLATE("EDITED"))
    await save()
    expect(promptWrites().map((call) => call.search.get("model"))).toEqual(["ollama:trans-model"])
    expect(await executed()).toMatchObject({ content: TEMPLATE("EDITED"), source: "book", resolvedName: "easy_read__ollama_trans_model" })
    // The base prompt the fallback came from is unchanged for every other model.
    expect(await (await app.request(`/books/${label}/prompts/easy_read`)).json()).toMatchObject({ content: TEMPLATE("BASE"), source: "global" })
  })

  it("default only: the editor shows and saves the default model's variant; the placeholder names the model that runs", async () => {
    seedBook("")
    mount()
    await editorShows(TEMPLATE("DEFAULT-VARIANT"))
    expect(modelInput().placeholder).toBe("ollama:default-model")
    await type(TEMPLATE("EDITED"))
    await save()
    expect(promptWrites().map((call) => call.search.get("model"))).toEqual(["ollama:default-model"])
    expect(await executed()).toMatchObject({ content: TEMPLATE("EDITED"), resolvedName: "easy_read__ollama_default_model" })
  })

  it("Translation-only placeholder names the inherited model, not the default", async () => {
    seedBook("translation:\n  model: ollama:trans-model\n")
    writePrompt("ollama_trans_model/easy_read.liquid", "TRANSLATION-VARIANT")
    mount()
    await editorShows(TEMPLATE("TRANSLATION-VARIANT"))
    expect(modelInput().placeholder).toBe("ollama:trans-model")
  })

  it("a saved own override beats Translation and the default; an unsaved own model previews and saves its variant", async () => {
    seedBook("translation:\n  model: ollama:trans-model\neasy_read:\n  model: ollama:task-model\n")
    writePrompt("ollama_trans_model/easy_read.liquid", "TRANSLATION-VARIANT")
    writePrompt("easy_read__ollama_task_model.liquid", "TASK-VARIANT")
    writePrompt("easy_read__ollama_other_model.liquid", "OTHER-VARIANT")
    mount()
    await editorShows(TEMPLATE("TASK-VARIANT"))
    expect((await executed()).content).toBe(TEMPLATE("TASK-VARIANT"))

    await chooseModel("ollama:other-model")
    await editorShows(TEMPLATE("OTHER-VARIANT"))
    expect(promptReads().at(-1)!.search.get("draftModel")).toBe("ollama:other-model")
    // Unsaved: what runs is still the saved own model.
    expect((await executed()).content).toBe(TEMPLATE("TASK-VARIANT"))
    await type(TEMPLATE("EDITED"))
    await save()
    expect(promptWrites().map((call) => call.search.get("model"))).toEqual(["ollama:other-model"])
    expect(bookConfigFile()).toContain("model: ollama:other-model")
    expect(await executed()).toMatchObject({ content: TEMPLATE("EDITED"), resolvedName: "easy_read__ollama_other_model" })
    await editorShows(TEMPLATE("EDITED"))
  })

  it("unsaved blank-to-inherit previews and saves the inherited Translation variant, and Save removes the own model", async () => {
    seedBook("translation:\n  model: ollama:trans-model\neasy_read:\n  model: ollama:task-model\n")
    writePrompt("ollama_trans_model/easy_read.liquid", "TRANSLATION-VARIANT")
    writePrompt("easy_read__ollama_task_model.liquid", "TASK-VARIANT")
    mount()
    await editorShows(TEMPLATE("TASK-VARIANT"))
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Clear model" })) })
    await editorShows(TEMPLATE("TRANSLATION-VARIANT"))
    // Served by the read keyed on the empty model field (possibly cached from mount, before config loaded).
    expect(promptReads().some((call) => call.search.get("draftModel") === "")).toBe(true)
    expect(modelInput().placeholder).toBe("ollama:trans-model")
    // Preview only: the book is unchanged until Save.
    expect(bookConfigFile()).toContain("model: ollama:task-model")
    expect((await executed()).content).toBe(TEMPLATE("TASK-VARIANT"))

    await type(TEMPLATE("EDITED"))
    await save()
    expect(promptWrites().map((call) => call.search.get("model"))).toEqual(["ollama:trans-model"])
    expect(bookConfigFile()).not.toContain("task-model")
    expect(await executed()).toMatchObject({ content: TEMPLATE("EDITED"), source: "book", resolvedName: "easy_read__ollama_trans_model" })
  })

  it("an unsaved prompt name previews and saves that prompt under the task's effective model", async () => {
    seedBook("translation:\n  model: ollama:trans-model\n")
    writePrompt("ollama_trans_model/easy_read.liquid", "TRANSLATION-VARIANT")
    writePrompt("easy_read_plain.liquid", "PLAIN-BASE")
    writePrompt("ollama_trans_model/easy_read_plain.liquid", "PLAIN-TRANSLATION")
    mount()
    await editorShows(TEMPLATE("TRANSLATION-VARIANT"))
    fireEvent.change(promptNameInput(), { target: { value: "easy_read_plain" } })
    await editorShows(TEMPLATE("PLAIN-TRANSLATION"))
    expect(promptReads().at(-1)).toMatchObject({ path: `/api/books/${label}/prompts/easy_read_plain` })
    expect(promptReads().at(-1)!.search.get("draftPrompt")).toBe("easy_read_plain")
    await type(TEMPLATE("EDITED"))
    await save()
    expect(promptWrites().map((call) => [call.path, call.search.get("model")])).toEqual([[`/api/books/${label}/prompts/easy_read_plain`, "ollama:trans-model"]])
    const runs = await (await app.request(`/books/${label}/prompts/easy_read_plain?task=easy_read`)).json() as { content: string; resolvedName: string }
    expect(runs).toMatchObject({ content: TEMPLATE("EDITED"), resolvedName: "easy_read_plain__ollama_trans_model" })
  })

  it("a book config save elsewhere refreshes the task read: no outdated effective model after a Translation change", async () => {
    seedBook("translation:\n  model: ollama:trans-model\n")
    writePrompt("ollama_trans_model/easy_read.liquid", "TRANSLATION-VARIANT")
    mount()
    await editorShows(TEMPLATE("TRANSLATION-VARIANT"))
    await act(async () => { await configUpdater!.mutateAsync({ label, config: {} }) })
    await editorShows(TEMPLATE("DEFAULT-VARIANT"))
    expect(modelInput().placeholder).toBe("ollama:default-model")
  })

  it("Versions and Reset target the task's requested variant and refresh the task read", async () => {
    seedBook("translation:\n  model: ollama:trans-model\n")
    writePrompt("ollama_trans_model/easy_read.liquid", "TRANSLATION-VARIANT")
    mount()
    await editorShows(TEMPLATE("TRANSLATION-VARIANT"))
    await type(TEMPLATE("FIRST"))
    await save()
    await editorShows(TEMPLATE("FIRST"))
    await type(TEMPLATE("SECOND"))
    await save()
    await editorShows(TEMPLATE("SECOND"))

    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Versions" })) })
    await waitFor(() => expect(sent.some((call) => call.path.endsWith("/prompts/easy_read/versions"))).toBe(true))
    expect(sent.filter((call) => call.path.endsWith("/versions")).map((call) => call.search.get("model"))).toEqual(["ollama:trans-model"])

    const reset = sent.length
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Reset" })) })
    await editorShows(TEMPLATE("TRANSLATION-VARIANT"))
    expect(sent.slice(reset).filter((call) => call.method === "DELETE").map((call) => call.search.get("model"))).toEqual(["ollama:trans-model"])
    expect(await executed()).toMatchObject({ content: TEMPLATE("TRANSLATION-VARIANT"), source: "global" })
  })

  it("typing during Save stays an unsaved draft; a failed config Save keeps the draft dirty", async () => {
    seedBook("translation:\n  model: ollama:trans-model\n")
    writePrompt("ollama_trans_model/easy_read.liquid", "TRANSLATION-VARIANT")
    mount()
    await editorShows(TEMPLATE("TRANSLATION-VARIANT"))
    await type(TEMPLATE("SENT"))
    let release!: () => void
    hold = { match: (method, pathname) => method === "PUT" && pathname.endsWith("/config"), release: new Promise((resolve) => { release = resolve }) }
    await waitFor(() => expect(bar.save).not.toBeNull())
    let saving!: Promise<void>
    act(() => { saving = bar.save!() })
    await waitFor(() => expect(sent.some((call) => call.method === "PUT" && call.path.endsWith("/config"))).toBe(true))
    await type(TEMPLATE("SUCCESSOR"))
    release()
    await act(async () => { await saving })
    hold = null
    expect(await executed()).toMatchObject({ content: TEMPLATE("SENT") })
    await editorShows(TEMPLATE("SUCCESSOR"))
    await waitFor(() => expect(bar.dirty).toBe(true))

    fail = (method, pathname) => method === "PUT" && pathname.endsWith("/config")
    await waitFor(() => expect(bar.save).not.toBeNull())
    await act(async () => { await expect(bar.save!()).rejects.toThrow() })
    // The prompt write landed before the config write failed; the draft stays and is still dirty.
    await editorShows(TEMPLATE("SUCCESSOR"))
    expect(bar.dirty).toBe(true)
  })

  it("a global Translation change in Settings → Models refreshes the task read: the editor shows, saves and runs the new variant", async () => {
    fs.appendFileSync(configPath, "translation:\n  model: ollama:t1\n")
    seedBook("")
    writePrompt("ollama_t1/easy_read.liquid", "T1-VARIANT")
    writePrompt("ollama_t2/easy_read.liquid", "T2-VARIANT")
    const view = mount()
    await editorShows(TEMPLATE("T1-VARIANT"))
    expect(modelInput().placeholder).toBe("ollama:t1")

    // Leave the book, change the global Translation model through the real writer, come back.
    const shipped = fs.readFileSync(configPath, "utf8")
    view.rerender(tree(false))
    await waitFor(() => expect(taskModels).not.toBeNull())
    act(() => taskModels!.save({ changes: [{ id: "translation", model: "ollama:t2" }] }))
    await waitFor(() => expect(sent.some((call) => call.method === "PUT" && call.path === "/api/config/task-models")).toBe(true))
    await waitFor(() => expect(taskModels!.isSaving).toBe(false))
    // The choice is kept in the Settings overlay (SPEC-0011 S, G2); the shipped file is never written.
    expect(fs.readFileSync(configPath, "utf8")).toBe(shipped)
    expect(readModelChoices(booksDir).tasks?.translation.model).toMatchObject({ state: "user", value: "ollama:t2" })
    expect((await executed()).input.model).toMatchObject({ effective: "ollama:t2", promptModelId: "ollama:t2" })
    view.rerender(tree(true))

    await editorShows(TEMPLATE("T2-VARIANT"))
    expect(modelInput().placeholder).toBe("ollama:t2")
    await type(TEMPLATE("EDITED"))
    await save()
    expect(promptWrites().map((call) => call.search.get("model"))).toEqual(["ollama:t2"])
    expect(await executed()).toMatchObject({ content: TEMPLATE("EDITED"), source: "book", resolvedName: "easy_read__ollama_t2" })
  })
})
