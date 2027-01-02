// @vitest-environment node
/**
 * SPEC-0011 D (durable prompt saves), the Sectioning main-prompt client: the
 * book `page_sectioning` family's Save, Reset and Restore send the revision the
 * draft was loaded with (`expectedRevision`), and a refused write (428 missing,
 * 409 conflict) keeps the draft and its dirty state. Other families send no
 * revision and keep their existing behaviour.
 *
 * The real SectioningSettings, PromptViewer, PromptVersionHistory, Studio API
 * client and query hooks send through `fetch` to the real Hono prompt routes
 * over a temporary books directory. The wire is the actual server's (SPEC-0011
 * D): reads of the book `page_sectioning` family carry its opaque `revision`,
 * and writes without `expectedRevision` are refused with 428, or with 409 when
 * it is not the current revision. The recorder in front of the routes only
 * records writes and the revisions the server answered with; the one switch it
 * has strips `revision` from reads, to play a server from before the capability.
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
// The review dialog's focus and dismiss layers dispatch DOM events into jsdom: use jsdom's event classes, not Node's.
for (const key of ["Event", "CustomEvent"]) install(key, Reflect.get(dom.window, key))

const bar = vi.hoisted(() => ({ save: null as null | (() => Promise<void>), dirty: false }))
const toasts = vi.hoisted(() => ({ error: [] as string[], success: [] as string[] }))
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
vi.mock("@/components/ui/sonner", () => ({
  toast: { success: (message: string) => { toasts.success.push(message) }, error: (message: string) => { toasts.error.push(message) } },
}))
vi.mock("@/hooks/use-stage-settings-bar", () => ({
  useStageSettingsBar: (options: { save: () => Promise<void>; dirty: boolean }) => {
    bar.save = options.save
    bar.dirty = options.dirty
    return { content: null, busy: false }
  },
}))
vi.mock("@/hooks/use-book-run", () => ({ useBookRun: () => ({ isRunning: false }) }))

const { createPromptRoutes } = await import("../../../../../../api/src/routes/prompts")
const { createBookRoutes } = await import("../../../../../../api/src/routes/books")
const { createDebugRoutes } = await import("../../../../../../api/src/routes/debug")
const { createPresetRoutes } = await import("../../../../../../api/src/routes/presets")
const { errorHandler } = await import("../../../../../../api/src/middleware/error-handler")
const { createBookStorage } = await import("../../../../../../api/node_modules/@adt/storage/dist/index.js")
const { act, cleanup, fireEvent, render, screen, waitFor, within } = await import("@testing-library/react")
const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query")
const { i18n } = await import("@lingui/core")
i18n.load("en", {})
i18n.activate("en")
const { SectioningSettings } = await import("./SectioningSettings")
const { TooltipProvider } = await import("@/components/ui/tooltip")
const { ApiError } = await import("@/api/client")
const { PromptWriteNotSettledError } = await import("@/components/pipeline/components/PromptViewer/promptDraftSave")
const { PromptFamilyReadMetadata, PromptFamilyWriteSuccessMetadata } = await import("@adt/types")
const { familyContext, familyRoot } = await import("../../../../../../api/src/services/page-sectioning-prompt-family")
const { materializeBookPromptFamily } = await import("../../../../../../api/node_modules/@adt/storage/dist/book-prompt-family.js")

const label = "revision"
const LUNA = "openai:gpt-6-luna"
const OTHER = "openai:gpt-6-other"
const TEMPLATE = (marker: string) => `{% chat role: "user" %}${marker}{% endchat %}`
const MAIN = "page_sectioning"
const REVIEWER = "page_sectioning_refinement"
const CUSTOM = "page_sectioning_custom"
const MAIN_PATH = `/books/${label}/prompts/${MAIN}`
/** The actual server's refusal messages (apps/api/src/routes/prompts.ts), shown as sent. */
const CONFLICT = "The prompt changed since it was loaded. Nothing was saved."
const REQUIRED = "Reload the prompt before saving: a loaded revision is required."
let root: string, booksDir: string, promptsDir: string, configPath: string
let app: ReturnType<typeof createPromptRoutes>
let client: InstanceType<typeof QueryClient>

interface Write { method: string; name: string; model: string | null; body: Record<string, unknown> | null; status: number }
let writes: Write[]
/** Recorder switch: serve `page_sectioning` reads without their revision (a read from a server before the capability). */
let readsWithoutRevision: boolean

function writePrompt(relative: string, marker: string) {
  const file = path.join(promptsDir, relative)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, TEMPLATE(marker))
}
function writeFamily(name: string) {
  writePrompt(`${name}.liquid`, `${name}:BASE`)
  writePrompt(`openai_gpt_6_1_sol/${name}.liquid`, `${name}:SOL`)
  writePrompt(`openai_gpt_6_luna/${name}.liquid`, `${name}:LUNA`)
  writePrompt(`openai_gpt_6_other/${name}.liquid`, `${name}:OTHER`)
}
function seedBook(bookConfig: string) {
  const db = createBookStorage(label, booksDir)
  db.putNodeData("metadata", "book", { language_code: "en" })
  fs.writeFileSync(path.join(db.bookDir!, "config.yaml"), `editing_language: en\noutput_languages: [en]\n${bookConfig}`)
  db.close()
}

/** Every revision the server answered for the book `page_sectioning` state of a model showing `content`, in order. */
let observed: Map<string, string[]>
type Shown = { content?: string; revision?: string; current?: Shown; details?: { current?: Shown } }
function observe(model: string, body: Shown | null) {
  for (const view of [body, body?.current, body?.details?.current]) {
    if (!view || typeof view.content !== "string" || typeof view.revision !== "string") continue
    const key = `${model}\n${view.content}`
    const seen = observed.get(key) ?? []
    if (seen.at(-1) !== view.revision) observed.set(key, [...seen, view.revision])
  }
}
/** The server's revision of the latest observed state of `model` showing `content` (opaque; never derived). */
function revisionOf(model: string, content: string): string {
  const revision = observed.get(`${model}\n${content}`)?.at(-1)
  expect(revision, `a revision observed for ${model} showing ${content}`).toBeDefined()
  return revision!
}
async function stored(model: string) {
  const response = await app.request(`${MAIN_PATH}?model=${encodeURIComponent(model)}`)
  const body = await response.json() as { content: string; source?: string; revision?: string }
  observe(model, body)
  return body
}
async function currentRevision(model: string) { return (await stored(model)).revision! }
/** Another client's accepted write: it loads the current revision and saves on it. */
async function otherClientSaves(content: string, model = LUNA) {
  const expectedRevision = await currentRevision(model)
  const response = await app.request(`${MAIN_PATH}?model=${encodeURIComponent(model)}`, { method: "PUT", body: JSON.stringify({ content, expectedRevision }), headers: { "Content-Type": "application/json" } })
  expect(response.status).toBe(200)
  observe(model, await response.json() as Shown)
}

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } })

/** Records writes and the revisions answered, and passes every request to the actual routes unchanged. */
async function recorder(routePath: string, search: string, init: RequestInit | undefined): Promise<Response> {
  const method = init?.method ?? "GET"
  const url = new URL(routePath + search, "http://localhost")
  const match = /^\/books\/[^/]+\/prompts\/([A-Za-z0-9_]+)(\/versions\/[^/]+\/current)?$/.exec(url.pathname)
  const name = match?.[1]
  const body = typeof init?.body === "string" && init.body.length > 0 ? JSON.parse(init.body) as Record<string, unknown> : null
  const record = match && method !== "GET" ? { method, name: name!, model: url.searchParams.get("model"), body, status: 0 } : null
  if (record) writes.push(record)
  const response: Response = await app.request(routePath + search, init)
  if (record) record.status = response.status
  if (name !== MAIN) return response
  const answered = await response.clone().json().catch(() => null) as (Shown & { input?: { model: { promptModelId: string | null } }; modelId?: string | null }) | null
  const model = url.searchParams.get("model") ?? answered?.input?.model.promptModelId ?? answered?.modelId ?? ""
  observe(model, answered)
  if (readsWithoutRevision && method === "GET" && response.ok && answered) {
    const { revision: _withheld, ...read } = answered
    return json(200, read)
  }
  return response
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "adt-sectioning-revision-"))
  booksDir = path.join(root, "books")
  promptsDir = path.join(root, "prompts")
  configPath = path.join(root, "config.yaml")
  fs.mkdirSync(booksDir)
  fs.mkdirSync(promptsDir)
  fs.writeFileSync(configPath, "role_types:\n  section_text: Main body text\nstructure_types:\n  paragraph: Paragraph\nsection_types:\n  content: Content\n")
  for (const name of [MAIN, REVIEWER, CUSTOM]) writeFamily(name)
  app = createPromptRoutes(promptsDir, booksDir, configPath)
    .route("/", createBookRoutes(booksDir, undefined, configPath, undefined, undefined, promptsDir))
    .route("/", createDebugRoutes(booksDir, promptsDir, configPath))
    .route("/", createPresetRoutes(configPath, booksDir))
  app.onError(errorHandler)
  writes = []
  readsWithoutRevision = false
  observed = new Map()
  toasts.error = []
  toasts.success = []
  bar.save = null
  bar.dirty = false
  client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} })
  vi.stubGlobal("confirm", () => true)
  window.confirm = () => true
  vi.stubGlobal("fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, "http://localhost")
    return recorder(url.pathname.replace(/^\/api/, ""), url.search, init)
  })
  seedBook(`page_sectioning:\n  model: ${LUNA}\n`)
})
afterEach(() => { cleanup(); client.clear(); vi.unstubAllGlobals(); fs.rmSync(root, { recursive: true, force: true }) })

function tree() {
  return <QueryClientProvider client={client}><TooltipProvider>
    <SectioningSettings bookLabel={label} tab="sectioning-prompt" />
  </TooltipProvider></QueryClientProvider>
}
const editor = () => screen.findByLabelText("prompt editor") as Promise<HTMLTextAreaElement>
async function editorShows(content: string) {
  await waitFor(async () => expect((await editor()).value).toBe(content))
}
async function type(content: string) { fireEvent.change(await editor(), { target: { value: content } }) }
async function save() {
  await waitFor(() => expect(bar.save).not.toBeNull())
  await act(async () => { await bar.save!() })
}
/** Save, returning what it was refused with (null when it succeeded). */
async function saveRefusal() {
  await waitFor(() => expect(bar.save).not.toBeNull())
  let refusal: unknown = null
  await act(async () => { await bar.save!().catch((error: unknown) => { refusal = error }) })
  return refusal as InstanceType<typeof ApiError> | null
}
async function configureMainPrompt(name: string) {
  seedBook(`page_sectioning:\n  prompt: ${name}\n  model: ${LUNA}\n`)
  await act(async () => { await client.invalidateQueries() })
}
const modelInput = () => screen.getAllByRole("textbox").find((input) => input.tagName === "INPUT") as HTMLInputElement
async function chooseModel(model: string) {
  fireEvent.change(modelInput(), { target: { value: model } })
  fireEvent.keyDown(modelInput(), { key: "Enter" })
}
/** Holds the next fetch `matches` accepts until `release` is called. */
function holdNext(matches: (url: string, init?: RequestInit) => boolean) {
  let release!: () => void
  const held = new Promise<void>((resolve) => { release = resolve })
  const state = { holding: true, release: () => release() }
  const passThrough = globalThis.fetch
  vi.stubGlobal("fetch", async (input: string | URL | Request, init?: RequestInit) => {
    if (state.holding && matches(String(input), init)) {
      state.holding = false
      await held
    }
    return passThrough(input, init)
  })
  return state
}
const mainWrites = () => writes.filter((write) => write.name === MAIN)

describe("SPEC-0011 D Sectioning main prompt revision (mounted, the actual routes)", () => {
  it("Save sends the revision the draft was loaded with, and the next Save the revision that Save returned", async () => {
    const loaded = await currentRevision(LUNA)
    render(tree())
    await editorShows(TEMPLATE(`${MAIN}:LUNA`))
    await type(TEMPLATE("FIRST"))
    expect(await saveRefusal()).toBeNull()
    expect(mainWrites()).toEqual([{ method: "PUT", name: MAIN, model: LUNA, body: { content: TEMPLATE("FIRST"), expectedRevision: loaded }, status: 200 }])
    expect((await stored(LUNA)).content).toBe(TEMPLATE("FIRST"))
    expect(bar.dirty).toBe(false)

    await editorShows(TEMPLATE("FIRST"))
    await type(TEMPLATE("SECOND"))
    expect(await saveRefusal()).toBeNull()
    expect(mainWrites().at(-1)).toMatchObject({ body: { content: TEMPLATE("SECOND"), expectedRevision: revisionOf(LUNA, TEMPLATE("FIRST")) }, status: 200 })
    expect((await stored(LUNA)).content).toBe(TEMPLATE("SECOND"))
  })

  it("another client's save: Save is refused with 409, the other text stays, the draft stays dirty, and a refetch does not make it writable", async () => {
    const loaded = await currentRevision(LUNA)
    render(tree())
    await editorShows(TEMPLATE(`${MAIN}:LUNA`))
    await otherClientSaves(TEMPLATE("THEIRS"))
    await type(TEMPLATE("MINE"))

    const refusal = await saveRefusal()
    expect(refusal).toBeInstanceOf(ApiError)
    expect(refusal).toMatchObject({ status: 409, code: "PROMPT_CONFLICT" })
    expect(mainWrites()).toEqual([{ method: "PUT", name: MAIN, model: LUNA, body: { content: TEMPLATE("MINE"), expectedRevision: loaded }, status: 409 }])
    expect((await stored(LUNA)).content).toBe(TEMPLATE("THEIRS"))
    await editorShows(TEMPLATE("MINE"))
    expect(bar.dirty).toBe(true)
    // The refusal is shown with the server's message, and nothing reports success.
    expect(toasts.error).toEqual([CONFLICT])
    expect(toasts.success).toEqual([])

    // The editor refetches and now holds the other client's revision; the draft
    // keeps the revision it was typed on, so it stays refused, even after more typing.
    await act(async () => { await client.invalidateQueries() })
    await editorShows(TEMPLATE("MINE"))
    await type(TEMPLATE("MINE, MORE"))
    expect(await saveRefusal()).toMatchObject({ status: 409 })
    expect(mainWrites().at(-1)).toMatchObject({ body: { content: TEMPLATE("MINE, MORE"), expectedRevision: loaded }, status: 409 })
    expect((await stored(LUNA)).content).toBe(TEMPLATE("THEIRS"))
    await editorShows(TEMPLATE("MINE, MORE"))
    expect(bar.dirty).toBe(true)
    expect(toasts.error).toEqual([CONFLICT, CONFLICT])
    expect(toasts.success).toEqual([])
  })

  it("a draft loaded without a revision: Save is refused with 428 and the draft stays dirty", async () => {
    readsWithoutRevision = true
    render(tree())
    await editorShows(TEMPLATE(`${MAIN}:LUNA`))
    await type(TEMPLATE("MINE"))
    expect(await saveRefusal()).toMatchObject({ status: 428, code: "PROMPT_REVISION_REQUIRED" })
    expect(mainWrites()).toEqual([{ method: "PUT", name: MAIN, model: LUNA, body: { content: TEMPLATE("MINE") }, status: 428 }])
    expect((await stored(LUNA)).content).toBe(TEMPLATE(`${MAIN}:LUNA`))
    await editorShows(TEMPLATE("MINE"))
    expect(bar.dirty).toBe(true)
    expect(toasts.error).toEqual([REQUIRED])
    expect(toasts.success).toEqual([])
  })

  it("typing while Save is writing keeps the newer text dirty, and the next Save writes it on the revision the first Save returned", async () => {
    const held = holdNext((url, init) => init?.method === "PUT" && url.includes(`/prompts/${MAIN}?`))
    render(tree())
    await editorShows(TEMPLATE(`${MAIN}:LUNA`))
    await type(TEMPLATE("FIRST"))
    await waitFor(() => expect(bar.save).not.toBeNull())
    let saving!: Promise<void>
    act(() => { saving = bar.save!() })
    await waitFor(() => expect(held.holding).toBe(false))
    await type(TEMPLATE("SUCCESSOR"))
    held.release()
    await act(async () => { await saving })

    expect((await stored(LUNA)).content).toBe(TEMPLATE("FIRST"))
    await editorShows(TEMPLATE("SUCCESSOR"))
    expect(bar.dirty).toBe(true)
    expect(await saveRefusal()).toBeNull()
    expect(mainWrites().at(-1)).toMatchObject({ body: { content: TEMPLATE("SUCCESSOR"), expectedRevision: revisionOf(LUNA, TEMPLATE("FIRST")) }, status: 200 })
    expect((await stored(LUNA)).content).toBe(TEMPLATE("SUCCESSOR"))
  })

  it("a mixed-family Save acknowledges the family without a revision and keeps the refused family's draft", async () => {
    seedBook(`page_sectioning:\n  prompt: ${CUSTOM}\n  model: ${LUNA}\n`)
    render(tree())
    await editorShows(TEMPLATE(`${CUSTOM}:LUNA`))
    await type(TEMPLATE("CUSTOM-DRAFT"))
    await configureMainPrompt(MAIN)
    await editorShows(TEMPLATE(`${MAIN}:LUNA`))
    await type(TEMPLATE("MAIN-DRAFT"))
    await otherClientSaves(TEMPLATE("THEIRS"))

    expect(await saveRefusal()).toMatchObject({ status: 409 })
    expect(writes.map(({ name, body, status }) => [name, body, status])).toEqual([
      [CUSTOM, { content: TEMPLATE("CUSTOM-DRAFT") }, 200],
      [MAIN, { content: TEMPLATE("MAIN-DRAFT"), expectedRevision: revisionOf(LUNA, TEMPLATE(`${MAIN}:LUNA`)) }, 409],
    ])
    await editorShows(TEMPLATE("MAIN-DRAFT"))
    expect(bar.dirty).toBe(true)
    expect(toasts.error).toEqual([CONFLICT])
    expect(toasts.success).toEqual([])

    // The acknowledged sibling is not written again; only the refused draft is retried.
    expect(await saveRefusal()).toMatchObject({ status: 409 })
    expect(writes.map(({ name }) => name)).toEqual([CUSTOM, MAIN, MAIN])
  })

  it("Reset sends the loaded revision; a refused Reset keeps the text and reports it, and a family without a revision sends none", async () => {
    await otherClientSaves(TEMPLATE("OVERRIDE"))
    render(tree())
    await editorShows(TEMPLATE("OVERRIDE"))
    await otherClientSaves(TEMPLATE("THEIRS"))
    fireEvent.click(await screen.findByRole("button", { name: "Use default" }))
    await waitFor(() => expect(mainWrites().map(({ method, status }) => [method, status])).toEqual([["DELETE", 409]]))
    expect(mainWrites()[0].body).toEqual({ expectedRevision: revisionOf(LUNA, TEMPLATE("OVERRIDE")) })
    await waitFor(() => expect(toasts.error).toEqual([CONFLICT]))
    expect((await stored(LUNA)).content).toBe(TEMPLATE("THEIRS"))

    await act(async () => { await client.invalidateQueries() })
    await editorShows(TEMPLATE("THEIRS"))
    fireEvent.click(await screen.findByRole("button", { name: "Use default" }))
    await waitFor(() => expect(mainWrites().map(({ method, status }) => [method, status])).toEqual([["DELETE", 409], ["DELETE", 200]]))
    expect(mainWrites()[1].body).toEqual({ expectedRevision: revisionOf(LUNA, TEMPLATE("THEIRS")) })
    await editorShows(TEMPLATE(`${MAIN}:LUNA`))

    // A configured custom family has no revision capability: unchanged request.
    await app.request(`/books/${label}/prompts/${CUSTOM}?model=${encodeURIComponent(LUNA)}`, { method: "PUT", body: JSON.stringify({ content: TEMPLATE("CUSTOM-OVERRIDE") }), headers: { "Content-Type": "application/json" } })
    await configureMainPrompt(CUSTOM)
    await editorShows(TEMPLATE("CUSTOM-OVERRIDE"))
    fireEvent.click(await screen.findByRole("button", { name: /Reset/ }))
    await waitFor(() => expect(writes.filter((write) => write.name === CUSTOM)).toEqual([{ method: "DELETE", name: CUSTOM, model: LUNA, body: null, status: 200 }]))
    await editorShows(TEMPLATE(`${CUSTOM}:LUNA`))
  })

  it("Restore sends the loaded revision, keeps a draft typed while it is answered, and stays unavailable while a draft is unsaved", async () => {
    await otherClientSaves(TEMPLATE("V1"))
    await otherClientSaves(TEMPLATE("V2"))
    const versions = await (await app.request(`${MAIN_PATH}/versions?model=${encodeURIComponent(LUNA)}`)).json() as { versions: Array<{ version: string; content: string }> }
    const v1 = versions.versions.find((version) => version.content === TEMPLATE("V1"))!.version
    render(tree())
    await editorShows(TEMPLATE("V2"))
    const shownV2 = revisionOf(LUNA, TEMPLATE("V2"))
    fireEvent.click(screen.getByRole("button", { name: /Versions/ }))
    fireEvent.click(await screen.findByText(v1))
    const useAsCurrent = await screen.findByRole("button", { name: /Use as current/ })
    await waitFor(() => expect((useAsCurrent as HTMLButtonElement).disabled).toBe(false))
    fireEvent.click(useAsCurrent)
    await waitFor(() => expect(mainWrites()).toEqual([{ method: "PUT", name: MAIN, model: LUNA, body: { expectedRevision: shownV2, target: { kind: "version", versionId: v1 } }, status: 200 }]))
    await editorShows(TEMPLATE("V1"))
    expect((await stored(LUNA)).content).toBe(TEMPLATE("V1"))
    // The restored V1 is a new state with its own revision, not the first V1's.
    const restoredV1 = revisionOf(LUNA, TEMPLATE("V1"))
    expect(observed.get(`${LUNA}\n${TEMPLATE("V1")}`)).toHaveLength(2)

    // Back to V2, typing while that Restore is answered: the draft stays.
    const v2 = versions.versions.find((version) => version.content === TEMPLATE("V2"))!.version
    const held = holdNext((url, init) => init?.method === "PUT" && url.includes("/current"))
    fireEvent.click(await screen.findByText(v2))
    await waitFor(() => expect((screen.getByRole("button", { name: /Use as current/ }) as HTMLButtonElement).disabled).toBe(false))
    fireEvent.click(screen.getByRole("button", { name: /Use as current/ }))
    await waitFor(() => expect(held.holding).toBe(false))
    await type(TEMPLATE("DRAFT"))
    await act(async () => { held.release() })
    await waitFor(() => expect(mainWrites().map(({ body, status }) => [body, status])).toEqual([
      [{ expectedRevision: shownV2, target: { kind: "version", versionId: v1 } }, 200],
      [{ expectedRevision: restoredV1, target: { kind: "version", versionId: v2 } }, 200],
    ]))
    await act(async () => { await client.invalidateQueries() })
    expect((await stored(LUNA)).content).toBe(TEMPLATE("V2"))
    await editorShows(TEMPLATE("DRAFT"))
    expect(bar.dirty).toBe(true)
    await waitFor(() => expect((screen.getByRole("button", { name: /Use as current/ }) as HTMLButtonElement).disabled).toBe(true))
  })

  it("a Reset answered after newer typing or a model change clears neither draft", async () => {
    await otherClientSaves(TEMPLATE("OVERRIDE"))
    render(tree())
    await editorShows(TEMPLATE("OVERRIDE"))

    // Newer typing on the same prompt while Reset is in flight.
    let held = holdNext((url, init) => init?.method === "DELETE")
    fireEvent.click(await screen.findByRole("button", { name: "Use default" }))
    await waitFor(() => expect(held.holding).toBe(false))
    await type(TEMPLATE("NEWER"))
    await act(async () => { held.release() })
    await waitFor(() => expect(mainWrites().map(({ method, status }) => [method, status])).toEqual([["DELETE", 200]]))
    await act(async () => { await client.invalidateQueries() })
    await editorShows(TEMPLATE("NEWER"))
    expect(bar.dirty).toBe(true)

    // A model change and a draft typed there while Reset for the first model is in flight.
    await type(TEMPLATE(`${MAIN}:LUNA`))
    await waitFor(() => expect(bar.dirty).toBe(false))
    await otherClientSaves(TEMPLATE("OVERRIDE-2"))
    await act(async () => { await client.invalidateQueries() })
    await editorShows(TEMPLATE("OVERRIDE-2"))
    held = holdNext((url, init) => init?.method === "DELETE")
    fireEvent.click(await screen.findByRole("button", { name: "Use default" }))
    await waitFor(() => expect(held.holding).toBe(false))
    await chooseModel(OTHER)
    // SPEC-0011 D: the family has one active selection, so Luna's saved edit is shown for Other too.
    await editorShows(TEMPLATE("OVERRIDE-2"))
    const otherLoaded = revisionOf(OTHER, TEMPLATE("OVERRIDE-2"))
    await type(TEMPLATE("OTHER-DRAFT"))
    await act(async () => { held.release() })
    await waitFor(() => expect(mainWrites().map(({ method, model, status }) => [method, model, status])).toEqual([["DELETE", LUNA, 200], ["DELETE", LUNA, 200]]))
    await act(async () => { await client.invalidateQueries() })
    await editorShows(TEMPLATE("OTHER-DRAFT"))
    expect(bar.dirty).toBe(true)
    // The Reset sent from Luna reset the whole family, so the revision Other's draft was loaded with is
    // no longer current: its Save is refused and the draft stays (a per-model Reset would have let it through).
    expect(await saveRefusal()).toMatchObject({ status: 409 })
    expect(mainWrites().at(-1)).toMatchObject({ method: "PUT", model: OTHER, body: { content: TEMPLATE("OTHER-DRAFT"), expectedRevision: otherLoaded }, status: 409 })
    await editorShows(TEMPLATE("OTHER-DRAFT"))
    expect(bar.dirty).toBe(true)
  })
})

/** The review dialog of a refused draft (SPEC-0011 D, explicit reload/review/retry). */
const reviewDialog = () => screen.findByRole("dialog")
async function reviewLatest() { fireEvent.click(await screen.findByRole("button", { name: "Review latest" })) }
async function reviewShows(latest: string, draft: string) {
  const dialog = await reviewDialog()
  await waitFor(() => {
    expect(within(dialog).getByLabelText("Latest saved").textContent).toBe(latest)
    expect(within(dialog).getByLabelText("Your draft").textContent).toBe(draft)
  })
  return dialog
}
async function closeReview(button: "Cancel" | "Keep my draft" | "Reset" | "Use as current") {
  fireEvent.click(within(await reviewDialog()).getByRole("button", { name: button }))
}
const conflictNotice = () => screen.queryByRole("button", { name: "Review latest" })

describe("SPEC-0011 D Sectioning conflict recovery: review the latest, then keep the draft explicitly (mounted, the actual routes)", () => {
  it("a refused Save offers Review latest; Cancel keeps draft and revision; Keep my draft writes nothing and the next Save writes; a further change is refused again", async () => {
    const loaded = await currentRevision(LUNA)
    render(tree())
    await editorShows(TEMPLATE(`${MAIN}:LUNA`))
    await otherClientSaves(TEMPLATE("THEIRS"))
    await type(TEMPLATE("MINE"))
    expect(await saveRefusal()).toMatchObject({ status: 409 })
    expect(screen.getByRole("alert").textContent).toContain(CONFLICT)

    await reviewLatest()
    await reviewShows(TEMPLATE("THEIRS"), TEMPLATE("MINE"))
    expect(writes).toHaveLength(1)
    await closeReview("Cancel")
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    await editorShows(TEMPLATE("MINE"))
    expect(await saveRefusal()).toMatchObject({ status: 409 })
    expect(mainWrites().at(-1)).toMatchObject({ body: { content: TEMPLATE("MINE"), expectedRevision: loaded }, status: 409 })

    await reviewLatest()
    await reviewShows(TEMPLATE("THEIRS"), TEMPLATE("MINE"))
    await closeReview("Keep my draft")
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    // Keeping the draft writes nothing; the draft stays dirty until the user saves.
    expect(writes).toHaveLength(2)
    expect((await stored(LUNA)).content).toBe(TEMPLATE("THEIRS"))
    await editorShows(TEMPLATE("MINE"))
    expect(bar.dirty).toBe(true)
    expect(conflictNotice()).toBeNull()

    expect(await saveRefusal()).toBeNull()
    expect(mainWrites().at(-1)).toMatchObject({ body: { content: TEMPLATE("MINE"), expectedRevision: revisionOf(LUNA, TEMPLATE("THEIRS")) }, status: 200 })
    expect((await stored(LUNA)).content).toBe(TEMPLATE("MINE"))

    // The server changes again: the next draft is refused and kept, with Review latest offered.
    await editorShows(TEMPLATE("MINE"))
    await type(TEMPLATE("MINE-2"))
    await otherClientSaves(TEMPLATE("THEIRS-2"))
    expect(await saveRefusal()).toMatchObject({ status: 409 })
    expect(mainWrites().at(-1)).toMatchObject({ body: { content: TEMPLATE("MINE-2"), expectedRevision: revisionOf(LUNA, TEMPLATE("MINE")) }, status: 409 })
    expect((await stored(LUNA)).content).toBe(TEMPLATE("THEIRS-2"))
    await editorShows(TEMPLATE("MINE-2"))
    expect(bar.dirty).toBe(true)
    expect(conflictNotice()).not.toBeNull()

    // Dropping the refused draft (typing back the saved text shown) ends the conflict; a fresh
    // draft typed on that text carries its own revision, with no stale notice.
    await act(async () => { await client.invalidateQueries() })
    await editorShows(TEMPLATE("MINE-2"))
    await type(TEMPLATE("THEIRS-2"))
    await waitFor(() => expect(bar.dirty).toBe(false))
    await type(TEMPLATE("FRESH"))
    expect(conflictNotice()).toBeNull()
    expect(await saveRefusal()).toBeNull()
    expect(mainWrites().at(-1)).toMatchObject({ body: { content: TEMPLATE("FRESH"), expectedRevision: revisionOf(LUNA, TEMPLATE("THEIRS-2")) }, status: 200 })
  })

  it("a review answered after newer typing, or kept after newer typing or a model change, grants nothing", async () => {
    const loaded = await currentRevision(LUNA)
    render(tree())
    await editorShows(TEMPLATE(`${MAIN}:LUNA`))
    await otherClientSaves(TEMPLATE("THEIRS"))
    await type(TEMPLATE("MINE"))
    expect(await saveRefusal()).toMatchObject({ status: 409 })

    // Newer typing while the latest is being read: that answer cannot be kept.
    const held = holdNext((url, init) => (init?.method ?? "GET") === "GET" && url.includes(`/prompts/${MAIN}?`))
    await reviewLatest()
    await waitFor(() => expect(held.holding).toBe(false))
    await type(TEMPLATE("MINE-NEWER"))
    await act(async () => { held.release() })
    const stale = await reviewDialog()
    await waitFor(() => expect(within(stale).getByText(/changed while you were reviewing/)).toBeTruthy())
    expect(within(stale).queryByRole("button", { name: "Keep my draft" })).toBeNull()
    await closeReview("Cancel")
    expect(await saveRefusal()).toMatchObject({ status: 409 })
    expect(mainWrites().at(-1)).toMatchObject({ body: { content: TEMPLATE("MINE-NEWER"), expectedRevision: loaded } })

    // Newer typing after the review was shown: Keep my draft is refused and asks for a new review.
    await reviewLatest()
    await reviewShows(TEMPLATE("THEIRS"), TEMPLATE("MINE-NEWER"))
    await type(TEMPLATE("MINE-NEWEST"))
    await closeReview("Keep my draft")
    await waitFor(async () => expect(within(await reviewDialog()).getByText(/changed while you were reviewing/)).toBeTruthy())
    await closeReview("Cancel")
    expect(await saveRefusal()).toMatchObject({ status: 409 })
    expect(mainWrites().at(-1)).toMatchObject({ body: { content: TEMPLATE("MINE-NEWEST"), expectedRevision: loaded } })

    // The model the stage runs changes while the review is open: nothing is kept.
    await reviewLatest()
    await reviewShows(TEMPLATE("THEIRS"), TEMPLATE("MINE-NEWEST"))
    seedBook(`page_sectioning:\n  model: ${OTHER}\n`)
    await act(async () => { await client.invalidateQueries() })
    // SPEC-0011 D: the saved family edit applies to Other as well; the reviewed state was Luna's.
    await editorShows(TEMPLATE("THEIRS"))
    const moved = await reviewDialog()
    if (within(moved).queryByRole("button", { name: "Keep my draft" })) await closeReview("Keep my draft")
    await waitFor(async () => expect(within(await reviewDialog()).getByText(/changed while you were reviewing/)).toBeTruthy())
    await closeReview("Cancel")
    seedBook(`page_sectioning:\n  model: ${LUNA}\n`)
    await act(async () => { await client.invalidateQueries() })
    await editorShows(TEMPLATE("MINE-NEWEST"))
    expect(await saveRefusal()).toMatchObject({ status: 409 })
    expect(mainWrites().at(-1)).toMatchObject({ model: LUNA, body: { content: TEMPLATE("MINE-NEWEST"), expectedRevision: loaded }, status: 409 })
    expect((await stored(LUNA)).content).toBe(TEMPLATE("THEIRS"))
  })

  it("Reset and Restore: a refusal without a draft reloads the shown prompt; a Reset refused over a draft is reviewed and kept like a Save", async () => {
    await otherClientSaves(TEMPLATE("OVERRIDE"))
    render(tree())
    await editorShows(TEMPLATE("OVERRIDE"))

    // Reset over a draft, refused: the draft and Review latest stay; keeping it lets the next Reset through.
    await type(TEMPLATE("MINE"))
    await otherClientSaves(TEMPLATE("THEIRS"))
    fireEvent.click(await screen.findByRole("button", { name: "Use default" }))
    await waitFor(() => expect(mainWrites().map(({ method, status }) => [method, status])).toEqual([["DELETE", 409]]))
    await editorShows(TEMPLATE("MINE"))
    await reviewLatest()
    await reviewShows(TEMPLATE("THEIRS"), TEMPLATE("MINE"))
    await closeReview("Keep my draft")
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    fireEvent.click(await screen.findByRole("button", { name: "Use default" }))
    await waitFor(() => expect(mainWrites().map(({ method, status }) => [method, status])).toEqual([["DELETE", 409], ["DELETE", 200]]))
    expect(mainWrites()[1].body).toEqual({ expectedRevision: revisionOf(LUNA, TEMPLATE("THEIRS")) })
    await editorShows(TEMPLATE(`${MAIN}:LUNA`))
    expect(bar.dirty).toBe(false)

    // Reset without a draft, refused: the editor reloads what is saved now, and a new Reset is an explicit new attempt.
    await otherClientSaves(TEMPLATE("X1"))
    await act(async () => { await client.invalidateQueries() })
    await editorShows(TEMPLATE("X1"))
    await otherClientSaves(TEMPLATE("X2"))
    fireEvent.click(await screen.findByRole("button", { name: "Use default" }))
    await waitFor(() => expect(mainWrites().map(({ status }) => status)).toEqual([409, 200, 409]))
    await editorShows(TEMPLATE("X2"))
    expect(writes).toHaveLength(3)

    // Restore without a draft, refused (another client saved after the history was offered):
    // the editor reloads what is saved now.
    const versions = await (await app.request(`${MAIN_PATH}/versions?model=${encodeURIComponent(LUNA)}`)).json() as { versions: Array<{ version: string; content: string }> }
    const x1 = versions.versions.find((version) => version.content === TEMPLATE("X1"))!.version
    fireEvent.click(screen.getByRole("button", { name: /Versions/ }))
    fireEvent.click(await screen.findByText(x1))
    const useAsCurrent = await screen.findByRole("button", { name: /Use as current/ })
    await waitFor(() => expect((useAsCurrent as HTMLButtonElement).disabled).toBe(false))
    await otherClientSaves(TEMPLATE("X3"))
    fireEvent.click(useAsCurrent)
    await waitFor(() => expect(mainWrites().map(({ status }) => status)).toEqual([409, 200, 409, 409]))
    expect(mainWrites()[3].body).toEqual({ expectedRevision: revisionOf(LUNA, TEMPLATE("X2")), target: { kind: "version", versionId: x1 } })
    await editorShows(TEMPLATE("X3"))
    expect((await stored(LUNA)).content).toBe(TEMPLATE("X3"))
  })
})

/**
 * SPEC-0011 §152 on the actual D wire: an outside (pre-D build) change to a materialized
 * family, and a change committed while such a write races it. The old-build write copies the
 * v0.12.0 source shape the server's own tests use (`.versions/<family>__<variant>/<stamp>.liquid`
 * + `.current`); the race uses the server tests' deterministic seam (the pointer rename).
 */
const LEGACY_DIR = "page_sectioning__openai_gpt_6_luna"
function oldBuildSave(content: string, stamp = "20260701T000000000Z-001") {
  const dir = path.join(booksDir, label, "prompts", ".versions", LEGACY_DIR)
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, `${stamp}.liquid`), content)
  fs.writeFileSync(path.join(dir, ".current"), `${stamp}.liquid\n`)
}
type FamilyVersions = { versions: Array<{ version: string; content: string; origin?: string; isCurrent?: boolean }> }
async function familyVersions(model = LUNA) {
  return await (await app.request(`${MAIN_PATH}/versions?model=${encodeURIComponent(model)}`)).json() as FamilyVersions
}
const familyOf = async (model = LUNA) => (await (await app.request(`${MAIN_PATH}?model=${encodeURIComponent(model)}`)).json()) as { family: { diverged: boolean; differingKeys: string[] }; revision: string; content: string }

describe("SPEC-0011 D outside changes on the actual wire (mounted, actual routes)", () => {
  it("a detected outside change: explicit review of the latest, then keeping the draft, lets the next Save through with the outside change kept in history", async () => {
    await otherClientSaves(TEMPLATE("MANAGED"))
    render(tree())
    await editorShows(TEMPLATE("MANAGED"))
    oldBuildSave(TEMPLATE("OUTSIDE"))
    const diverged = await familyOf()
    expect(diverged.family).toMatchObject({ diverged: true, differingKeys: [`versions:openai_gpt_6_luna`] })

    await type(TEMPLATE("MINE"))
    const refused = await saveRefusal()
    expect(refused).toMatchObject({ status: 409, code: "PROMPT_LEGACY_DIVERGED" })
    expect(mainWrites().at(-1)).toMatchObject({ method: "PUT", status: 409 })
    expect(mainWrites().at(-1)!.body).not.toHaveProperty("acceptLegacyChanges")
    await editorShows(TEMPLATE("MINE"))
    expect(bar.dirty).toBe(true)
    // An ordinary refetch grants nothing: the draft is still refused, with no acceptance sent.
    await act(async () => { await client.invalidateQueries() })
    expect(await saveRefusal()).toMatchObject({ status: 409, code: "PROMPT_LEGACY_DIVERGED" })
    expect(mainWrites().at(-1)!.body).not.toHaveProperty("acceptLegacyChanges")

    // The explicit review of the latest state, then keeping this exact draft.
    await reviewLatest()
    const dialog = await reviewDialog()
    await waitFor(() => expect(within(dialog).getByLabelText("Latest saved").textContent).toBe(TEMPLATE("MANAGED")))
    await closeReview("Keep my draft")
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    const writesBeforeSave = writes.length

    // SPEC-0011 §152: the next Save carries the explicit acceptance, bound
    // to the reviewed revision, and commits the exact draft; the outside change stays in history.
    expect.soft(await saveRefusal(), "Save after explicit review + Keep").toBeNull()
    expect.soft(writes.length).toBe(writesBeforeSave + 1)
    expect.soft(mainWrites().at(-1), "the Save after explicit review").toMatchObject({ method: "PUT", status: 200, body: { content: TEMPLATE("MINE"), expectedRevision: diverged.revision, acceptLegacyChanges: true } })
    expect.soft((await stored(LUNA)).content, "committed text").toBe(TEMPLATE("MINE"))
    expect.soft((await familyOf()).family.diverged, "family still diverged").toBe(false)
    const history = await familyVersions()
    expect.soft(history.versions.some((version) => version.origin === "legacy-snapshot" && version.content === TEMPLATE("OUTSIDE")), "outside change retained in history").toBe(true)
    expect(history.versions.some((version) => version.content === TEMPLATE("MANAGED")), "managed version retained").toBe(true)
  })

  it("a Save published while an outside write races it (re-observation diverged): the first write is reported as saved, the whole Save as unfinished; the draft and the unsent sibling stay", async () => {
    await otherClientSaves(TEMPLATE("BEFORE"))
    seedBook(`page_sectioning:\n  prompt: ${CUSTOM}\n  model: ${LUNA}\n`)
    render(tree())
    await editorShows(TEMPLATE(`${CUSTOM}:LUNA`))
    await configureMainPrompt(MAIN)
    await editorShows(TEMPLATE("BEFORE"))
    const loaded = await currentRevision(LUNA)
    await type(TEMPLATE("MAIN-DRAFT"))
    await configureMainPrompt(CUSTOM)
    await editorShows(TEMPLATE(`${CUSTOM}:LUNA`))
    await type(TEMPLATE("CUSTOM-DRAFT"))
    await configureMainPrompt(MAIN)
    await editorShows(TEMPLATE("MAIN-DRAFT"))

    // The server's own deterministic seam: an old-build write lands inside the pointer rename.
    const rename = fs.renameSync.bind(fs)
    let raced = false
    vi.spyOn(fs, "renameSync").mockImplementation(((from: fs.PathLike, to: fs.PathLike) => {
      if (!raced && path.basename(String(from)).startsWith("current.json.")) { raced = true; oldBuildSave(TEMPLATE("RACING")) }
      return rename(from, to)
    }) as never)
    const refusal = await saveRefusal()
    vi.restoreAllMocks()
    expect(raced).toBe(true)

    // The server committed the exact draft and kept its history; its answer says the re-observation diverged.
    expect(mainWrites()[0]).toMatchObject({ method: "PUT", status: 200, body: { content: TEMPLATE("MAIN-DRAFT"), expectedRevision: loaded } })
    expect((await stored(LUNA)).content).toBe(TEMPLATE("MAIN-DRAFT"))
    expect((await familyOf()).family.diverged).toBe(true)
    const history = await familyVersions()
    expect(history.versions.map((version) => version.content)).toEqual(expect.arrayContaining([TEMPLATE("BEFORE"), TEMPLATE("MAIN-DRAFT")]))

    // REQUIRED: not an ordinary success. The Save stops (no sibling sent, no config written),
    // is reported, and the exact sent draft stays with its loaded revision for explicit review.
    expect.soft(refusal, "Save reported as an ordinary success").not.toBeNull()
    expect.soft(writes.map(({ name }) => name), "writes after the committed-diverged answer").toEqual([MAIN])
    expect.soft(toasts.error.length, "no scoped report").toBeGreaterThan(0)
    // Truthful: the known publication is reported as saved, never as nothing saved.
    expect.soft(toasts.error.at(-1), "the report of the published write").toContain("This change was saved")
    expect.soft(toasts.error.at(-1)).not.toContain("Nothing was saved")
    expect.soft(conflictNotice(), "Review latest offered for the kept draft").not.toBeNull()
    expect.soft(toasts.success).toEqual([])
    expect.soft(bar.dirty, "dirty state after the committed-diverged answer").toBe(true)
    // The unsent sibling is not written: the book's custom prompt is still the shipped text.
    const custom = await (await app.request(`/books/${label}/prompts/${CUSTOM}?model=${encodeURIComponent(LUNA)}`)).json() as { content: string }
    expect(custom.content, "the unsent sibling must not be written").toBe(TEMPLATE(`${CUSTOM}:LUNA`))
  })
})

describe("SPEC-0011 D a no-op is not a publication (mounted, actual routes)", () => {
  it("a Save that changes nothing while an outside write interleaves (noop, re-observation diverged) is reported truthfully, not as saved or finished; the draft stays", async () => {
    await otherClientSaves(TEMPLATE("BEFORE"))
    render(tree())
    await editorShows(TEMPLATE("BEFORE"))
    await type(TEMPLATE("SAME"))
    // Another client saves exactly this text: the draft is refused, reviewed and kept on the latest revision.
    await otherClientSaves(TEMPLATE("SAME"))
    expect(await saveRefusal()).toMatchObject({ code: "PROMPT_CONFLICT" })
    await reviewLatest()
    await reviewShows(TEMPLATE("SAME"), TEMPLATE("SAME"))
    await closeReview("Keep my draft")
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    const before = await familyOf()

    // D's store seam (book-prompt-family.test.ts): the old build writes right after `prepare`, then the store finds a no-op.
    const clone = globalThis.structuredClone
    let injected = false
    vi.spyOn(globalThis, "structuredClone").mockImplementation(((value: unknown, options?: StructuredSerializeOptions) => {
      if (!injected && (value as { kind?: unknown } | null)?.kind === "save") { injected = true; oldBuildSave(TEMPLATE("OLD DURING NOOP")) }
      return clone(value, options)
    }) as never)
    const result = await saveRefusal()
    vi.restoreAllMocks()
    expect(injected).toBe(true)

    // The server answered 200 and published nothing: same revision and text, now diverged.
    expect(mainWrites().at(-1)).toMatchObject({ method: "PUT", status: 200, body: { content: TEMPLATE("SAME"), expectedRevision: before.revision } })
    const after = await familyOf()
    expect(after.content).toBe(TEMPLATE("SAME"))
    expect(after.family.diverged).toBe(true)

    // Not an ordinary success, and not claimed as a publication.
    expect(result).not.toBeNull()
    expect(toasts.error.at(-1)).toContain("Nothing needed saving")
    expect(toasts.error.at(-1)).not.toContain("This change was saved")
    expect(toasts.success).toEqual([])
    expect(bar.dirty).toBe(true)
    expect(conflictNotice()).not.toBeNull()
  })
})

describe("SPEC-0011 D an unknown outcome is neither a success nor a failure (mounted, actual routes)", () => {
  const UNKNOWN = "It is not known whether this change was saved. Review the latest before trying again."

  it("a 500 without an envelope before any write, then a 200 without a publication after a real commit: the exact draft, its revision and the unsent sibling stay; review, Keep, and the plain Save settles as a no-op", async () => {
    await otherClientSaves(TEMPLATE("BEFORE"))
    seedBook(`page_sectioning:\n  prompt: ${CUSTOM}\n  model: ${LUNA}\n`)
    render(tree())
    await editorShows(TEMPLATE(`${CUSTOM}:LUNA`))
    await configureMainPrompt(MAIN)
    await editorShows(TEMPLATE("BEFORE"))
    const loaded = await currentRevision(LUNA)
    await type(TEMPLATE("MAIN-DRAFT"))
    await configureMainPrompt(CUSTOM)
    await editorShows(TEMPLATE(`${CUSTOM}:LUNA`))
    await type(TEMPLATE("CUSTOM-DRAFT"))
    await configureMainPrompt(MAIN)
    await editorShows(TEMPLATE("MAIN-DRAFT"))
    const customText = async () => ((await (await app.request(`/books/${label}/prompts/${CUSTOM}?model=${encodeURIComponent(LUNA)}`)).json()) as { content: string }).content

    // In front of the recorder: the main Save's answer is lost (500, never forwarded), or
    // forwarded to the actual routes and its envelope dropped; book config writes are counted.
    let answerMode: "lost" | "stripped" | "actual" = "lost"
    const lost: unknown[] = []
    const configWrites: string[] = []
    const mainAnswers: unknown[] = []
    const passThrough = globalThis.fetch
    vi.stubGlobal("fetch", async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(String(input), "http://localhost")
      const method = init?.method ?? "GET"
      if (method !== "GET" && url.pathname.endsWith(`/books/${label}/config`)) configWrites.push(method)
      const mainSave = method === "PUT" && url.pathname.endsWith(`/prompts/${MAIN}`)
      if (mainSave && answerMode === "lost") {
        lost.push(JSON.parse(String(init?.body)))
        return json(500, { error: "boom" })
      }
      const response = await passThrough(input, init)
      if (!mainSave) return response
      const body = await response.clone().json() as { name: string; content: string }
      mainAnswers.push(body)
      return answerMode === "stripped" ? json(200, { name: body.name, content: body.content }) : response
    })

    // (a) No envelope, nothing reached the server.
    const first = await saveRefusal()
    expect(first).toBeInstanceOf(PromptWriteNotSettledError)
    expect(first).toMatchObject({ outcome: "unknown", status: 500 })
    expect(lost).toEqual([{ content: TEMPLATE("MAIN-DRAFT"), expectedRevision: loaded }])
    expect(writes).toEqual([])
    expect((await stored(LUNA)).content).toBe(TEMPLATE("BEFORE"))
    expect(toasts.error).toEqual([UNKNOWN])
    expect(toasts.success).toEqual([])
    await editorShows(TEMPLATE("MAIN-DRAFT"))
    expect(bar.dirty).toBe(true)
    expect(conflictNotice()).not.toBeNull()
    expect(configWrites).toEqual([])

    // (b) The server commits, the answer carries no publication: still unknown, on the same old revision.
    answerMode = "stripped"
    const second = await saveRefusal()
    expect(second).toBeInstanceOf(PromptWriteNotSettledError)
    expect(second).toMatchObject({ outcome: "unknown", status: 200 })
    expect(mainWrites()).toEqual([{ method: "PUT", name: MAIN, model: LUNA, body: { content: TEMPLATE("MAIN-DRAFT"), expectedRevision: loaded }, status: 200 }])
    expect(PromptFamilyWriteSuccessMetadata.parse(mainAnswers.at(-1)).publication).toMatchObject({ outcome: "published", postCommit: "matched" })
    expect((await stored(LUNA)).content).toBe(TEMPLATE("MAIN-DRAFT"))
    expect(writes.map(({ name }) => name)).toEqual([MAIN])
    expect(await customText()).toBe(TEMPLATE(`${CUSTOM}:LUNA`))
    expect(configWrites).toEqual([])
    expect(toasts.error).toEqual([UNKNOWN, UNKNOWN])
    expect(toasts.success).toEqual([])
    await editorShows(TEMPLATE("MAIN-DRAFT"))
    expect(bar.dirty).toBe(true)
    expect(conflictNotice()).not.toBeNull()

    // (c) Explicit review of the latest, Keep my draft, then the ordinary Save: a matched no-op; the sibling and config follow.
    answerMode = "actual"
    await reviewLatest()
    await reviewShows(TEMPLATE("MAIN-DRAFT"), TEMPLATE("MAIN-DRAFT"))
    await closeReview("Keep my draft")
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    expect(writes.map(({ name }) => name)).toEqual([MAIN])
    await save()
    const committed = revisionOf(LUNA, TEMPLATE("MAIN-DRAFT"))
    expect(committed).not.toBe(loaded)
    expect(mainWrites().at(-1)).toEqual({ method: "PUT", name: MAIN, model: LUNA, body: { content: TEMPLATE("MAIN-DRAFT"), expectedRevision: committed }, status: 200 })
    expect(PromptFamilyWriteSuccessMetadata.parse(mainAnswers.at(-1)).publication).toMatchObject({ outcome: "noop", postCommit: "matched", request: { expectedRevision: committed } })
    expect(writes.map(({ name }) => name)).toEqual([MAIN, MAIN, CUSTOM])
    expect(await customText()).toBe(TEMPLATE("CUSTOM-DRAFT"))
    expect(configWrites).toEqual(["PUT"])
    expect(toasts.error).toEqual([UNKNOWN, UNKNOWN])
    expect(bar.dirty).toBe(false)
    const history = await familyVersions()
    expect(history.versions.filter((version) => version.content === TEMPLATE("MAIN-DRAFT"))).toHaveLength(1)
  })
})

describe("SPEC-0011 D explicit acceptance is bound to one operation, revision and draft or target (mounted, actual routes)", () => {
  const outsideNotice = (dialog: HTMLElement) => within(dialog).findByText("The book's prompt files were changed outside the editor.")

  it("newer typing after Keep my draft drops the acceptance: that Save is refused and nothing is written over the outside change", async () => {
    await otherClientSaves(TEMPLATE("MANAGED"))
    render(tree())
    await editorShows(TEMPLATE("MANAGED"))
    oldBuildSave(TEMPLATE("OUTSIDE"))
    await type(TEMPLATE("MINE"))
    expect(await saveRefusal()).toMatchObject({ code: "PROMPT_LEGACY_DIVERGED" })
    await reviewLatest()
    await outsideNotice(await reviewDialog())
    await closeReview("Keep my draft")
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())

    // The acceptance was for that exact draft: newer typing is a new draft without it.
    await type(TEMPLATE("MINE-2"))
    expect(await saveRefusal()).toMatchObject({ code: "PROMPT_LEGACY_DIVERGED" })
    expect(mainWrites().at(-1)!.body).not.toHaveProperty("acceptLegacyChanges")
    expect((await stored(LUNA)).content).toBe(TEMPLATE("MANAGED"))
    await editorShows(TEMPLATE("MINE-2"))
    expect(bar.dirty).toBe(true)
  })

  it("Keep my draft, then a later outside write: the Save carrying the acceptance is refused, nothing is saved, and the acceptance is not sent again", async () => {
    await otherClientSaves(TEMPLATE("MANAGED"))
    render(tree())
    await editorShows(TEMPLATE("MANAGED"))
    oldBuildSave(TEMPLATE("OUTSIDE"))
    await type(TEMPLATE("MINE"))
    expect(await saveRefusal()).toMatchObject({ code: "PROMPT_LEGACY_DIVERGED" })
    await reviewLatest()
    await outsideNotice(await reviewDialog())
    await closeReview("Keep my draft")
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())

    oldBuildSave(TEMPLATE("OUTSIDE-2"), "20260701T000000000Z-002")
    expect(await saveRefusal()).not.toBeNull()
    expect(mainWrites().at(-1)).toMatchObject({ method: "PUT", body: { content: TEMPLATE("MINE"), acceptLegacyChanges: true } })
    expect(mainWrites().at(-1)!.status).not.toBe(200)
    expect((await stored(LUNA)).content).toBe(TEMPLATE("MANAGED"))
    await editorShows(TEMPLATE("MINE"))
    expect(bar.dirty).toBe(true)
    expect(conflictNotice()).not.toBeNull()
    // No automatic retry, and the rejected acceptance is not presented again.
    expect(await saveRefusal()).not.toBeNull()
    expect(mainWrites().at(-1)!.body).not.toHaveProperty("acceptLegacyChanges")
  })

  it("Keep my draft, then the outside change is reverted: the acceptance is a plain conflict (not a divergence), nothing is saved, and the reviewed Save carries no acceptance", async () => {
    await otherClientSaves(TEMPLATE("MANAGED"))
    render(tree())
    await editorShows(TEMPLATE("MANAGED"))
    oldBuildSave(TEMPLATE("OUTSIDE"))
    await type(TEMPLATE("MINE"))
    expect(await saveRefusal()).toMatchObject({ code: "PROMPT_LEGACY_DIVERGED" })
    await reviewLatest()
    await outsideNotice(await reviewDialog())
    await closeReview("Keep my draft")
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())

    // The old build's edit disappears: the acceptance has nothing left to accept.
    fs.rmSync(path.join(booksDir, label, "prompts", ".versions", LEGACY_DIR), { recursive: true, force: true })
    expect(await saveRefusal()).toMatchObject({ code: "PROMPT_CONFLICT", outcome: "refused" })
    expect(mainWrites().at(-1)).toMatchObject({ method: "PUT", status: 409, body: { content: TEMPLATE("MINE"), acceptLegacyChanges: true } })
    expect((await stored(LUNA)).content).toBe(TEMPLATE("MANAGED"))
    expect(toasts.success).toEqual([])
    expect(bar.dirty).toBe(true)
    expect(conflictNotice()).not.toBeNull()

    // Reviewing the latest shows no outside change, so keeping the draft grants nothing and the Save is plain.
    await reviewLatest()
    const dialog = await reviewDialog()
    expect(within(dialog).queryByText("The book's prompt files were changed outside the editor.")).toBeNull()
    await closeReview("Keep my draft")
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    await save()
    expect(mainWrites().at(-1)).toMatchObject({ method: "PUT", status: 200, body: { content: TEMPLATE("MINE") } })
    expect(mainWrites().at(-1)!.body).not.toHaveProperty("acceptLegacyChanges")
    expect((await stored(LUNA)).content).toBe(TEMPLATE("MINE"))
  })

  it("Reset (Use default) over outside changes: refused, reviewed, and the review's explicit Reset accepts them on the reviewed revision; a later outside write rejects it", async () => {
    await otherClientSaves(TEMPLATE("MANAGED"))
    render(tree())
    await editorShows(TEMPLATE("MANAGED"))
    oldBuildSave(TEMPLATE("OUTSIDE"))
    fireEvent.click(await screen.findByRole("button", { name: "Use default" }))
    await waitFor(() => expect(mainWrites().map(({ method, status }) => [method, status])).toEqual([["DELETE", 409]]))
    expect(mainWrites()[0].body).not.toHaveProperty("acceptLegacyChanges")
    expect(conflictNotice()).not.toBeNull()

    // A later outside write after the review: the review's acceptance does not cover it.
    await reviewLatest()
    await outsideNotice(await reviewDialog())
    const reviewed = (await familyOf()).revision
    oldBuildSave(TEMPLATE("OUTSIDE-2"), "20260701T000000000Z-002")
    await closeReview("Reset")
    await waitFor(() => expect(mainWrites()).toHaveLength(2))
    expect(mainWrites()[1]).toMatchObject({ method: "DELETE", body: { expectedRevision: reviewed, acceptLegacyChanges: true } })
    expect(mainWrites()[1].status).not.toBe(200)
    expect((await stored(LUNA)).content).toBe(TEMPLATE("MANAGED"))

    // Reviewed again: the explicit Reset goes through on that revision, with nothing else written.
    await reviewLatest()
    await outsideNotice(await reviewDialog())
    const again = (await familyOf()).revision
    await closeReview("Reset")
    await waitFor(() => expect(mainWrites()).toHaveLength(3))
    expect(mainWrites()[2]).toMatchObject({ method: "DELETE", status: 200, body: { expectedRevision: again, acceptLegacyChanges: true } })
    await editorShows(TEMPLATE(`${MAIN}:LUNA`))
    expect(conflictNotice()).toBeNull()
    expect(writes).toHaveLength(3)
  })

  it("Restore over outside changes: refused, reviewed, and the review's explicit Use as current restores exactly the chosen version on the reviewed revision", async () => {
    await otherClientSaves(TEMPLATE("FIRST"))
    await otherClientSaves(TEMPLATE("MANAGED"))
    const first = (await familyVersions()).versions.find((version) => version.content === TEMPLATE("FIRST"))!.version
    render(tree())
    await editorShows(TEMPLATE("MANAGED"))
    oldBuildSave(TEMPLATE("OUTSIDE"))
    // The outside write changed the family's revision: the history read now is not the loaded
    // one's, so nothing is offered until the prompt is explicitly reloaded.
    fireEvent.click(screen.getByRole("button", { name: /Versions/ }))
    await screen.findByText("The saved versions changed since this prompt was loaded. Reload the prompt to restore a version.")
    expect(screen.queryByText(first)).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }))
    fireEvent.click(await screen.findByText(first))
    const useAsCurrent = await screen.findByRole("button", { name: /Use as current/ })
    await waitFor(() => expect((useAsCurrent as HTMLButtonElement).disabled).toBe(false))
    fireEvent.click(useAsCurrent)
    await waitFor(() => expect(mainWrites().map(({ status }) => status)).toEqual([409]))
    expect(mainWrites()[0].body).not.toHaveProperty("acceptLegacyChanges")
    expect(toasts.success).toEqual([])

    await reviewLatest()
    await outsideNotice(await reviewDialog())
    const reviewed = (await familyOf()).revision
    await closeReview("Use as current")
    await waitFor(() => expect(mainWrites()).toHaveLength(2))
    expect(mainWrites()[1]).toMatchObject({ method: "PUT", status: 200, body: { expectedRevision: reviewed, target: { kind: "version", versionId: first }, acceptLegacyChanges: true } })
    await editorShows(TEMPLATE("FIRST"))
    expect(toasts.success).toEqual(["Prompt version selected."])
  })
})

describe("SPEC-0011 D Restore inventory: every retained version and outside file, by its own target (mounted, actual routes)", () => {
  const STAMP = "20260701T000000000Z-001"
  function outsideFile(relative: string, content: string) {
    const file = path.join(booksDir, label, "prompts", relative)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, content)
  }
  const entryButton = async (text: string) => {
    await waitFor(() => expect(screen.getAllByRole("button").some((button) => button.textContent?.includes(text))).toBe(true))
    return screen.getAllByRole("button").find((button) => button.textContent?.includes(text))!
  }

  it("lists versions-folder files of this and another model with the same name as distinct targets, flat and model-folder files (an empty one too); an outside file restores only through the explicit review", async () => {
    await otherClientSaves(TEMPLATE("MANAGED"))
    oldBuildSave(TEMPLATE("OUTSIDE-LUNA"), STAMP)
    outsideFile(`.versions/page_sectioning__openai_gpt_6_other/${STAMP}.liquid`, TEMPLATE("OUTSIDE-OTHER"))
    outsideFile(`.versions/page_sectioning__openai_gpt_6_other/.current`, `${STAMP}.liquid\n`)
    outsideFile("page_sectioning.liquid", "")
    outsideFile("openai_gpt_6_luna/page_sectioning.liquid", TEMPLATE("OUTSIDE-FOLDER"))
    render(tree())
    await editorShows(TEMPLATE("MANAGED"))
    fireEvent.click(screen.getByRole("button", { name: /Versions/ }))

    // Equal file names in different model directories are separate entries; each location class is listed.
    await entryButton(`Version history file ${STAMP}.liquid (openai_gpt_6_luna)`)
    const other = await entryButton(`Version history file ${STAMP}.liquid (openai_gpt_6_other)`)
    await entryButton("Model folder openai_gpt_6_luna")
    const empty = await entryButton("Prompt file (base prompt)")
    expect(empty.textContent).toContain("empty")

    // The empty file is previewed as empty (its content is kept, not dropped).
    fireEvent.click(empty)
    await screen.findByText("This version is empty.")

    // Choosing an outside file and Use as current writes nothing: it opens the review of that exact file.
    fireEvent.click(other)
    const useAsCurrent = await screen.findByRole("button", { name: /Use as current/ })
    await waitFor(() => expect((useAsCurrent as HTMLButtonElement).disabled).toBe(false))
    const inventory = await (await app.request(`${MAIN_PATH}/restore-inventory?model=${encodeURIComponent(LUNA)}`)).json() as { revision: string }
    fireEvent.click(useAsCurrent)
    const dialog = await reviewDialog()
    await waitFor(() => expect(within(dialog).getByLabelText("Version to restore").textContent).toBe(TEMPLATE("OUTSIDE-OTHER")))
    expect(mainWrites()).toEqual([])

    await closeReview("Use as current")
    await waitFor(() => expect(mainWrites()).toHaveLength(1))
    expect(mainWrites()[0]).toMatchObject({
      method: "PUT",
      status: 200,
      body: {
        expectedRevision: inventory.revision,
        target: { kind: "legacy", source: { location: "versions", variant: "openai_gpt_6_other", name: `${STAMP}.liquid` } },
        acceptLegacyChanges: true,
      },
    })
    await editorShows(TEMPLATE("OUTSIDE-OTHER"))
    expect((await stored(LUNA)).content).toBe(TEMPLATE("OUTSIDE-OTHER"))
    expect(toasts.success).toEqual(["Prompt version selected."])
    // Nothing else (no Save, no draft grant) was written.
    expect(writes).toHaveLength(1)
    expect(bar.dirty).toBe(false)
  })
})

describe("SPEC-0011 D a book-level base prompt model binds read, write and capture to one context (mounted, actual routes)", () => {
  /** The global config sets no base: its base is the shipped default, which this book's Sectioning model names. */
  const GLOBAL_BASE = "openai:gpt-5.4"

  it("the book's base is another model: a Save on the Sectioning model settles, and the task read, the write receipt and the capture name the same model", async () => {
    seedBook(`base_prompt_model: ${LUNA}\npage_sectioning:\n  model: ${GLOBAL_BASE}\n`)
    const taskBody = await (await app.request(`${MAIN_PATH}?task=page_sectioning`)).json() as { input: { model: { promptModelId: string | null } } }
    const taskRead = PromptFamilyReadMetadata.parse(taskBody)
    const captured = taskBody.input.model.promptModelId
    // The stage runs the Sectioning model's variant (the book's base is LUNA), so the capture names it.
    expect(captured).toBe(GLOBAL_BASE)

    const mainAnswers: unknown[] = []
    const passThrough = globalThis.fetch
    vi.stubGlobal("fetch", async (input: string | URL | Request, init?: RequestInit) => {
      const response = await passThrough(input, init)
      if (init?.method === "PUT" && new URL(String(input), "http://localhost").pathname.endsWith(`/prompts/${MAIN}`)) mainAnswers.push(await response.clone().json())
      return response
    })
    render(tree())
    await waitFor(async () => expect((await editor()).value.length).toBeGreaterThan(0))
    await type(TEMPLATE("BOOK-BASE-DRAFT"))
    const refusal = await saveRefusal()

    expect(mainWrites()).toEqual([{ method: "PUT", name: MAIN, model: captured, body: { content: TEMPLATE("BOOK-BASE-DRAFT"), expectedRevision: taskRead.revision }, status: 200 }])
    expect.soft(taskRead.family.context.requestedModelId, "the task read's context is the capture's model").toBe(captured)
    const receipt = PromptFamilyWriteSuccessMetadata.parse(mainAnswers.at(-1)).publication
    expect(receipt.outcome).toBe("published")
    const bound = receipt.outcome === "published" ? receipt.receipt.request : receipt.request
    expect.soft(bound.requestedModelId, "the write receipt's context is the capture's model").toBe(captured)
    expect.soft({ ...bound, operation: undefined, expectedRevision: undefined }, "the receipt is bound to the task read's context").toEqual({ ...taskRead.family.context, operation: undefined, expectedRevision: undefined })
    const answered = await app.request(`${MAIN_PATH}?model=${encodeURIComponent(GLOBAL_BASE)}`)
    const read = PromptFamilyReadMetadata.parse(await answered.json())
    expect.soft(read.family.context, "a ?model= read of the same model is the task read's context").toEqual(taskRead.family.context)
    expect(refusal, "the committed Save is an ordinary success").toBeNull()
    expect(toasts.error).toEqual([])
    expect(bar.dirty).toBe(false)
    expect((await stored(GLOBAL_BASE)).content).toBe(TEMPLATE("BOOK-BASE-DRAFT"))
  })
})

describe("SPEC-0011 §150 (E, bounded) the managed Sectioning family's edit status under the toolbar (mounted, actual routes)", () => {
  const familyState = async (model = LUNA) => PromptFamilyReadMetadata.parse(await (await app.request(`${MAIN_PATH}?model=${encodeURIComponent(model)}`)).json()).family
  const editLine = () => screen.queryByText("Using your edit.")
  const useDefault = () => screen.queryByRole("button", { name: "Use default" })
  const toolbarReset = () => screen.queryByRole("button", { name: /^Reset$/ })

  it("over a global override: no edit line before a Save; after a Save the active version shows Using your edit. with Use default (no toolbar Reset, no fallback badge); Use default returns to inherit, hides the line and keeps the history", async () => {
    // A global override of the Luna prompt (the prompts directory is the global root here).
    writePrompt(`openai_gpt_6_luna/${MAIN}.liquid`, "GLOBAL-OVERRIDE")
    render(tree())
    await editorShows(TEMPLATE("GLOBAL-OVERRIDE"))
    expect((await familyState()).selection?.kind ?? null, "no book edit before a Save").not.toBe("version")
    expect(editLine()).toBeNull()
    expect(useDefault()).toBeNull()
    expect(toolbarReset()).toBeNull()
    // A model with no variant of its own reads the base prompt: the managed family shows no fallback badge or variant tooltip.
    await chooseModel("openai:gpt-6-nova")
    await editorShows(TEMPLATE(`${MAIN}:BASE`))
    expect.soft(screen.queryByText("Using fallback"), "the fallback badge before a Save").toBeNull()
    expect(editLine()).toBeNull()
    await chooseModel(LUNA)
    await editorShows(TEMPLATE("GLOBAL-OVERRIDE"))

    // An unsaved draft is not an active edit.
    await type(TEMPLATE("BOOK-EDIT"))
    expect(editLine()).toBeNull()
    await save()
    expect(mainWrites().at(-1)).toMatchObject({ method: "PUT", status: 200 })
    const edited = await familyState()
    expect(edited).toMatchObject({ state: "materialized", selection: { kind: "version" } })

    // The active book edit: the line and Use default, and Reset is no longer in the toolbar.
    await waitFor(() => expect(screen.getByRole("button", { name: /Versions/ })).toBeDefined())
    await waitFor(() => expect.soft(editLine(), "the Using your edit. line").not.toBeNull())
    expect.soft(useDefault(), "Use default under the toolbar").not.toBeNull()
    expect.soft(toolbarReset(), "Reset in the toolbar").toBeNull()
    expect.soft(screen.queryByText("Using fallback"), "the book fallback badge").toBeNull()
    // The family has one active selection: a model with no variant of its own shows the same edit, with no fallback badge.
    await chooseModel("openai:gpt-6-nova")
    await editorShows(TEMPLATE("BOOK-EDIT"))
    expect.soft(editLine(), "the line for another model").not.toBeNull()
    expect.soft(screen.queryByText("Using fallback"), "the fallback badge for another model").toBeNull()
    await chooseModel(LUNA)
    await editorShows(TEMPLATE("BOOK-EDIT"))
    // The model picker's own change marks the settings dirty; Use default leaves that as it is.
    const settingsDirty = bar.dirty
    expect(settingsDirty, "the model picker's change").toBe(true)

    // Use default is the existing managed Reset (same request and classification), from the line.
    fireEvent.click((await screen.findByRole("button", { name: "Use default" })))
    await waitFor(() => expect(mainWrites().at(-1)).toMatchObject({ method: "DELETE", status: 200, body: { expectedRevision: edited.revision } }))
    await editorShows(TEMPLATE("GLOBAL-OVERRIDE"))
    expect(await familyState()).toMatchObject({ state: "materialized", selection: { kind: "inherit" } })
    await waitFor(() => expect(editLine()).toBeNull())
    expect(useDefault()).toBeNull()
    expect(toolbarReset()).toBeNull()
    expect(toasts.error).toEqual([])
    expect(bar.dirty).toBe(settingsDirty)
    // The edit stays in the history.
    expect((await familyVersions()).versions.filter((version) => version.content === TEMPLATE("BOOK-EDIT"))).toHaveLength(1)
  })

  /** The Reset recovery below the toolbar, where no edit is active: its existing label, no "Using your edit.". */
  const recoveryReset = () => screen.queryByRole("button", { name: /^Reset$/ })
  const bookPromptFile = (relative: string, content: string) => {
    const file = path.join(booksDir, label, "prompts", relative)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, content)
  }

  it("a legacy (never materialized) family with a book prompt file keeps Reset below the toolbar, with no edit line; Reset publishes inherit on the read's revision and keeps the book file's text in history", async () => {
    bookPromptFile(`openai_gpt_6_luna/${MAIN}.liquid`, TEMPLATE("LEGACY-BOOK"))
    const legacy = await familyState()
    expect(legacy).toMatchObject({ state: "legacy", selection: null })
    // The book file is what this model reads (D's existing Reset condition: a book prompt is shown).
    expect(await stored(LUNA)).toMatchObject({ content: TEMPLATE("LEGACY-BOOK"), source: "book" })
    render(tree())
    await waitFor(async () => expect((await editor()).value.length).toBeGreaterThan(0))
    await waitFor(() => expect.soft(recoveryReset(), "Reset reachable for a legacy book prompt").not.toBeNull())
    expect(editLine(), "no active edit is claimed").toBeNull()
    expect(useDefault()).toBeNull()

    fireEvent.click(await screen.findByRole("button", { name: /^Reset$/ }))
    await waitFor(() => expect(mainWrites().at(-1)).toMatchObject({ method: "DELETE", status: 200, body: { expectedRevision: legacy.revision } }))
    expect(mainWrites()).toHaveLength(1)
    await editorShows(TEMPLATE(`${MAIN}:LUNA`))
    expect(await familyState()).toMatchObject({ state: "materialized", selection: { kind: "inherit" } })
    await waitFor(() => expect(recoveryReset()).toBeNull())
    expect(editLine()).toBeNull()
    expect(toasts.error).toEqual([])
    expect((await familyVersions()).versions.some((version) => version.content === TEMPLATE("LEGACY-BOOK")), "the book file's text is kept in history").toBe(true)
  })

  it("an unresolved family keeps its conflict text and a reachable Reset below the toolbar, with no edit line; Reset resolves to inherit on the read's revision and keeps every candidate in history", async () => {
    bookPromptFile(`${MAIN}.liquid`, TEMPLATE("CANDIDATE-GENERIC"))
    bookPromptFile(`openai_gpt_6_other/${MAIN}.liquid`, TEMPLATE("CANDIDATE-OTHER"))
    // D's own unresolved migration outcome, published by the family service as admission would.
    const legacy = await familyState()
    materializeBookPromptFamily(familyRoot(booksDir, label), MAIN, familyContext(promptsDir, LUNA, undefined), legacy.revision, ({ copies }) => ({
      kind: "migration-unresolved",
      snapshot: [
        { candidate: { kind: "generic" }, copy: copies.findIndex((copy) => copy.source.location === "flat") },
        { candidate: { kind: "model", modelId: OTHER }, copy: copies.findIndex((copy) => copy.source.location === "model-folder") },
      ],
    }))
    const unresolved = await familyState()
    expect(unresolved).toMatchObject({ state: "unresolved", selection: { kind: "unresolved" } })
    render(tree())
    await screen.findByText("Save, Reset or restore a version to resolve it.")
    await waitFor(() => expect.soft(recoveryReset(), "Reset reachable for an unresolved family").not.toBeNull())
    expect(editLine(), "no version is claimed active").toBeNull()
    expect(useDefault()).toBeNull()

    fireEvent.click(await screen.findByRole("button", { name: /^Reset$/ }))
    await waitFor(() => expect(mainWrites().at(-1)).toMatchObject({ method: "DELETE", status: 200, body: { expectedRevision: unresolved.revision } }))
    expect(mainWrites()).toHaveLength(1)
    await editorShows(TEMPLATE(`${MAIN}:LUNA`))
    expect(await familyState()).toMatchObject({ state: "materialized", selection: { kind: "inherit" } })
    await waitFor(() => expect(screen.queryByText("Save, Reset or restore a version to resolve it.")).toBeNull())
    expect(recoveryReset()).toBeNull()
    expect(editLine()).toBeNull()
    expect(toasts.error).toEqual([])
    const kept = (await familyVersions()).versions.map((version) => version.content)
    expect(kept).toEqual(expect.arrayContaining([TEMPLATE("CANDIDATE-GENERIC"), TEMPLATE("CANDIDATE-OTHER")]))
  })
})
