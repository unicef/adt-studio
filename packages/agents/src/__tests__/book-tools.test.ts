import { describe, it, expect, afterEach, vi } from "vitest"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { createBookStorage } from "@adt/storage"
import { renderedSectionId, storyboardSourceWarnings } from "@adt/pipeline"
import { WebRenderingOutput, PageSectioningOutput, type PositionedTextOutput } from "@adt/types"
import { createBookTools } from "../tools/book-tools.js"

const dirs: string[] = []
afterEach(() => {
  vi.unstubAllGlobals()
  for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true })
  dirs.length = 0
})

function tempStorage() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "adt-agents-test-"))
  dirs.push(root)
  return createBookStorage("test-book", root)
}

function sectioningSection(
  sectionId: string,
  sectionType: string,
  isPruned = false,
) {
  return {
    sectionId,
    sectionType,
    backgroundColor: "#ffffff",
    textColor: "#000000",
    pageNumber: 1,
    isPruned,
    nodes: [],
  }
}

function renderingSection(sectionIndex: number, sectionType: string) {
  return {
    sectionIndex,
    sectionType,
    reasoning: "",
    html: `<section data-section-type="${sectionType}" data-id="pg001_s${sectionIndex}"></section>`,
  }
}

describe("createCustomSection — sectionIndex assignment", () => {
  it("indexes a new section by the sectioning-array length, not the rendering length (which has gaps from pruned sections)", async () => {
    const storage = tempStorage()
    const pageId = "pg001"

    // 3 sectioning sections; section index 1 is pruned, so renderPage would
    // skip it — the rendering array has only indices [0, 2] (length 2) while
    // the sectioning array has length 3. The pre-fix code used
    // rendering.sections.length (2), which collides with the existing section
    // at index 2. The fix uses the sectioning length (3).
    storage.putNodeData("page-sectioning", pageId, {
      reasoning: "seed",
      sections: [
        sectioningSection("pg001_sec000", "text_only"),
        sectioningSection("pg001_sec001", "text_only", true),
        sectioningSection("pg001_sec002", "text_only"),
      ],
    })
    storage.putNodeData("web-rendering", pageId, {
      sections: [
        { ...renderingSection(0, "text_only"), sectionId: "pg001_sec000" },
        { ...renderingSection(2, "text_only"), sectionId: "pg001_sec002" },
      ],
    })

    const { tools } = createBookTools({
      storage,
      bookLabel: "test-book",
      booksDir: "",
      promptsDir: "",
      credentials: {},
      restrictWritesToPageId: pageId,
      activityMode: "custom",
    })

    const html = `<section data-section-type="activity_custom_test" data-id="pg001_s3"><p data-id="pg001_s3_p">Q</p><script>window.adtRegisterCustomActivity(document.currentScript.closest('section'),{validate:()=>true});</script></section>`
    // The AI SDK tool signature is (args, options); our wrapper ignores options.
    const execute = tools.createCustomSection!.execute as (
      args: unknown,
      options: unknown,
    ) => Promise<{ ok: boolean; sectionIndex: number; sectionId: string }>
    const res = await execute(
      {
        pageId,
        sectionType: "activity_custom_test",
        html,
        reasoning: "test",
        activityAnswers: null,
      },
      {},
    )

    expect(res.ok).toBe(true)
    expect(res.sectionIndex).toBe(3)
    // The index is positional; the id is allocated above the page's high-water
    // mark (`_sec002`), so the two deliberately do not match.
    expect(res.sectionId).toBe("pg001_sec003")

    // The new section is appended to sectioning at index 3 (no overwrite).
    const sectioning = storage.getLatestNodeData("page-sectioning", pageId)!
      .data as { sections: Array<{ sectionId: string }> }
    expect(sectioning.sections).toHaveLength(4)
    expect(sectioning.sections[3]?.sectionId).toBe("pg001_sec003")

    // And the rendering keeps a single section at index 2 — the append did not
    // collide with the pre-existing section.
    const rendering = storage.getLatestNodeData("web-rendering", pageId)!
      .data as { sections: Array<{ sectionIndex: number }> }
    expect(
      rendering.sections.filter((s) => s.sectionIndex === 2),
    ).toHaveLength(1)
    expect(
      rendering.sections.filter((s) => s.sectionIndex === 3),
    ).toHaveLength(1)
  })

  it("returns a tool error (does not throw) when the custom section is missing its <script>", async () => {
    const storage = tempStorage()
    const pageId = "pg001"
    storage.putNodeData("page-sectioning", pageId, {
      reasoning: "seed",
      sections: [sectioningSection("pg001_sec000", "text_only")],
    })
    storage.putNodeData("web-rendering", pageId, {
      sections: [renderingSection(0, "text_only")],
    })

    const { tools, touchedPageIds } = createBookTools({
      storage,
      bookLabel: "test-book",
      booksDir: "",
      promptsDir: "",
      credentials: {},
      restrictWritesToPageId: pageId,
      activityMode: "custom",
    })

    const execute = tools.createCustomSection!.execute as (
      args: unknown,
      options: unknown,
    ) => Promise<{ ok: boolean; error?: string }>
    // No <script> → recoverable failure. The tool must return an error object
    // for the model to retry against, NOT throw (which would abort the run).
    const res = await execute(
      {
        pageId,
        sectionType: "activity_custom_test",
        html: `<section data-section-type="activity_custom_test" data-id="pg001_s1"></section>`,
        reasoning: "test",
        activityAnswers: null,
      },
      {},
    )

    expect(res.ok).toBe(false)
    expect(res.error).toMatch(/<script>/)
    // Nothing was written.
    expect(touchedPageIds.has(pageId)).toBe(false)
  })
})

describe("createCustomSection — sectionId allocation", () => {
  /** Append one custom activity section to `pageId`, returning its new id. */
  async function createSection(
    storage: ReturnType<typeof tempStorage>,
    pageId: string,
  ): Promise<string> {
    const { tools } = createBookTools({
      storage,
      bookLabel: "test-book",
      booksDir: "",
      promptsDir: "",
      credentials: {},
      restrictWritesToPageId: pageId,
      activityMode: "custom",
    })
    const execute = tools.createCustomSection!.execute as (
      args: unknown,
      options: unknown,
    ) => Promise<{ ok: boolean; sectionId: string; error?: string }>
    const res = await execute(
      {
        pageId,
        sectionType: "activity_custom_test",
        html: `<section data-section-type="activity_custom_test"><p>Q</p><script>window.adtRegisterCustomActivity(document.currentScript.closest('section'),{validate:()=>true});</script></section>`,
        reasoning: "test",
        activityAnswers: null,
      },
      {},
    )
    expect(res.error).toBeUndefined()
    expect(res.ok).toBe(true)
    return res.sectionId
  }

  it("does not reissue an id after a deletion leaves a gap in the array", async () => {
    const storage = tempStorage()
    const pageId = "pg001"
    storage.putNodeData("page-sectioning", pageId, {
      reasoning: "seed",
      sections: [sectioningSection("pg001_sec001", "text_only")],
    })
    storage.putNodeData("web-rendering", pageId, {
      sections: [renderingSection(0, "text_only")],
    })

    const first = await createSection(storage, pageId)
    expect(first).toBe("pg001_sec002")

    // Delete the original section the way the structural routes do: splice the
    // array, leave every survivor's id alone. The array is now length 1 again,
    // but `_sec002` is spent.
    const afterCreate = storage.getLatestNodeData("page-sectioning", pageId)!
      .data as { reasoning: string; sections: Array<{ sectionId: string }> }
    storage.putNodeData("page-sectioning", pageId, {
      ...afterCreate,
      sections: afterCreate.sections.slice(1),
    })

    // Pre-fix this minted `${pageId}_s1` a second time, because the id came
    // from `sections.length`. Two sections sharing an id are ambiguous in the
    // pages manifest and overwrite each other's `${sectionId}.html` on package.
    const second = await createSection(storage, pageId)
    expect(second).toBe("pg001_sec003")
    expect(second).not.toBe(first)

    const sectioning = storage.getLatestNodeData("page-sectioning", pageId)!
      .data as { sections: Array<{ sectionId: string }> }
    const ids = sectioning.sections.map((s) => s.sectionId)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it("allocates canonical `_secNNN` ids, so previews and bundles can resolve them", async () => {
    const storage = tempStorage()
    const pageId = "pg001"
    storage.putNodeData("page-sectioning", pageId, {
      reasoning: "seed",
      sections: [sectioningSection("pg001_sec001", "text_only")],
    })
    storage.putNodeData("web-rendering", pageId, {
      sections: [renderingSection(0, "text_only")],
    })

    // The legacy `${pageId}_s${index}` shape does not satisfy the `_sec\d+`
    // form that adt-preview and the packaging manifest parse, so activities
    // minted that way were unreachable in preview.
    expect(await createSection(storage, pageId)).toMatch(/^pg001_sec\d{3}$/)
  })

  it("counts a legacy `_sN` id already in history, so it is never shadowed", async () => {
    const storage = tempStorage()
    const pageId = "pg001"
    // A page edited before the tools used the factory: `_s2` is spent, and the
    // canonical high-water mark alone would not see it.
    storage.putNodeData("page-sectioning", pageId, {
      reasoning: "seed",
      sections: [
        sectioningSection("pg001_sec001", "text_only"),
        sectioningSection("pg001_s2", "text_only"),
      ],
    })
    storage.putNodeData("web-rendering", pageId, {
      sections: [renderingSection(0, "text_only"), renderingSection(1, "text_only")],
    })

    expect(await createSection(storage, pageId)).toBe("pg001_sec003")
  })
})


it("rejects a copied custom owner without writes, then publishes the corrected activity safely", async () => {
  const storage = tempStorage()
  try {
    storage.putNodeData("page-sectioning", "pg001", { reasoning: "", sections: [sectioningSection("pg001_sec001", "text_only")] })
    const previous = { ...renderingSection(0, "text_only"), sectionId: "pg001_sec001" }
    storage.putNodeData("web-rendering", "pg001", { sections: [previous] })
    const { tools } = createBookTools({ storage, bookLabel: "test-book", booksDir: "", promptsDir: "", credentials: {} })
    const script = "window.adtRegisterCustomActivity(document.currentScript.closest('section'),{validate:()=>true});"
    const args = { pageId: "pg001", sectionType: "activity_custom_test", html: `<section data-section-id="pg001_sec001" id="widget"><p data-id="new-question">Question</p><input data-activity-item="answer" data-answer="yes"><script>${script}</script></section>`, reasoning: "", activityAnswers: null }
    const history = storage.getAllNodeVersions("web-rendering", "pg001")
    const sectionHistory = storage.getAllNodeVersions("page-sectioning", "pg001")
    const rejected = await tools.createCustomSection!.execute!(args, {} as never)
    expect(rejected).toMatchObject({ ok: false, error: expect.stringContaining("cannot copy data-section-id") })
    expect(storage.getAllNodeVersions("web-rendering", "pg001")).toEqual(history)
    expect(storage.getAllNodeVersions("page-sectioning", "pg001")).toEqual(sectionHistory)
    const result = await tools.createCustomSection!.execute!({ ...args, html: args.html.replace(' data-section-id="pg001_sec001"', "") }, {} as never)
    expect(result).toMatchObject({ ok: true, sectionId: "pg001_sec002" })
    const saved = WebRenderingOutput.parse(storage.getLatestNodeData("web-rendering", "pg001")?.data)
    expect(saved.sections[0]).toEqual(previous)
    expect(renderedSectionId(saved.sections[1])).toBe("pg001_sec002")
    expect(saved.sections[1].html).toContain(`<script>${script}</script>`)
    expect(saved.sections[1].html).toContain('id="widget"')
    expect(saved.sections[1].activityAnswers).toEqual({ answer: "yes" })
  } finally { storage.close() }
})

it.each(["active", "retired", "duplicate"])("rejects %s text identity reuse while allowing shared images", async mode => {
  const storage = tempStorage()
  try {
    storage.putNodeData("page-sectioning", "pg001", { reasoning: "", sections: [] })
    storage.putNodeData("web-rendering", "pg001", { sections: [] })
    storage.putNodeData("web-rendering", "pg099", { sections: [{ ...renderingSection(0, "content"), html: '<p data-id="copied-text">Original text</p><img data-id="shared-image">' }] })
    if (mode === "retired") storage.putNodeData("web-rendering", "pg099", { sections: [] })
    const { tools } = createBookTools({ storage, bookLabel: "test-book", booksDir: "", promptsDir: "", credentials: {} })
    const html = mode === "duplicate" ? '<p data-id="new-text">One</p><p data-id="new-text">Two</p>' : '<p data-id="copied-text">Different text</p>'
    const args = { pageId: "pg001", sectionType: "content", html, reasoning: "", activityAnswers: null }
    const before = storage.getNodeVersionFingerprint()
    expect(await tools.createCustomSection!.execute!(args, {} as never)).toMatchObject({ ok: false, error: expect.stringContaining("data-id") })
    expect(storage.getNodeVersionFingerprint()).toEqual(before)
    expect(await tools.createCustomSection!.execute!({ ...args, html: '<section id="local-widget"><p data-id="unused-text">New question</p><img data-id="shared-image"></section>' }, {} as never)).toMatchObject({ ok: true })
  } finally { storage.close() }
})

// ---------------------------------------------------------------------------
// SB-AC-1/2: accepted assistant writes are authored edits; unchanged results
// retain the selected pair. Real Storage and the actual tool execute functions.

const htmlA = '<section data-section-id="pg001_sec001"><p data-id="a-text">Alpha</p></section>'
const htmlB = '<section data-section-id="pg001_sec002"><p data-id="b-text">Beta</p><input data-activity-item="item-1"></section>'
function seedAiPair({ legacyOwner = false } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "adt-agents-assistant-"))
  dirs.push(root)
  const promptsDir = path.join(root, "prompts")
  fs.mkdirSync(promptsDir)
  const configPath = path.join(root, "config.yaml")
  fs.writeFileSync(configPath, "role_types: {}\nstructure_types: {}\ndefault_model: ollama:tinyllama\ndefault_render_strategy: activity\nrender_strategies:\n  activity:\n    render_type: activity\n    config:\n      prompt: render\n      max_retries: 0\n")
  fs.writeFileSync(path.join(promptsDir, "render.liquid"), '{% chat role: "user" %}render {{ section_id }} {{ section }}{% endchat %}')
  const storage = createBookStorage("test-book", root)
  // A structurally complete 100x100 page: the page image fills the viewport.
  const positionedText: PositionedTextOutput = { pageWidth: 100, pageHeight: 100, renderWidth: 100, renderHeight: 100,
    drawItems: [{ kind: "image", imageId: "pg001_page", bounds: { x: 0, y: 0, width: 100, height: 100 } }] }
  const page: Parameters<typeof storage.putExtractedPage>[0] = { pageId: "pg001", pageNumber: 1, text: "", images: [], positionedText,
    pageImage: { pageId: "pg001", imageId: "pg001_page", buffer: Buffer.from("page"), format: "png", hash: "page", width: 100, height: 100 } }
  storage.putExtractedPage(page)
  const leaf = (nodeId: string, text: string) => ({ nodeId, role: "text", text, isPruned: false })
  storage.putNodeData("page-sectioning", "pg001", PageSectioningOutput.parse({ reasoning: "seed", source: "ai", sections: [
    { ...sectioningSection("pg001_sec001", "text_only"), nodes: [leaf("a-text", "Alpha")] },
    { ...sectioningSection("pg001_sec002", "activity_fill_in_the_blank"), nodes: [leaf("b-text", "Beta")] },
  ] }))
  const rendering = WebRenderingOutput.parse({ source: "ai", renderTreeVersion: 7, sections: [
    { sectionIndex: 0, sectionType: "text_only", reasoning: "seed", html: legacyOwner ? htmlA.replace(' data-section-id="pg001_sec001"', "") : htmlA, ...(legacyOwner ? {} : { sectionId: "pg001_sec001" }) },
    { sectionIndex: 1, sectionId: "pg001_sec002", sectionType: "activity_fill_in_the_blank", reasoning: "seed", html: htmlB, activityAnswers: { "item-1": "yes" } },
  ] })
  storage.putNodeData("web-rendering", "pg001", rendering)
  const result = createBookTools({ storage, bookLabel: "test-book", booksDir: root, promptsDir, configPath, credentials: {} })
  return { storage, rendering, ...result }
}
/** Selected versions, both histories and source freshness. */
const pairState = (storage: ReturnType<typeof tempStorage>) => ({
  fingerprint: storage.getNodeVersionFingerprint(), warnings: storyboardSourceWarnings(storage),
  source: storage.getAllNodeVersions("page-sectioning", "pg001"), rendering: storage.getAllNodeVersions("web-rendering", "pg001"),
})
const savedRendering = (storage: ReturnType<typeof tempStorage>) => storage.getLatestNodeData("web-rendering", "pg001")!
const savedSource = (storage: ReturnType<typeof tempStorage>) => storage.getLatestNodeData("page-sectioning", "pg001")!
/**
 * Each case states the page-source outcome it expects; the assertion never
 * inspects the observed result to choose. "retained-ai": the HTML source basis
 * is unchanged, so the selected sectioning row, history and AI classification
 * stay exact. "new-manual": exactly one new manual sectioning version; prior
 * top-level metadata and every untouched section kept, and an edited section
 * keeps all of its metadata other than its rebuilt nodes.
 */
type ExpectedSource = { source: "retained-ai" } | { source: "new-manual"; editedSectionId?: string }
/** A successful assistant write: rendering +1 manual, receipt kept, sibling B exact, history retained. */
function expectManualPair(storage: ReturnType<typeof tempStorage>, before: ReturnType<typeof pairState>, rendering: WebRenderingOutput, expected: ExpectedSource) {
  const row = savedRendering(storage)
  expect(row.version).toBe(before.rendering.at(-1)!.version + 1)
  const data = WebRenderingOutput.parse(row.data)
  expect(data.source).toBe("manual")
  expect(data.renderTreeVersion).toBe(7)
  expect(data.sections.find(entry => entry.sectionId === "pg001_sec002")).toEqual(rendering.sections[1])
  expect(storage.getAllNodeVersions("web-rendering", "pg001").slice(0, -1)).toEqual(before.rendering)
  const priorSourceRow = before.source.at(-1)!
  const prior = PageSectioningOutput.parse(priorSourceRow.data)
  const sourceHistory = storage.getAllNodeVersions("page-sectioning", "pg001")
  if (expected.source === "retained-ai") {
    expect(sourceHistory).toEqual(before.source)
    expect(prior.source).toBe("ai")
  } else {
    expect(sourceHistory.slice(0, -1)).toEqual(before.source)
    const sourceRow = sourceHistory.at(-1)!
    expect(sourceRow.version).toBe(priorSourceRow.version + 1)
    const next = PageSectioningOutput.parse(sourceRow.data)
    expect(next.source).toBe("manual")
    expect(next.reasoning).toBe(prior.reasoning)
    for (const old of prior.sections) {
      const kept = next.sections.find(entry => entry.sectionId === old.sectionId)
      if (old.sectionId === expected.editedSectionId) expect({ ...kept, nodes: old.nodes }).toEqual(old)
      else expect(kept).toEqual(old)
    }
  }
  return data
}

// The expected source outcome is fixed per case from the builder's contract:
// a text change rebuilds the section's leaves; a class/style rewrite or an
// answer-only change keeps the HTML source basis, so the base section is reused.
it.each([
  { mode: "text", html: htmlA.replace("Alpha", "Edited alpha"), activityAnswers: null, expected: { source: "new-manual", editedSectionId: "pg001_sec001" } },
  { mode: "style", html: htmlA.replace("<p ", '<p class="text-lg" style="color:red" '), activityAnswers: null, expected: { source: "retained-ai" } },
  { mode: "answers", html: htmlA, activityAnswers: { "item-9": "new" }, expected: { source: "retained-ai" } },
] satisfies { mode: string; html: string; activityAnswers: Record<string, string> | null; expected: ExpectedSource }[])("SB-AC-1 an accepted $mode updateSection on an AI page stamps the page manual", async ({ html, activityAnswers, expected }) => {
  const { storage, tools, touchedPageIds, rendering } = seedAiPair()
  try {
    const before = pairState(storage)
    const result = await tools.updateSection!.execute!({ pageId: "pg001", sectionIndex: 0, html, reasoning: "edit", activityAnswers })
    expect(result).toMatchObject({ ok: true, version: before.rendering.at(-1)!.version + 1 })
    const data = expectManualPair(storage, before, rendering, expected)
    expect(data.sections[0].html).toBe(html)
    if (activityAnswers) expect(data.sections[0].activityAnswers).toEqual(activityAnswers)
    else expect(data.sections[0].activityAnswers).toBeUndefined()
    expect(touchedPageIds.has("pg001")).toBe(true)
  } finally { storage.close() }
})

it.each(["owned", "legacy-owner"] as const)("SB-AC-2 an unchanged updateSection result (%s, reasoning-only change) retains the selected pair, history and freshness", async mode => {
  const { storage, tools, calls } = seedAiPair({ legacyOwner: mode === "legacy-owner" })
  try {
    const before = pairState(storage)
    const html = mode === "owned" ? htmlA : htmlA.replace(' data-section-id="pg001_sec001"', "")
    const result = await tools.updateSection!.execute!({ pageId: "pg001", sectionIndex: 0, html, reasoning: "nothing to change", activityAnswers: null })
    expect(result).toMatchObject({ ok: true, version: before.rendering.at(-1)!.version, sectionIndex: 0 })
    expect(pairState(storage)).toEqual(before)
    // The explicit attempt is still recorded for diagnostics.
    expect(calls.map(call => call.name)).toEqual(["updateSection"])
  } finally { storage.close() }
})

it("SB-AC-2 a failed updateSection on an AI page writes nothing", async () => {
  const { storage, tools, touchedPageIds } = seedAiPair()
  try {
    const before = pairState(storage)
    const result = await tools.updateSection!.execute!({ pageId: "pg001", sectionIndex: 0, html: '<section><p data-id="a-text">One</p><p data-id="a-text">Two</p></section>', reasoning: "edit", activityAnswers: null })
    expect(result).toMatchObject({ ok: false, error: expect.stringContaining("data-id") })
    expect(pairState(storage)).toEqual(before)
    expect(touchedPageIds.size).toBe(0)
  } finally { storage.close() }
})

it("SB-AC-1 an accepted createCustomSection appends a new identity and stamps the page manual", async () => {
  const { storage, tools, rendering } = seedAiPair()
  try {
    const before = pairState(storage)
    const html = '<section><p data-id="custom-q">Custom question</p><script>window.adtRegisterCustomActivity(document.currentScript.closest("section"),{validate:()=>true});</script></section>'
    const result = await tools.createCustomSection!.execute!({ pageId: "pg001", sectionType: "activity_custom_test", html, reasoning: "new", activityAnswers: { answer: "yes" } })
    expect(result).toMatchObject({ ok: true, sectionId: "pg001_sec003" })
    const data = expectManualPair(storage, before, rendering, { source: "new-manual" })
    expect(data.sections[0]).toEqual(rendering.sections[0])
    expect(data.sections.map(entry => entry.sectionId)).toEqual(["pg001_sec001", "pg001_sec002", "pg001_sec003"])
    expect(PageSectioningOutput.parse(savedSource(storage).data).sections.map(entry => entry.sectionId)).toEqual(["pg001_sec001", "pg001_sec002", "pg001_sec003"])
  } finally { storage.close() }
})

/** The real renderer over a fake chat-completions transport (as in assistant-identity.integration.test.ts). */
function stubRenderer(onRequest: () => void = () => {}) {
  const transport = vi.fn<typeof fetch>().mockImplementation(async () => {
    onRequest()
    return Response.json({ id: "test", object: "chat.completion", created: 0, model: "test", choices: [{ index: 0, message: { role: "assistant", content: JSON.stringify({ reasoning: "test", content: '<div id="content"><section data-section-id="pg001_sec003" data-section-type="activity_open_ended_answer"><p data-id="new-question" class="adt-body">New question</p><textarea data-id="activity_gen_input1" aria-label="Answer"></textarea></section></div>' }) }, finish_reason: "stop" }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } })
  })
  vi.stubGlobal("fetch", transport)
  return transport
}
const templatedArgs = { pageId: "pg001", sectionType: "activity_open_ended_answer", sectioningJson: JSON.stringify({ reasoning: "test", nodes: [{ nodeId: "new-question", role: "activity_question", text: "New question" }] }), userInstructions: null }

it("SB-AC-1 an accepted createTemplatedActivity through the real renderer stamps the page manual", async () => {
  const { storage, tools, rendering } = seedAiPair()
  try {
    const transport = stubRenderer()
    const before = pairState(storage)
    const result = await tools.createTemplatedActivity!.execute!(templatedArgs)
    expect((result as { error?: string }).error).toBeUndefined()
    expect(result).toMatchObject({ ok: true, sectionId: "pg001_sec003" })
    expect(transport).toHaveBeenCalledTimes(1)
    const data = expectManualPair(storage, before, rendering, { source: "new-manual" })
    expect(data.sections[0]).toEqual(rendering.sections[0])
    expect(data.sections.map(entry => entry.sectionId)).toEqual(["pg001_sec001", "pg001_sec002", "pg001_sec003"])
    expect(PageSectioningOutput.parse(savedSource(storage).data).sections.map(entry => entry.sectionId)).toEqual(["pg001_sec001", "pg001_sec002", "pg001_sec003"])
  } finally { storage.close() }
})

it("createTemplatedActivity refuses to overwrite a page edit published while the renderer was running", async () => {
  const { storage, tools, rendering } = seedAiPair()
  try {
    const concurrent = { ...rendering, source: "manual" as const, sections: [{ ...rendering.sections[0], html: htmlA.replace("Alpha", "Concurrent edit") }, rendering.sections[1]] }
    stubRenderer(() => { storage.putNodeData("web-rendering", "pg001", concurrent) })
    const result = await tools.createTemplatedActivity!.execute!(templatedArgs)
    expect(result).toMatchObject({ ok: false, error: expect.stringContaining("changed") })
    expect(savedRendering(storage).data).toEqual(concurrent)
  } finally { storage.close() }
})
