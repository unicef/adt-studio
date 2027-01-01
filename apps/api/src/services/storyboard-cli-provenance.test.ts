/**
 * SPEC-0011 AC-12 (#1367): the CLI Storyboard executor (`runFullPipeline`,
 * mode "cli") under a named render strategy (`render_strategies.page`). Actual
 * DAG web-rendering executor, admission, capture, prompt engine, LLM client,
 * renderer, guarded publication and the existing debug versions reader; only
 * the provider transport is replaced, and scheduling and extraction admission
 * are isolated (as in the CLI quiz reuse test). No CLI resume is claimed.
 */
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { createHash } from "node:crypto"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { z } from "zod"
import { createBookStorage, ownsBookWriter, writeSectioningLifecycle } from "@adt/storage"
import type { StructuredTextRequest } from "@adt/llm"
import { PageSectioningOutput, WebRenderingOutput } from "@adt/types"

const provider = vi.hoisted(() => ({ calls: [] as string[], modes: [] as Array<string | undefined>, published: [] as Array<{ pageId: string; sectionIds?: readonly string[] }>,
  onCall: async () => {} }))
vi.mock("@adt/llm", async original => {
  const real = await original<typeof import("@adt/llm")>()
  const registry = real.createProviderRegistry().register({
    manifest: { id: "ollama", displayName: "cli fixture", modalities: ["structured-text"], credentialFields: [], defaultModels: { "structured-text": "render" },
      capabilities: { "structured-text": { strategies: ["native-schema"], recursiveSchemas: true, imageInput: true, temperature: false } } },
    credentialSchema: z.object({}), cacheFingerprint: () => ({ adapterVersion: "cli-fixture", configurableOrigin: true }),
    createStructuredTextBackend: () => ({ generateStructured: async <T>(request: StructuredTextRequest) => {
      const text = (content: unknown): string => typeof content === "string" ? content : Array.isArray(content)
        ? content.map(part => (part as { type: string }).type === "text" ? (part as { text: string }).text : "").join("") : ""
      const sent = [request.system ?? "", ...request.messages.map(message => text(message.content))].join("\n")
      expect(ownsBookWriter(path.join(root, label))).toBe(true)
      provider.calls.push(sent)
      await provider.onCall()
      const target = /target=\[([^|\]]*)\|([^|\]]*)\|([^\]]*)\]/.exec(sent)
      if (!target) throw new Error("Expected actual rendered prompt context")
      const leaves = target[3].split(";").filter(Boolean).map(leaf => leaf.split("~"))
      return { object: { reasoning: "generated", content: `<div id="content"><section data-section-type="${target[1]}" data-section-id="${target[2]}">${leaves.map(([id, value]) => `<p data-id="${id}">${value}</p>`).join("")}</section></div>` } as T,
        usage: { inputTokens: 1, outputTokens: 1 } }
    } }),
  }).freeze()
  return { ...real, createLLMModel: (options: Parameters<typeof real.createLLMModel>[0]) => real.createLLMModel({ ...options, registry }) }
})
// The supported DAG executor, run directly: only Storyboard is scheduled.
vi.mock("../../../../packages/pipeline/dist/dag.js", async (actual) => ({ ...await actual<object>(),
  runPipelineDAG: async (executors: Map<string, (p: unknown) => Promise<void>>, progress: unknown) => { await executors.get("web-rendering")!(progress); return { status: "completed" } } }))
vi.mock("../../../../packages/pipeline/dist/extraction-admission.js", async (actual) => ({ ...await actual<object>(), prepareExtractionAdmission: () => ({ outcome: "fresh" }) }))
// Observation only: the CLI executor's own admission and publication.
vi.mock("../../../../packages/pipeline/dist/storyboard-generation-policy.js", async (actual) => {
  const real = await actual<typeof import("@adt/pipeline")>()
  return { ...real, prepareAndAdmitStoryboardGeneration: async (...args: Parameters<typeof real.prepareAndAdmitStoryboardGeneration>) => {
    provider.modes.push((args[0] as { mode?: string }).mode)
    const operation = await real.prepareAndAdmitStoryboardGeneration(...args)
    const publish = operation.publication.publishPage
    operation.publication.publishPage = (pageId, sectionIds) => { provider.published.push({ pageId, sectionIds }); return publish(pageId, sectionIds) }
    return operation
  } }
})
import { createDebugRoutes } from "../routes/debug.js"
import { loadBookConfig, resolveRenderStrategyIdentity, runFullPipeline, storyboardSectionOutputSignature } from "@adt/pipeline"

let root: string, configPath: string, prompts: string, templates: string
const label = "book"
const PROMPT = '{% chat role: "system" %}RENDER {% include "cli_rules" %} target=[{{ section_type }}|{{ section_id }}|{% for leaf in leaf_texts %}{{ leaf.text_id }}~{{ leaf.text }};{% endfor %}]{% endchat %}'
const RULES = "rules v1"
const section = (index: number, text = `Words 1.${index}`) => ({ sectionId: `p1_sec00${index}`, sectionType: "text", pageNumber: 1,
  isPruned: false, backgroundColor: "white", textColor: "black", nodes: [{ nodeId: `p1_text${index}`, role: "text", text, isPruned: false }] })
const read = <T>(fn: (storage: ReturnType<typeof createBookStorage>) => T): T => { const s = createBookStorage(label, root); try { return fn(s) } finally { s.close() } }
const sha256 = (text: string) => createHash("sha256").update(text, "utf8").digest("hex")
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "cli-provenance-")); configPath = path.join(root, "config.yaml"); prompts = path.join(root, "prompts"); templates = path.join(root, "templates")
  fs.mkdirSync(prompts); fs.mkdirSync(templates)
  fs.writeFileSync(configPath, "structure_types: {}\nrole_types: {}\ndefault_model: ollama:render\nconcurrency: 1\ndefault_render_strategy: page\nrender_strategies:\n  page:\n    render_type: llm\n    config:\n      prompt: web_generation_html\n      max_retries: 0\n")
  fs.writeFileSync(path.join(prompts, "web_generation_html.liquid"), PROMPT)
  fs.writeFileSync(path.join(prompts, "cli_rules.liquid"), RULES)
  fs.writeFileSync(path.join(root, "fixture.pdf"), "stub; extraction is not exercised by this executor test")
  read(storage => {
    storage.putExtractedPage({ pageId: "p1", pageNumber: 1, text: "Words", positionedText: { drawItems: [], pageWidth: 10, pageHeight: 20, renderWidth: 10, renderHeight: 20 }, images: [], pageImage: { pageId: "p1", imageId: "p1_page", buffer: Buffer.from("pixels"), hash: "fixture", width: 10, height: 20, format: "png" } })
    storage.putNodeData("page-sectioning", "p1", PageSectioningOutput.parse({ reasoning: "fixture", sections: [section(1), section(2)] }))
    storage.putNodeData("image-filtering", "p1", { images: [] })
  })
  writeSectioningLifecycle(path.join(root, label), "page", true)
  provider.calls = []; provider.modes = []; provider.published = []; provider.onCall = async () => {}
})
afterEach(() => { vi.restoreAllMocks(); fs.rmSync(root, { recursive: true, force: true }) })

/** The actual CLI pipeline entry, as `pnpm pipeline` runs it. */
const runCli = () => runFullPipeline({ label, booksRoot: root, pdfPath: path.join(root, "fixture.pdf"), promptsDir: prompts, templatesDir: templates, configPath }, { emit() {} })
/** The existing version reader: every stored `web-rendering` version of p1, newest first. */
async function versions() {
  const response = await createDebugRoutes(root, prompts, configPath).request(`/books/${label}/debug/versions/web-rendering/p1?includeData=true`)
  expect(response.status).toBe(200)
  return (await response.json() as { versions: Array<{ version: number; data: z.infer<typeof WebRenderingOutput> }> }).versions
}
const recordFor = (entry: WebRenderingOutput["sections"][number]) => ({
  render: {
    format: 1, name: "web_generation_html", task: "render_strategies.page", precedence: "legacy", namespace: { status: "not-observed" },
    model: { effective: "ollama:render", source: { kind: "default" } },
    selection: { kind: "legacy-file", tier: "prompts-dir", resolvedName: "web_generation_html", version: null },
    content: { sha256: sha256(PROMPT) }, projection: null,
  },
  output: storyboardSectionOutputSignature(entry),
})

it("a named-strategy CLI run stores, in its one guarded version, the record of the admitted bytes each generated section rendered", async () => {
  expect(resolveRenderStrategyIdentity(loadBookConfig(label, root, configPath), "text")).toEqual({ task: "render_strategies.page", modelSource: { kind: "default" } })
  // Saved while the first request is at the provider: the run keeps, and records, its admitted bytes.
  provider.onCall = async () => { fs.writeFileSync(path.join(prompts, "cli_rules.liquid"), "EDITED AFTER ADMISSION"); fs.writeFileSync(path.join(prompts, "web_generation_html.liquid"), "EDITED AFTER ADMISSION") }
  await runCli()
  expect(provider.modes).toEqual(["cli"])
  expect(provider.published).toEqual([{ pageId: "p1", sectionIds: ["p1_sec001", "p1_sec002"] }])
  expect(provider.calls).toEqual([
    expect.stringContaining("RENDER rules v1 target=[text|p1_sec001|p1_text1~Words 1.1;]"),
    expect.stringContaining("RENDER rules v1 target=[text|p1_sec002|p1_text2~Words 1.2;]"),
  ])
  const listed = await versions()
  expect(listed).toHaveLength(1)
  const published = listed[0].data
  expect(published.sections.map(entry => entry.html)).toEqual([expect.stringContaining("Words 1.1"), expect.stringContaining("Words 1.2")])
  for (const entry of published.sections) {
    expect(entry.promptInputs).toMatchObject(recordFor(entry))
    expect(Object.keys(entry.promptInputs!).sort()).toEqual(["output", "render"])
    expect(entry.promptInputs!.render.revision).toMatch(/^pi1-[a-f0-9]{64}$/)
  }
  expect(published.sections[0].promptInputs!.render).toEqual(published.sections[1].promptInputs!.render)
})

it("a source change during the CLI render refuses publication and stores no version and no record", async () => {
  provider.onCall = async () => { read(storage => storage.putNodeData("page-sectioning", "p1", storage.getLatestNodeData("page-sectioning", "p1")!.data)) }
  await expect(runCli()).rejects.toThrow(/changed/i)
  expect(provider.calls.length).toBeGreaterThan(0)
  expect(read(storage => storage.getAllNodeVersions("web-rendering", "p1"))).toEqual([])
  expect(await versions()).toEqual([])
})

it("a later CLI run records only sections it renders into a new version; a reused page gets no version and no record, and history is unchanged", async () => {
  await runCli()
  const first = await versions()
  expect(first).toHaveLength(1)
  // Nothing changed: the page is reused whole, no new version and no relabeled record.
  provider.calls = []; provider.published = []
  await runCli()
  expect(await versions()).toEqual(first)
  // Only the first section's source changes.
  read(storage => storage.putNodeData("page-sectioning", "p1", PageSectioningOutput.parse({ reasoning: "fixture", sections: [section(1, "Changed words"), section(2)] })))
  provider.calls = []; provider.published = []
  await runCli()
  const after = await versions()
  expect(after).toHaveLength(2)
  expect(after.slice(1)).toEqual(first)
  const refreshed = new Set(provider.published.flatMap(entry => entry.sectionIds ?? []))
  expect(refreshed.has("p1_sec001")).toBe(true)
  for (const entry of after[0].data.sections) {
    const id = entry.sectionId!
    if (refreshed.has(id)) expect(entry.promptInputs).toMatchObject(recordFor(entry))
    else expect(entry.promptInputs).toBeUndefined()
  }
  expect(after[0].data.sections[0].html).toContain("Changed words")
})
