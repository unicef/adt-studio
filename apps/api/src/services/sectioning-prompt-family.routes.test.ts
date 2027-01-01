// Route-level acceptance of the managed book Sectioning prompt family
// (SPEC-0011 slice D, #1368). Real Hono prompt and stage routes, real book
// storage, Liquid prompts and LLM client; only the provider is an offline HTTP
// endpoint (same pattern as sectioning-admitted-prompts.test.ts).
//
// The legacy blocks assert that every prompt name other than `page_sectioning`
// keeps its existing behaviour. The acceptance blocks assert the contract for
// `page_sectioning`: revision-checked Save, Use default and Restore on the typed
// prompt-family wire, legacy divergence and its explicit acceptance, receipts
// and post-commit observation, and the Sectioning run that consumes the
// selection.
import { createHash } from "node:crypto"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { createServer, type Server } from "node:http"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { Hono } from "hono"
import { createBookStorage, writeSectioningLifecycle, type Storage } from "@adt/storage"
import { DEFAULT_BASE_PROMPT_MODEL_ID, PIPELINE, PromptFamilyReadMetadata, PromptFamilyRestoreInventory, PromptFamilyRestorePreview, PromptFamilyWriteErrorBody, PromptFamilyWriteSuccessMetadata, type PromptFamilyRestoreTarget } from "@adt/types"
import { createStageRoutes } from "../routes/stages.js"
import { createPromptRoutes } from "../routes/prompts.js"
import { createStageRunner } from "./stage-runner.js"
import { admitSectioningPrompts, familyContext, familyRoot } from "./page-sectioning-prompt-family.js"
import { materializeBookPromptFamily } from "@adt/storage/internal/book-prompt-family"
import { sectioningPromptRequests, sectioningReplacementSignature, loadBookConfig } from "@adt/pipeline"
import { createStageService } from "./stage-service.js"
import { createBookEventBus } from "./book-event-bus.js"
import { createPageErrorDecisions } from "./page-error-decisions.js"
import { errorHandler } from "../middleware/error-handler.js"

const label = "book"
const SOL = "custom:sol", LUNA = "custom:luna"
let root: string, promptsDir: string, configPath: string, server: Server, baseUrl: string, app: Hono
let service: ReturnType<typeof createStageService>
let sent: string[]
const errors: string[] = []
const template = (src: string) => `{% chat role: "user" %}sectioning fixture src=${src} page=[{{ page.pageNumber }}|{{ page.text }}]{% endchat %}`
const bookPrompts = () => path.join(root, label, "prompts")
const read = <T>(fn: (storage: Storage) => T) => { const s = createBookStorage(label, root); try { return fn(s) } finally { s.close() } }
const json = { "Content-Type": "application/json" }
const promptUrl = (model?: string) => `/books/${label}/prompts/page_sectioning${model ? `?model=${encodeURIComponent(model)}` : ""}`
const save = (content: string, model?: string, extra: Record<string, unknown> = {}) =>
  app.request(promptUrl(model), { method: "PUT", headers: json, body: JSON.stringify({ content, ...extra }) })
const writeConfig = (sectioningModel: string) => fs.writeFileSync(configPath, "role_types:\n  text: Text\nstructure_types:\n  group: Group\nsection_types:\n  text: Text section\n"
  + `default_model: ${LUNA}\nconcurrency: 1\npage_sectioning:\n  mode: page\n  model: ${sectioningModel}\n  max_retries: 0\n  max_refinements: 0\n`)
const settled = () => vi.waitFor(() => expect(["running", "cancelling", "queued"]).not.toContain(service.getStatus(label).active?.status ?? "settled"), { timeout: 15_000 })
const runSectioning = async () => {
  const response = await app.request(`/books/${label}/stages/run`, { method: "POST", headers: { ...json, "X-Custom-Base-URL": baseUrl },
    body: JSON.stringify({ fromStage: "sectioning", toStage: "sectioning", pageErrorPolicy: "stop" }) })
  expect(response.status, await response.clone().text()).toBe(200)
  await settled()
}
const sentSource = () => sent.map((text) => /src=([A-Z_-]+)/.exec(text)?.[1] ?? "none")
const allFiles = (dir: string): string[] => !fs.existsSync(dir) ? [] : fs.readdirSync(dir, { withFileTypes: true })
  .flatMap((e) => e.isDirectory() ? allFiles(path.join(dir, e.name)) : [path.join(dir, e.name)])
const bytesAnywhere = (needle: string) => allFiles(path.join(root, label)).filter((f) => fs.readFileSync(f, "utf8").includes(needle))

beforeEach(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "d-family-baseline-"))
  promptsDir = path.join(root, "prompts"); fs.mkdirSync(promptsDir)
  configPath = path.join(root, "config.yaml")
  writeConfig(SOL)
  fs.writeFileSync(path.join(promptsDir, "page_sectioning.liquid"), template("SHIPPED_GENERIC"))
  fs.writeFileSync(path.join(promptsDir, "custom_prompt.liquid"), template("SHIPPED_CUSTOM"))
  read((s) => {
    s.putExtractedPage({ pageId: "p1", pageNumber: 1, text: "Text p1", images: [], positionedText: { drawItems: [], pageWidth: 100, pageHeight: 100, renderWidth: 100, renderHeight: 100 },
      pageImage: { pageId: "p1", imageId: "p1_page", buffer: Buffer.from("px-p1"), hash: "px-p1", width: 100, height: 100, format: "png" } })
    s.putNodeData("image-filtering", "p1", { images: [] })
    s.putNodeData("book-outline", "book", { reasoning: "", entries: [], styleClusters: [] })
    for (const step of PIPELINE.find((stage) => stage.name === "extract")!.steps) s.markStepCompleted(step.name)
  })
  writeSectioningLifecycle(path.join(root, label), "page", true)
  sent = []; errors.length = 0
  server = createServer(async (request, response) => {
    const chunks: Buffer[] = []
    for await (const chunk of request) chunks.push(Buffer.from(chunk))
    const body = JSON.parse(Buffer.concat(chunks).toString()) as { messages: Array<{ content: unknown }> }
    const text = body.messages.map((m) => typeof m.content === "string" ? m.content : JSON.stringify(m.content)).join("\n")
    sent.push(text)
    const page = /page=\[(\d+)\|([^\]]*)\]/.exec(text)
    response.writeHead(200, { "Content-Type": "application/json" })
    response.end(JSON.stringify({ id: "fixture", object: "chat.completion", created: 0, model: "fixture",
      choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: JSON.stringify({ reasoning: "sectioned",
        sections: [{ section_type: "text", background_color: "#ffffff", text_color: "#000000", page_number: Number(page?.[1] ?? 1), nodes: [{ role: "text", text: page?.[2] ?? "" }] }] }) } }],
      usage: { prompt_tokens: 5, completion_tokens: 8, total_tokens: 13 } }))
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  const address = server.address()
  if (!address || typeof address === "string") throw new Error("Missing HTTP listener")
  baseUrl = `http://127.0.0.1:${address.port}/v1`
  const bus = createBookEventBus()
  const decisions = createPageErrorDecisions(bus)
  service = createStageService(createStageRunner(), bus, decisions)
  bus.addGlobalListener((_label, event) => { if (event.type === "stage-run-error") errors.push(event.error) })
  app = new Hono().onError(errorHandler)
    .route("/", createStageRoutes(service, bus, decisions, root, promptsDir, "", configPath))
    .route("/", createPromptRoutes(promptsDir, root, configPath))
})
afterEach(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()))
  fs.rmSync(root, { recursive: true, force: true })
})

const customUrl = (model?: string) => `/books/${label}/prompts/custom_prompt${model ? `?model=${encodeURIComponent(model)}` : ""}`
const modelQuery = (model?: string) => (model ? `?model=${encodeURIComponent(model)}` : "")
type Source = { location: "flat"; variant: string | null } | { location: "model-folder"; folder: string } | { location: "versions"; variant: string | null; name: string }
/** The loose fields the typed wire removed: never at the top level of any family write body, never in `details`. */
const LOOSE = ["committed", "outcome", "postCommit", "diverged", "differingKeys", "current", "currentUnavailable"]
const expectNoLoose = (body: Record<string, unknown>) => { for (const key of LOOSE) expect(body, key).not.toHaveProperty(key) }
/** A read body: content beside `PromptFamilyReadMetadata`, validated with the shared schema. */
const asRead = (body: unknown) => {
  const metadata = PromptFamilyReadMetadata.parse(body)
  expectNoLoose(body as Record<string, unknown>)
  return { ...(body as { content: string; version?: string }), ...metadata }
}
type Read = ReturnType<typeof asRead>
const asSuccess = (body: unknown) => {
  const metadata = PromptFamilyWriteSuccessMetadata.parse(body)
  expectNoLoose(body as Record<string, unknown>)
  return { ...(body as { content?: string }), ...metadata }
}
const asError = (body: unknown) => {
  const parsed = PromptFamilyWriteErrorBody.parse(body)
  expect(Object.keys(parsed.details).every((key) => key === "publication" || key === "current")).toBe(true)
  expectNoLoose(body as Record<string, unknown>)
  if (parsed.details.current) PromptFamilyReadMetadata.parse(parsed.details.current)
  return parsed
}
const load = async (model?: string) => asRead(await (await app.request(promptUrl(model))).json())
const saveD = async (content: string, model?: string, extra: Record<string, unknown> = {}) =>
  save(content, model, { expectedRevision: (await load(model)).revision, ...extra })
const resetD = async (model?: string, extra: Record<string, unknown> = {}) =>
  app.request(promptUrl(model), { method: "DELETE", headers: json, body: JSON.stringify({ expectedRevision: (await load(model)).revision, ...extra }) })
const versionsD = async (model?: string) => await (await app.request(`/books/${label}/prompts/page_sectioning/versions${modelQuery(model)}`)).json() as { versions: Array<{ version: string; content: string; origin?: string }>; revision: string }
const inventory = async (model?: string) => {
  const res = await app.request(`/books/${label}/prompts/page_sectioning/restore-inventory${modelQuery(model)}`)
  expect(res.status, await res.clone().text()).toBe(200)
  return PromptFamilyRestoreInventory.parse(await res.json())
}
const preview = async (target: PromptFamilyRestoreTarget, model?: string) => {
  const res = await app.request(`/books/${label}/prompts/page_sectioning/restore-preview${modelQuery(model)}`, { method: "POST", headers: json, body: JSON.stringify(target) })
  return { status: res.status, preview: PromptFamilyRestorePreview.parse(await res.json()) }
}
/** `PromptFamilyRestoreRequest`: the URL names the version id, or `legacy` for a legacy file. */
const restoreTarget = (target: PromptFamilyRestoreTarget, expectedRevision: string, model?: string, extra: Record<string, unknown> = {}) =>
  app.request(`/books/${label}/prompts/page_sectioning/versions/${target.kind === "version" ? target.versionId : "legacy"}/current${modelQuery(model)}`,
    { method: "PUT", headers: json, body: JSON.stringify({ expectedRevision, target, ...(target.kind === "legacy" ? { acceptLegacyChanges: true } : {}), ...extra }) })
const srcOf = (text: string) => /src=([A-Z_-]+)/.exec(text)?.[1]
/** An old (pre-D) build's Save of the Sol variant, as v0.12.0 writes it. */
const oldBuildSave = (src: string, stamp = "20260601T000000000Z-001") => {
  const dir = path.join(bookPrompts(), ".versions", "page_sectioning__custom_sol")
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, `${stamp}.liquid`), template(src))
  fs.writeFileSync(path.join(dir, ".current"), `${stamp}.liquid\n`)
}
const store = () => path.join(bookPrompts(), ".prompt-store", "page_sectioning")
/** Use an outside edit: the legacy target a read or inventory issued, with the explicit acceptance. */
const restoreOutside = (source: Source, expectedRevision: string) => restoreTarget({ kind: "legacy", source }, expectedRevision, SOL)
const context = (requestedModelId: string | null, effectiveModelId: string) => ({ book: label, family: "page_sectioning", requestedModelId, effectiveModelId })

describe("legacy names are unchanged by D (custom prompt name, siblings, global)", () => {
  it("a custom book prompt keeps legacy Save (no revision), per-model .versions and destructive Use default", async () => {
    const res = await app.request(customUrl(SOL), { method: "PUT", headers: json, body: JSON.stringify({ content: template("CUSTOM_EDIT") }) })
    expect(res.status).toBe(200)
    expect(await res.json()).not.toHaveProperty("revision")
    expect(fs.readdirSync(path.join(bookPrompts(), ".versions", "custom_prompt__custom_sol"))).toContain(".current")
    expect(fs.existsSync(path.join(bookPrompts(), ".prompt-store"))).toBe(false)
    expect((await app.request(customUrl(SOL), { method: "DELETE" })).status).toBe(200)
    expect(bytesAnywhere("CUSTOM_EDIT")).toEqual([])
  })
})

describe("D acceptance for page_sectioning at the actual routes", () => {
  it("AC-5: the plain and task reads return the opaque revision of the same state", async () => {
    const plain = await load(SOL)
    expect(plain.revision).toMatch(/^pr1-[a-f0-9]{64}$/)
    const taskBody = await (await app.request(`/books/${label}/prompts/page_sectioning?task=page_sectioning`)).json() as { input: { model: { effective: string } } }
    const task = asRead(taskBody)
    expect(taskBody.input.model.effective).toBe(SOL)
    expect(task.revision).toBe(plain.revision)
    // The same context: the task's model, resolved exactly as a `?model=` read of it.
    expect(task.family.context).toEqual(context(SOL, SOL))
    expect(plain.family).toEqual({ context: context(SOL, SOL), revision: plain.revision, state: "legacy", generation: 0, selection: null, diverged: false, differingKeys: [], outsideChanges: [] })
  })

  it("AC-5: a Save without the loaded revision is 428 with the fresh read and changes nothing", async () => {
    const res = await save(template("NO_REVISION"))
    expect(res.status).toBe(428)
    const body = asError(await res.json())
    expect(body.code).toBe("PROMPT_REVISION_REQUIRED")
    expect(body.details.publication).toEqual({ outcome: "refused", request: context(null, DEFAULT_BASE_PROMPT_MODEL_ID), operation: "save", code: "PROMPT_REVISION_REQUIRED", error: body.error })
    // No token was presented, so none is echoed or fabricated.
    expect(body.details.publication).not.toHaveProperty("expectedRevision")
    expect(body.details.current?.revision).toMatch(/^pr1-/)
    expect(bytesAnywhere("NO_REVISION")).toEqual([])
  })

  it("a stale revision is 409 with the fresh read; nothing of the stale draft is written", async () => {
    const stale = (await load()).revision
    expect((await saveD(template("FIRST"))).status).toBe(200)
    const res = await save(template("STALE_DRAFT"), undefined, { expectedRevision: stale })
    expect(res.status).toBe(409)
    const raw = await res.json() as { details: { current: { content: string } } }
    const body = asError(raw)
    expect(body).toMatchObject({ code: "PROMPT_CONFLICT", details: { publication: { outcome: "refused", operation: "save", request: { book: label, family: "page_sectioning" }, expectedRevision: stale } } })
    // The schema parses the metadata; the content is the same separate read's.
    expect(srcOf(raw.details.current.content)).toBe("FIRST")
    expect(bytesAnywhere("STALE_DRAFT")).toEqual([])
  })

  it("AC-3: a book base edit wins across models once saved (shipped Sol variant present)", async () => {
    fs.mkdirSync(path.join(promptsDir, "custom_sol"))
    fs.writeFileSync(path.join(promptsDir, "custom_sol", "page_sectioning.liquid"), template("SHIPPED_SOL"))
    const res = await saveD(template("BOOK_BASE_EDIT"))
    expect(res.status).toBe(200)
    expect(asSuccess(await res.json()).publication).toMatchObject({ outcome: "published", postCommit: "matched", receipt: { request: { operation: "save" }, selection: { kind: "version", cause: "save" } } })
    await runSectioning()
    expect(errors).toEqual([])
    expect(sentSource()).toEqual(["BOOK_BASE_EDIT"])
  })

  it("AC-14: the first managed Save keeps the earlier legacy edit in the family history", async () => {
    fs.mkdirSync(path.join(bookPrompts(), ".versions", "page_sectioning"), { recursive: true })
    fs.writeFileSync(path.join(bookPrompts(), ".versions", "page_sectioning", "20260101T000000000Z-000.liquid"), template("LEGACY_BASE"))
    fs.writeFileSync(path.join(bookPrompts(), ".versions", "page_sectioning", ".current"), "20260101T000000000Z-000.liquid\n")
    expect((await saveD(template("NEW_SAVE"))).status).toBe(200)
    expect((await versionsD()).versions.map((v) => srcOf(v.content)).sort()).toEqual(["LEGACY_BASE", "NEW_SAVE"])
  })

  it("AC-9: Use default is non-destructive; every model's saved edit stays restorable", async () => {
    expect((await saveD(template("BOOK_SOL_FIRST"), SOL)).status).toBe(200)
    const reset = await resetD(SOL)
    expect(reset.status).toBe(200)
    expect(asSuccess(await reset.json()).publication).toMatchObject({ outcome: "published", receipt: { request: { operation: "reset" }, selection: { kind: "inherit", cause: "reset" } } })
    expect(bytesAnywhere("BOOK_SOL_FIRST").length).toBeGreaterThan(0)
    const listing = await versionsD(LUNA)
    const first = listing.versions.find((v) => v.content.includes("BOOK_SOL_FIRST"))!
    expect(first).toBeDefined()
    const restored = await restoreTarget({ kind: "version", versionId: first.version }, (await load()).revision)
    expect(restored.status, await restored.clone().text()).toBe(200)
    expect(asSuccess(await restored.json()).publication).toMatchObject({ outcome: "published", receipt: { selection: { kind: "version", cause: "restore", versionId: first.version } } })
    expect(srcOf((await load(LUNA)).content)).toBe("BOOK_SOL_FIRST")
  })

  it("transition §D: an off-model legacy Sol edit stays in history while Luna's first admission migrates to inherit", async () => {
    oldBuildSave("BOOK_SOL_EDIT")
    writeConfig(LUNA)
    await runSectioning()
    expect(errors).toEqual([])
    expect(sentSource()).toEqual(["SHIPPED_GENERIC"])
    expect(fs.existsSync(store())).toBe(true)
    expect((await versionsD(LUNA)).versions.some((v) => v.content.includes("BOOK_SOL_EDIT"))).toBe(true)
  })

  it("§164: a first admission whose migration is refused runs once on the read-only legacy projection", async () => {
    oldBuildSave("LEGACY_SOL")
    const mkdir = fs.mkdirSync.bind(fs)
    let attempts = 0
    vi.spyOn(fs, "mkdirSync").mockImplementation(((dir: fs.PathLike, options?: fs.MakeDirectoryOptions) => {
      if (path.basename(String(dir)).startsWith(".staging-")) { attempts++; throw Object.assign(new Error("EACCES"), { code: "EACCES" }) }
      return mkdir(dir, options as never)
    }) as never)
    await runSectioning()
    vi.restoreAllMocks()
    expect(errors).toEqual([])
    expect(attempts).toBe(1)
    expect(sentSource()).toEqual(["LEGACY_SOL"])
    expect(fs.existsSync(store())).toBe(false)
  })

  it("consent: the migration keeps the receipt; a managed Save, and a managed A→B→A, do not", async () => {
    oldBuildSave("CONSENTED")
    const receipt = () => read((storage) => sectioningReplacementSignature(storage, label, root, configPath, promptsDir))
    const legacy = receipt()
    const config = loadBookConfig(label, root, configPath)
    const admitted = admitSectioningPrompts(familyRoot(root, label), promptsDir, sectioningPromptRequests(config, null, true), config.base_prompt_model)
    expect(admitted.admission.kind).toBe("migrated")
    expect(receipt()).toBe(legacy)
    const migrated = (await load(SOL)).content
    expect((await saveD(template("CHANGED"), SOL)).status).toBe(200)
    expect(receipt()).not.toBe(legacy)
    expect((await saveD(migrated, SOL)).status).toBe(200)
    expect(srcOf((await load(SOL)).content)).toBe("CONSENTED")
    expect(receipt()).not.toBe(legacy)
  })

  it("consent: a byte-identical sibling selected instead is a new selection, before and after the migration", async () => {
    const receipt = () => read((storage) => sectioningReplacementSignature(storage, label, root, configPath, promptsDir))
    oldBuildSave("SAME", "20260601T000000000Z-001")
    oldBuildSave("SAME", "20260601T000000000Z-002")
    const second = receipt()
    const dir = path.join(bookPrompts(), ".versions", "page_sectioning__custom_sol")
    fs.writeFileSync(path.join(dir, ".current"), "20260601T000000000Z-001.liquid\n")
    const first = receipt()
    expect(first).not.toBe(second)
    const config = loadBookConfig(label, root, configPath)
    expect(admitSectioningPrompts(familyRoot(root, label), promptsDir, sectioningPromptRequests(config, null, true), config.base_prompt_model).admission.kind).toBe("migrated")
    expect(receipt()).toBe(first)
    expect(receipt()).not.toBe(second)
  })

  it("an old-build edit after migration: runs refuse before any provider call, a plain Save is 409, an explicit acceptance resolves", async () => {
    // Materialized by a managed Save (the run below is then the book's first, with pages to section).
    expect((await saveD(template("MIGRATED_SOL"), SOL)).status).toBe(200)
    oldBuildSave("OLDER_OUTSIDE", "20260701T000000000Z-000") // history of the same changed location
    oldBuildSave("OUTSIDE_EDIT", "20260701T000000000Z-001")
    // The run's admission cannot issue a replacement receipt for a diverged family: refused before any provider call.
    const refusedRun = await app.request(`/books/${label}/stages/run`, { method: "POST", headers: { ...json, "X-Custom-Base-URL": baseUrl },
      body: JSON.stringify({ fromStage: "sectioning", toStage: "sectioning", pageErrorPolicy: "stop" }) })
    expect(refusedRun.status).toBe(409)
    expect((await refusedRun.json() as { error: string }).error).toContain("changed outside this version of ADT Studio")
    expect(sent).toEqual([])
    const diverged = await load(SOL)
    expect(diverged.family).toMatchObject({ diverged: true, differingKeys: ["versions:custom_sol"] })
    // One selected file per changed location, with its fresh digest and length and no bytes.
    expect(diverged.family.outsideChanges).toHaveLength(1)
    const outside = diverged.family.outsideChanges[0]!
    expect(outside).not.toHaveProperty("content")
    expect(outside.source).toEqual({ location: "versions", variant: "custom_sol", name: "20260701T000000000Z-001.liquid" })
    expect(outside.byteLength).toBe(Buffer.byteLength(template("OUTSIDE_EDIT")))
    // The bytes come from the preview, bound to the same read revision.
    const shown = await preview({ kind: "legacy", source: outside.source }, SOL)
    expect(shown).toMatchObject({ status: 200, preview: { availability: "readable", revision: diverged.revision, content: template("OUTSIDE_EDIT") } })
    const plain = await saveD(template("PLAIN"), SOL)
    expect(plain.status).toBe(409)
    const refused = asError(await plain.json())
    expect(refused).toMatchObject({ code: "PROMPT_LEGACY_DIVERGED", details: { publication: { outcome: "refused", differingKeys: ["versions:custom_sol"] } } })
    // A legacy target without the literal acceptance is refused by the shared request schema.
    const unaccepted = await restoreTarget({ kind: "legacy", source: outside.source }, diverged.revision, SOL, { acceptLegacyChanges: undefined })
    expect(unaccepted.status).toBe(400)
    expect(asError(await unaccepted.json()).details.publication).toMatchObject({ outcome: "refused", expectedRevision: diverged.revision })
    // Same action: use the outside edit, named by the target the read issued, accepting it.
    const restore = await restoreOutside(outside.source, diverged.revision)
    expect(restore.status, await restore.clone().text()).toBe(200)
    const restored = asSuccess(await restore.json())
    expect(restored.publication).toMatchObject({ outcome: "published", postCommit: "matched", receipt: { request: { operation: "restore", expectedRevision: diverged.revision }, selection: { kind: "version", cause: "restore" } } })
    expect(restored.family).toMatchObject({ diverged: false })
    expect((await versionsD()).versions.filter((v) => v.origin === "legacy-snapshot" && srcOf(v.content) === "OUTSIDE_EDIT").length).toBeGreaterThan(0)
    sent = []
    await runSectioning()
    expect(errors).toEqual([])
    expect(sentSource()).toEqual(["OUTSIDE_EDIT"])
  })

  it("a change committed while an old build writes is reported committed and diverged, never as nothing saved", async () => {
    expect((await saveD(template("BEFORE"), SOL)).status).toBe(200)
    const revision = (await load(SOL)).revision
    const rename = fs.renameSync.bind(fs)
    vi.spyOn(fs, "renameSync").mockImplementation(((from: fs.PathLike, to: fs.PathLike) => {
      if (path.basename(String(from)).startsWith("current.json.")) oldBuildSave("RACING")
      return rename(from, to)
    }) as never)
    const res = await save(template("COMMITTED"), SOL, { expectedRevision: revision })
    vi.restoreAllMocks()
    expect(res.status).toBe(200)
    const body = asSuccess(await res.json())
    if (body.publication.outcome !== "published") throw new Error("expected published")
    expect(body.publication).toMatchObject({ outcome: "published", postCommit: "diverged", receipt: { request: { ...context(SOL, SOL), operation: "save", expectedRevision: revision } } })
    // The receipt is the publication's own, not the later read: same selection and generation, but the later
    // read beside it (which already sees the outside write) carries a different revision than the one published.
    const receipt = body.publication.receipt
    expect(body.family?.selection?.selectionId).toBe(receipt.selection.selectionId)
    expect(body.family?.generation).toBe(receipt.selection.generation)
    expect(body.revision).not.toBe(receipt.committedRevision)
    expect(body.family?.diverged).toBe(true)
    const next = await load(SOL)
    expect(next.revision).toBe(body.revision)
    expect(srcOf(next.content)).toBe("COMMITTED")
  })

  it("a publication whose re-observation fails is reported committed with postCommit failed, never as nothing saved", async () => {
    expect((await saveD(template("BEFORE"), SOL)).status).toBe(200)
    const revision = (await load(SOL)).revision
    const rename = fs.renameSync.bind(fs)
    vi.spyOn(fs, "renameSync").mockImplementation(((from: fs.PathLike, to: fs.PathLike) => {
      // A model folder the observer cannot record (not lower case): the re-observation fails.
      if (path.basename(String(from)).startsWith("current.json.")) {
        fs.mkdirSync(path.join(bookPrompts(), "Custom_Upper"))
        fs.writeFileSync(path.join(bookPrompts(), "Custom_Upper", "page_sectioning.liquid"), template("UNRECORDABLE"))
      }
      return rename(from, to)
    }) as never)
    const res = await save(template("COMMITTED"), SOL, { expectedRevision: revision })
    vi.restoreAllMocks()
    expect(res.status).toBe(200)
    const body = asSuccess(await res.json())
    expect(body.publication).toMatchObject({ outcome: "published", postCommit: "failed" })
    // The later read fails too (the same unrecordable folder): its content, revision and family are all absent.
    expect(body).not.toHaveProperty("revision")
    expect(body).not.toHaveProperty("family")
    expect(body).not.toHaveProperty("content")
  })

  it("an unknown outcome is reported as unknown even when the write did commit; never as refused or nothing saved", async () => {
    expect((await saveD(template("BEFORE"), SOL)).status).toBe(200)
    const revision = (await load(SOL)).revision
    const rename = fs.renameSync.bind(fs)
    vi.spyOn(fs, "renameSync").mockImplementation(((from: fs.PathLike, to: fs.PathLike) => {
      rename(from, to)
      if (path.basename(String(from)).startsWith("current.json.")) throw Object.assign(new Error("EIO after rename"), { code: "EIO" })
    }) as never)
    const res = await save(template("MAYBE"), SOL, { expectedRevision: revision })
    vi.restoreAllMocks()
    expect(res.status).toBe(500)
    const raw = await res.json() as Record<string, unknown>
    const body = asError(raw)
    expect(body.details.publication).toMatchObject({ outcome: "unknown", operation: "save", expectedRevision: revision, request: context(SOL, SOL) })
    expect(raw).not.toHaveProperty("publication")
    // It did commit: reporting it as refused would have been false.
    expect(srcOf((await load(SOL)).content)).toBe("MAYBE")
  })

  it("a Save of the selected bytes is a noop: the full request, the store's unchanged state under the presented revision and the real postCommit", async () => {
    expect((await saveD(template("SAME_BYTES"), SOL)).status).toBe(200)
    const before = await load(SOL)
    const res = await save(template("SAME_BYTES"), SOL, { expectedRevision: before.revision })
    expect(res.status).toBe(200)
    const body = asSuccess(await res.json())
    expect(body.publication).toEqual({
      outcome: "noop",
      request: { ...context(SOL, SOL), operation: "save", expectedRevision: before.revision },
      state: { ...before.family },
      postCommit: "matched",
    })
    expect(body.revision).toBe(before.revision)
  })

  it("a refusal whose separate read fails omits details.current (never null) and grants no token", async () => {
    expect((await saveD(template("BEFORE"), SOL)).status).toBe(200)
    const revision = (await load(SOL)).revision
    // A model folder the observer cannot record: every read of the family now fails closed.
    fs.mkdirSync(path.join(bookPrompts(), "Custom_Upper"))
    fs.writeFileSync(path.join(bookPrompts(), "Custom_Upper", "page_sectioning.liquid"), template("UNRECORDABLE"))
    expect((await app.request(promptUrl(SOL))).status).toBe(409)
    const res = await save(template("REFUSED"), SOL, { expectedRevision: revision })
    expect(res.status).toBe(409)
    const raw = await res.json() as { details: Record<string, unknown> }
    const body = asError(raw)
    expect(body.details.publication).toMatchObject({ outcome: "refused", expectedRevision: revision })
    expect(raw.details).not.toHaveProperty("current")
    expect(bytesAnywhere("REFUSED")).toEqual([])
  })

  it("a Restore whose body target does not match the URL is refused; a malformed token is not echoed", async () => {
    expect((await saveD(template("ONE"), SOL)).status).toBe(200)
    const read = await load(SOL)
    const versionId = read.family.selection?.kind === "version" ? read.family.selection.versionId : ""
    const other = "00000000-0000-4000-8000-000000000000"
    const mismatch = await app.request(`/books/${label}/prompts/page_sectioning/versions/${other}/current?model=${encodeURIComponent(SOL)}`,
      { method: "PUT", headers: json, body: JSON.stringify({ expectedRevision: read.revision, target: { kind: "version", versionId } }) })
    expect(mismatch.status).toBe(400)
    expect(asError(await mismatch.json()).details.publication).toMatchObject({ outcome: "refused", code: "PROMPT_INVALID_INPUT", expectedRevision: read.revision })
    const malformed = await save(template("TWO"), SOL, { expectedRevision: "not-a-revision" })
    expect(malformed.status).toBe(400)
    expect(asError(await malformed.json()).details.publication).not.toHaveProperty("expectedRevision")
    const missing = await preview({ kind: "version", versionId: other }, SOL)
    expect(missing).toMatchObject({ status: 404, preview: { availability: "unavailable" } })
    expect(missing.preview).not.toHaveProperty("revision")
  })

  it("an unresolved family reads its recorded candidates verbatim, claims no selected version, and each candidate is a previewable Restore target", async () => {
    fs.mkdirSync(path.join(bookPrompts(), "custom_luna"), { recursive: true })
    fs.writeFileSync(path.join(bookPrompts(), "page_sectioning.liquid"), template("LEGACY_FLAT"))
    fs.writeFileSync(path.join(bookPrompts(), "custom_luna", "page_sectioning.liquid"), template("LEGACY_LUNA"))
    // The migration's unresolved outcome, published by the family service as admission would.
    const legacy = await load(SOL)
    const published = materializeBookPromptFamily(familyRoot(root, label), "page_sectioning", familyContext(promptsDir, SOL, undefined), legacy.revision, ({ copies }) => ({
      kind: "migration-unresolved",
      snapshot: [
        { candidate: { kind: "generic" }, copy: copies.findIndex((copy) => copy.source.location === "flat") },
        { candidate: { kind: "model", modelId: LUNA }, copy: copies.findIndex((copy) => copy.source.location === "model-folder") },
      ],
    }))
    expect(published.state.state).toBe("unresolved")
    const read = await load(SOL)
    expect(read.family.state).toBe("unresolved")
    expect(read.family.selection).toMatchObject({ kind: "unresolved", cause: "migration-unresolved" })
    const snapshot = published.state.state === "unresolved" ? published.state.selection.snapshot : []
    expect(read.family.candidates).toEqual(snapshot)
    expect(read).not.toHaveProperty("version")
    const listed = await inventory(SOL)
    expect(listed.revision).toBe(read.revision)
    for (const candidate of snapshot) {
      expect(listed.entries.map((entry) => entry.target)).toContainEqual({ kind: "version", versionId: candidate.versionId })
      const shown = await preview({ kind: "version", versionId: candidate.versionId }, SOL)
      expect(shown).toMatchObject({ status: 200, preview: { availability: "readable", revision: read.revision } })
    }
    // Resolving it is an explicit Restore of one candidate.
    const res = await restoreTarget({ kind: "version", versionId: snapshot[1]!.versionId }, read.revision, SOL)
    expect(res.status, await res.clone().text()).toBe(200)
    expect(asSuccess(await res.json()).family).toMatchObject({ state: "materialized" })
    expect(srcOf((await load(SOL)).content)).toBe("LEGACY_LUNA")
  })

  it("R1: an acceptance after the outside edit was reverted is a plain conflict to reload, not a divergence; a still-diverged plain change stays a divergence", async () => {
    expect((await saveD(template("MANAGED"), SOL)).status).toBe(200)
    oldBuildSave("OUTSIDE_EDIT", "20260701T000000000Z-001")
    const diverged = await load(SOL)
    expect(diverged.family.diverged).toBe(true)
    // Control: a plain change while still diverged is the divergence refusal, with the write's own keys.
    const plain = await save(template("PLAIN"), SOL, { expectedRevision: diverged.revision })
    expect(plain.status).toBe(409)
    expect(asError(await plain.json()).details.publication).toMatchObject({ outcome: "refused", code: "PROMPT_LEGACY_DIVERGED", differingKeys: ["versions:custom_sol"] })
    // The old build's edit is reverted; the draft's acceptance now has nothing to accept.
    fs.rmSync(path.join(bookPrompts(), ".versions"), { recursive: true, force: true })
    const res = await save(template("ACCEPTED_DRAFT"), SOL, { expectedRevision: diverged.revision, acceptLegacyChanges: true })
    expect(res.status).toBe(409)
    const body = asError(await res.json())
    expect(body.details.publication).toMatchObject({ outcome: "refused", code: "PROMPT_CONFLICT", operation: "save", expectedRevision: diverged.revision })
    expect(body.details.publication).not.toHaveProperty("differingKeys")
    expect(body.error).toMatch(/reload/i)
    expect(body.details.current?.family.diverged).toBe(false)
    expect(bytesAnywhere("ACCEPTED_DRAFT")).toEqual([])
  })

  it("R1: a legacy Restore target that vanished while the family stays diverged is a plain conflict to reload, with no differing keys", async () => {
    expect((await saveD(template("MANAGED"), SOL)).status).toBe(200)
    fs.writeFileSync(path.join(bookPrompts(), "page_sectioning.liquid"), template("OUTSIDE_FLAT"))
    oldBuildSave("OUTSIDE_SOL", "20260701T000000000Z-002")
    const read = await load(SOL)
    const target = read.family.outsideChanges.find((change) => change.source.location === "versions")!.source
    fs.rmSync(path.join(bookPrompts(), ".versions"), { recursive: true, force: true })
    expect((await load(SOL)).family.diverged).toBe(true) // the flat edit remains
    const generation = (await load(SOL)).family.generation
    const res = await restoreOutside(target, read.revision)
    expect(res.status).toBe(409)
    const body = asError(await res.json())
    expect(body.details.publication).toMatchObject({ outcome: "refused", code: "PROMPT_CONFLICT", operation: "restore", expectedRevision: read.revision })
    expect(body.details.publication).not.toHaveProperty("differingKeys")
    expect(body.error).toMatch(/reload/i)
    // Nothing was published: the same generation, and the history has no copy of the vanished file.
    expect((await load(SOL)).family.generation).toBe(generation)
    expect((await versionsD()).versions.some((v) => srcOf(v.content) === "OUTSIDE_SOL")).toBe(false)
  })

  it("R2: a non-canonically configured task model reads the canonical context and revision, and a Save with the task read's revision publishes", async () => {
    writeConfig("CUSTOM:sol")
    const taskBody = await (await app.request(`/books/${label}/prompts/page_sectioning?task=page_sectioning`)).json() as { input: { model: { effective: string; promptModelId: string | null } } }
    const task = asRead(taskBody)
    // `input.model` is the book-family capture's own report (it normalizes the configured id itself); the route passes the raw config value to it.
    const plain = await load(SOL)
    expect(task.family.context).toEqual(plain.family.context)
    expect(task.family.context).toEqual(context(SOL, SOL))
    expect(task.revision).toBe(plain.revision)
    const model = taskBody.input.model.promptModelId ?? SOL
    const res = await save(template("FROM_TASK_READ"), model, { expectedRevision: task.revision })
    expect(res.status, await res.clone().text()).toBe(200)
    const body = asSuccess(await res.json())
    expect(body.publication).toMatchObject({ outcome: "published", receipt: { request: { ...task.family.context, operation: "save", expectedRevision: task.revision } } })
  })

  it("a book-level base prompt model is the family's base, as the stage runs it: reads, writes, history, Restore and the admitted capture agree", async () => {
    // The global config sets no base (so it is DEFAULT_BASE_PROMPT_MODEL_ID); the book sets its own, and the
    // task model is the global base. The stage resolves every model against the book-merged base.
    const GLOBAL_BASE = DEFAULT_BASE_PROMPT_MODEL_ID, BOOK_BASE = "openai:gpt-6-luna"
    expect(GLOBAL_BASE).toBe("openai:gpt-5.4")
    fs.writeFileSync(path.join(root, label, "config.yaml"), `base_prompt_model: ${BOOK_BASE}\npage_sectioning:\n  model: ${GLOBAL_BASE}\n`)
    expect(loadBookConfig(label, root, configPath).base_prompt_model).toBe(BOOK_BASE)
    const admitted = () => {
      const config = loadBookConfig(label, root, configPath)
      const requests = sectioningPromptRequests(config, null, true)
      expect(requests.find((entry) => entry.name === "page_sectioning")?.modelId).toBe(GLOBAL_BASE)
      return admitSectioningPrompts(familyRoot(root, label), promptsDir, requests, config.base_prompt_model).captured.fact!
    }
    const sha = (text: string) => createHash("sha256").update(text, "utf8").digest("hex")
    const taskModel = context(GLOBAL_BASE, GLOBAL_BASE)

    // Task read and plain read of the same model: one context, one revision, the capture's own model.
    const taskBody = await (await app.request(`/books/${label}/prompts/page_sectioning?task=page_sectioning`)).json() as { input: { model: { promptModelId: string | null } } }
    const task = asRead(taskBody)
    expect(taskBody.input.model.promptModelId).toBe(GLOBAL_BASE)
    expect(task.family.context).toEqual(taskModel)
    const plain = await load(GLOBAL_BASE)
    expect(plain.family.context).toEqual(taskModel)
    expect(plain.revision).toBe(task.revision)
    // No model: the book's base, not the global one.
    expect((await load()).family.context).toEqual(context(null, BOOK_BASE))

    // Save on the task read's revision: the receipt is bound to exactly what the client sent and the stage admits.
    const saved = template("BOOK_BASE_TASK_MODEL")
    const res = await save(saved, GLOBAL_BASE, { expectedRevision: task.revision })
    expect(res.status, await res.clone().text()).toBe(200)
    const body = asSuccess(await res.json())
    if (body.publication.outcome !== "published") throw new Error("expected published")
    expect(body.publication).toMatchObject({ postCommit: "matched", receipt: { request: { ...taskModel, operation: "save", expectedRevision: task.revision }, selection: { kind: "version", cause: "save" } } })
    const savedVersion = (body.publication.receipt.selection as { versionId: string }).versionId
    expect(body.family?.context).toEqual(taskModel)
    const history = await versionsD(GLOBAL_BASE)
    expect(history.versions.find((v) => v.version === savedVersion)).toMatchObject({ content: saved, savedModel: GLOBAL_BASE })
    // The stage's own admission capture serves those bytes for that model.
    const fact = admitted()
    expect(fact.modelId).toBe(GLOBAL_BASE)
    expect(fact.served).toEqual({ kind: "version", versionId: savedVersion, legacySource: null, contentSha256: sha(saved) })
    expect((await load(GLOBAL_BASE)).content).toBe(saved)

    // Inventory, preview, Use default and Restore: the same authoritative context.
    const listed = await inventory(GLOBAL_BASE)
    expect(listed.context).toEqual(taskModel)
    const afterSave = await load(GLOBAL_BASE)
    expect(listed.revision).toBe(afterSave.revision)
    const target = { kind: "version" as const, versionId: savedVersion }
    const shown = await preview(target, GLOBAL_BASE)
    expect(shown.status).toBe(200)
    expect(shown.preview).toMatchObject({ context: taskModel, revision: afterSave.revision, content: saved })
    expect((await inventory()).context).toEqual(context(null, BOOK_BASE))
    const reset = await resetD(GLOBAL_BASE)
    expect(reset.status, await reset.clone().text()).toBe(200)
    expect(asSuccess(await reset.json()).publication).toMatchObject({ outcome: "published", postCommit: "matched", receipt: { request: { ...taskModel, operation: "reset" }, selection: { kind: "inherit", cause: "reset" } } })
    expect(admitted().served.kind).toBe("inherit")
    const beforeRestore = await load(GLOBAL_BASE)
    const restored = await restoreTarget(target, beforeRestore.revision, GLOBAL_BASE)
    expect(restored.status, await restored.clone().text()).toBe(200)
    expect(asSuccess(await restored.json()).publication).toMatchObject({ outcome: "published", postCommit: "matched", receipt: { request: { ...taskModel, operation: "restore", expectedRevision: beforeRestore.revision }, selection: { kind: "version", cause: "restore", versionId: savedVersion } } })
    expect(admitted().served).toMatchObject({ kind: "version", versionId: savedVersion, contentSha256: sha(saved) })

    // Controls: another prompt name keeps its legacy handler and the global base (a global-base query is its flat file).
    const custom = await app.request(customUrl(GLOBAL_BASE), { method: "PUT", headers: json, body: JSON.stringify({ content: template("CUSTOM_GLOBAL_BASE") }) })
    expect(custom.status, await custom.clone().text()).toBe(200)
    const customRead = await (await app.request(customUrl())).json() as { content: string; modelId: string | null }
    expect(srcOf(customRead.content)).toBe("CUSTOM_GLOBAL_BASE")
    expect(customRead.modelId).toBeNull()
  })

  it("R3: a noop whose same-call re-observation sees an old-build write answers postCommit diverged, beside a diverged later read", async () => {
    expect((await saveD(template("SAME_BYTES"), SOL)).status).toBe(200)
    const root = bookPrompts()
    const revision = (await load(SOL)).revision
    const readdir = fs.readdirSync.bind(fs)
    let injected = 0
    // An old build writes after `prepare`, exactly when the same call re-observes the legacy files (its stack frame).
    vi.spyOn(fs, "readdirSync").mockImplementation(((dir: fs.PathLike, options?: unknown) => {
      const listsRoot = path.resolve(String(dir)) === root || path.resolve(String(dir)) === fs.realpathSync(root)
      if (listsRoot && injected === 0 && (new Error().stack ?? "").includes("observeAfter")) { injected++; oldBuildSave("AFTER_PREPARE", "20260701T000000000Z-003") }
      return readdir(dir, options as never)
    }) as never)
    const res = await save(template("SAME_BYTES"), SOL, { expectedRevision: revision })
    vi.restoreAllMocks()
    expect(injected).toBe(1)
    expect(res.status).toBe(200)
    const body = asSuccess(await res.json())
    expect(body.publication).toMatchObject({ outcome: "noop", state: { diverged: false, revision }, postCommit: "diverged", request: { operation: "save", expectedRevision: revision } })
    expect(body.family?.diverged).toBe(true)
  })

  it.each([
    ["flat base file", (): Source => ({ location: "flat", variant: null }), () => fs.writeFileSync(path.join(bookPrompts(), "page_sectioning.liquid"), template("OUTSIDE_FLAT"))],
    ["another model's folder", (): Source => ({ location: "model-folder", folder: "custom_luna" }), () => {
      fs.mkdirSync(path.join(bookPrompts(), "custom_luna"), { recursive: true })
      fs.writeFileSync(path.join(bookPrompts(), "custom_luna", "page_sectioning.liquid"), template("OUTSIDE_FOLDER"))
    }],
    ["another variant's versions", (): Source => ({ location: "versions", variant: "custom_luna", name: "20260801T000000000Z-001.liquid" }), () => {
      const dir = path.join(bookPrompts(), ".versions", "page_sectioning__custom_luna")
      fs.mkdirSync(dir, { recursive: true })
      fs.writeFileSync(path.join(dir, "20260801T000000000Z-001.liquid"), template("OUTSIDE_VARIANT"))
      fs.writeFileSync(path.join(dir, ".current"), "20260801T000000000Z-001.liquid\n")
    }],
  ])("use an outside edit in a %s: the server-issued source resolves, and every changed location is retained", async (_case, sourceOf, write) => {
    expect((await saveD(template("MANAGED"), SOL)).status).toBe(200)
    write()
    oldBuildSave("OUTSIDE_SOL", "20260701T000000000Z-009") // a second changed location, retained as well
    const read = await load(SOL)
    expect(read.family.diverged).toBe(true)
    const wanted = sourceOf()
    expect(read.family.outsideChanges.map((change) => change.source)).toContainEqual(wanted)
    // The typed inventory of the same revision offers every file of each changed location, each by a distinct identity.
    const listed = await inventory(SOL)
    expect(listed.revision).toBe(read.revision)
    const legacyTargets = listed.entries.flatMap((entry) => (entry.kind === "legacy" ? [entry.target.source] : []))
    expect(legacyTargets).toContainEqual(wanted)
    expect(legacyTargets).toContainEqual({ location: "versions", variant: "custom_sol", name: "20260701T000000000Z-009.liquid" })
    const shown = await preview({ kind: "legacy", source: wanted }, SOL)
    expect(shown.status).toBe(200)
    if (shown.preview.availability !== "readable") throw new Error("expected readable")
    expect(shown.preview.revision).toBe(read.revision)
    const res = await restoreOutside(wanted, read.revision)
    expect(res.status, await res.clone().text()).toBe(200)
    expect(asSuccess(await res.json()).publication).toMatchObject({ outcome: "published", receipt: { selection: { kind: "version", cause: "restore" } } })
    expect((await load(SOL)).content).toBe(shown.preview.content)
    const history = (await versionsD()).versions.filter((v) => v.origin === "legacy-snapshot").map((v) => srcOf(v.content))
    expect(history).toContain(srcOf(shown.preview.content))
    expect(history).toContain("OUTSIDE_SOL")
    // A stale target (the same identity after the files no longer differ) is a conflict, never a guess.
    const again = await load(SOL)
    const stale = await restoreOutside(wanted, again.revision)
    expect(stale.status).toBe(409)
    expect(asError(await stale.json()).details.publication).toMatchObject({ outcome: "refused", expectedRevision: again.revision })
    // Nothing is offered or previewable for it any more: unavailable, with no revision.
    const gone = await preview({ kind: "legacy", source: wanted }, SOL)
    expect(gone.status).toBe(404)
    expect(gone.preview).toMatchObject({ availability: "unavailable" })
    expect(gone.preview).not.toHaveProperty("revision")
  })
})

describe("a book without a prompts directory (read-only reads; only the writer's first materialization creates it)", () => {
  it("plain, task, versions and status reads leave the book unchanged and read legacy; the first Save creates the directory under the lease", async () => {
    const bookDir = path.join(root, label)
    expect(fs.existsSync(bookPrompts())).toBe(false)
    const before = allFiles(bookDir).sort()
    const plain = await app.request(promptUrl(SOL))
    expect(plain.status).toBe(200)
    expect(asRead(await plain.json()).family.state).toBe("legacy")
    // The typed inventory of a book with no prompts directory: no candidates, nothing written.
    expect((await inventory(SOL)).entries).toEqual([])
    expect((await app.request(`/books/${label}/prompts/page_sectioning?task=page_sectioning`)).status).toBe(200)
    expect((await app.request(`/books/${label}/prompts/page_sectioning/versions?model=${encodeURIComponent(SOL)}`)).status).toBe(200)
    expect((await app.request(`/books/${label}/step-status`)).status).toBe(200)
    read((storage) => sectioningReplacementSignature(storage, label, root, configPath, promptsDir))
    expect(fs.existsSync(bookPrompts())).toBe(false)
    expect(allFiles(bookDir).sort()).toEqual(before)
    expect((await saveD(template("FIRST_WRITE"), SOL)).status).toBe(200)
    expect(fs.statSync(bookPrompts()).isDirectory()).toBe(true)
    expect(fs.existsSync(store())).toBe(true)
  })
})
