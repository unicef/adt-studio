// SPEC-0001 B6 (#1205): TOC recipe and receipt binding, below the runners.
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { createBookStorage, type Storage } from "@adt/storage"
import { createProviderRegistry, ollamaProvider } from "@adt/llm"
import { TOC_GENERATION_EVIDENCE_NODE, type AppConfig } from "@adt/types"
import { buildTocGenerationConfig, captureTocPromptInput, prepareTocGeneration } from "../toc-generation.js"
import { publishGeneratedToc, retainReusedToc, reusableTocVersion, tocBackendFingerprint, tocGenerationRecipe } from "../toc-generation-evidence.js"
import { captureSourceGeneration, SOURCE_GENERATION_STATE_NODE } from "../source-generation-state.js"

const prompts = path.resolve(__dirname, "../../../../prompts")
let root: string, storage: Storage

function page(n: number, heading: string | null) {
  const id = `pg00${n}`
  storage.putNodeData("page-sectioning", id, { source: "ai", reasoning: "", sections: [{ sectionId: `${id}_sec001`, sectionType: "content", backgroundColor: "#fff", textColor: "#000", pageNumber: n, isPruned: false,
    nodes: heading === null ? [{ nodeId: `${id}_t001`, role: "section_text", text: "Body", isPruned: false }] : [{ nodeId: `${id}_h1`, role: "heading", text: heading, isPruned: false }] }] })
  storage.putNodeData("web-rendering", id, { sections: [{ sectionId: `${id}_sec001`, sectionIndex: 0, sectionType: "content", reasoning: "",
    html: heading === null ? `<p data-id="${id}_t001">Body</p>` : `<h1 data-id="${id}_h1">${heading}</h1>` }] })
}

function recipeFor(config: AppConfig, credentials?: Record<string, Record<string, string>>) {
  const tocConfig = buildTocGenerationConfig(config, "en")
  const prepared = prepareTocGeneration(storage, storage.getPages(), tocConfig)
  const prompt = prepared.request ? captureTocPromptInput(config, tocConfig, { book: path.join(root, "book", "prompts"), prompts }) : undefined
  const backend = tocBackendFingerprint({ modelId: tocConfig.modelId, reasoningEffort: config.toc_generation?.reasoning_effort, providerCredentials: credentials }, prepared)
  return tocGenerationRecipe({ config: tocConfig, prepared, prompt: prompt?.input, backend })
}

const toc = (title: string) => ({ entries: [{ id: "toc_001", title, sectionId: "pg001_sec001", href: "pg001_sec001.html", chapterId: "pg001_h1", level: 1 }], pageCount: 1, generatedAt: "t" })
const stateWrites = () => storage.getAllNodeVersions(SOURCE_GENERATION_STATE_NODE, "toc-generation").length

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "adt-toc-evidence-"))
  storage = createBookStorage("book", root)
  storage.putExtractedPage({ pageId: "pg001", pageNumber: 1, text: "", positionedText: { drawItems: [], pageWidth: 10, pageHeight: 10, renderWidth: 10, renderHeight: 10 }, images: [],
    pageImage: { pageId: "pg001", imageId: "pg001_page", buffer: Buffer.from("x"), format: "png", hash: "h", width: 10, height: 10 } })
  page(1, "Chapter one")
})
afterEach(() => { storage.close(); fs.rmSync(root, { recursive: true, force: true }) })

describe("recipe", () => {
  const base = { default_model: "ollama:tinyllama" } as AppConfig

  it("is stable for equal inputs and certifies nothing when the backend cannot be identified", () => {
    expect(recipeFor(base)).toBe(recipeFor({ ...base }))
    expect(recipeFor({ default_model: "unregistered:model" } as AppConfig)).toBeNull()
  })

  it("AC-30: a timeout-only backend change keeps the recipe; model and prompt bytes still change it", () => {
    const registry = (minimumRequestTimeoutMs: number) => createProviderRegistry()
      .register({ ...ollamaProvider, manifest: { ...ollamaProvider.manifest, minimumRequestTimeoutMs } }).freeze()
    const tocConfig = buildTocGenerationConfig(base, "en")
    const prepared = prepareTocGeneration(storage, storage.getPages(), tocConfig)
    const roots = { book: path.join(root, "book", "prompts"), prompts }
    const shipped = captureTocPromptInput(base, tocConfig, roots).input
    const recipe = (modelId: string, timeout: number, prompt = shipped) => tocGenerationRecipe({ config: { ...tocConfig, modelId }, prepared, prompt,
      backend: tocBackendFingerprint({ modelId, registry: registry(timeout) }, prepared) })
    const current = recipe("ollama:tinyllama", 600_000)
    expect(current).not.toBeNull()
    expect(recipe("ollama:tinyllama", 900_000)).toBe(current)
    expect(recipe("ollama:llama3", 600_000)).not.toBe(current)
    fs.mkdirSync(roots.book, { recursive: true })
    fs.writeFileSync(path.join(roots.book, "toc_generation.liquid"), fs.readFileSync(path.join(prompts, "toc_generation.liquid"), "utf8") + "\nPrefer short titles.\n")
    expect(recipe("ollama:tinyllama", 600_000, captureTocPromptInput(base, tocConfig, roots).input)).not.toBe(current)
  })

  it("follows effective reasoning effort only when the backend applies it", () => {
    const key = { openai: { apiKey: "sk-test-not-sent" } }
    const openai = (effort?: "low" | "high") => recipeFor({ default_model: "openai:gpt-5.4", toc_generation: { reasoning_effort: effort } } as AppConfig, key)
    expect(openai("high")).not.toBeNull()
    expect(openai("high")).not.toBe(openai("low"))
    // Ollama ignores effort, so it is not a consumed input there.
    expect(recipeFor({ ...base, toc_generation: { reasoning_effort: "high" } } as AppConfig)).toBe(recipeFor(base))
  })

  it("with no heading consumes no prompt, model or settings", () => {
    page(1, null)
    const empty = recipeFor(base)
    expect(empty).not.toBeNull()
    expect(recipeFor({ default_model: "openai:gpt-5.4", toc_mode: "dynamic" } as AppConfig)).toBe(empty)
  })
})

describe("receipt binding and retention", () => {
  const config = { default_model: "ollama:tinyllama" } as AppConfig

  function publish(title = "Chapter one") {
    const recipe = recipeFor(config)!
    const receipt = captureSourceGeneration(storage, "toc-generation", { tocMode: "extract" })
    return { recipe, receipt, version: publishGeneratedToc(storage, receipt, toc(title), recipe) }
  }

  it("binds a receipt to its own version's content", () => {
    const { recipe, version } = publish()
    expect(reusableTocVersion(storage, recipe)).toBe(version)
    // A copied receipt cannot certify different content at another version.
    const copied = storage.getLatestNodeData(TOC_GENERATION_EVIDENCE_NODE, JSON.stringify(["book", version]))!.data as object
    const next = storage.putNodeData("toc-generation", "book", { ...toc("Other"), source: "ai" })
    storage.putNodeData(TOC_GENERATION_EVIDENCE_NODE, JSON.stringify(["book", next]), { ...copied, tocVersion: next })
    expect(reusableTocVersion(storage, recipe)).toBeNull()
  })

  it("publishes no receipt for an uncertifiable recipe", () => {
    const receipt = captureSourceGeneration(storage, "toc-generation", { tocMode: "extract" })
    publishGeneratedToc(storage, receipt, toc("Chapter one"), null)
    expect(storage.getNodeItemIds(TOC_GENERATION_EVIDENCE_NODE)).toEqual([])
  })

  it("records the C1 baseline only when it differs and writes no content", () => {
    const { recipe, receipt, version } = publish()
    const before = { writes: stateWrites(), toc: storage.getAllNodeVersions("toc-generation", "book").length }
    retainReusedToc(storage, receipt, recipe, version)
    expect(stateWrites()).toBe(before.writes)
    storage.putNodeData(SOURCE_GENERATION_STATE_NODE, "toc-generation", { version: 1, needsUpdate: true, policy: receipt.policy, inputSignature: receipt.inputSignature })
    retainReusedToc(storage, receipt, recipe, version)
    expect(storage.getLatestNodeData(SOURCE_GENERATION_STATE_NODE, "toc-generation")!.data).toMatchObject({ needsUpdate: false, inputSignature: receipt.inputSignature })
    expect(storage.getAllNodeVersions("toc-generation", "book").length).toBe(before.toc)
  })

  it("refuses a reuse whose selected version or source changed after admission", () => {
    const { recipe, receipt, version } = publish()
    page(1, "Chapter one, moved")
    expect(() => retainReusedToc(storage, receipt, recipe, version)).toThrow("Source inputs changed")
    page(1, "Chapter one")
    storage.putNodeData("toc-generation", "book", { ...toc("Chapter one"), source: "ai" })
    // The binding no longer holds: the existing C1 error, no new string; a
    // caller's version guard (the API's edit-version check) runs first.
    expect(() => retainReusedToc(storage, receipt, recipe, version)).toThrow("Source inputs changed")
    expect(() => retainReusedToc(storage, receipt, recipe, version, () => { throw new Error("guard first") })).toThrow("guard first")
  })
})
