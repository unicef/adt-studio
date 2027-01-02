// SPEC-0011 (#1367): the actual CLI entry point (`cli.ts`) runs the Metadata
// operation with prompt bytes admitted once for that operation, and a required
// prompt that is missing or unreadable fails that operation with a typed
// PROMPT_INPUT_UNAVAILABLE error before any provider call, preserving the
// book's prior Metadata. Real: cli.ts root derivation, writer admission, the
// DAG executor, metadata-extraction, the LLM client/retry/cache/render path.
// Isolated: extraction admission (fresh), the PDF extraction and Book Summary
// steps of the Extract stage (no-ops) and the provider transport.
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { z } from "zod"
import { createBookStorage } from "@adt/storage"
import type { StructuredTextRequest } from "@adt/llm"

const transport = vi.hoisted(() => ({
  calls: [] as Array<{ modelId: string; sent: string }>,
  run: undefined as Promise<unknown> | undefined,
  exits: [] as unknown[],
  /** Runs inside a provider call, after it is recorded (1-based call count). */
  onCall: undefined as ((call: number) => void) | undefined,
}))
vi.mock("../extraction-admission.ts", async (original) => ({
  ...await original<typeof import("../extraction-admission.js")>(),
  prepareExtractionAdmission: (_book: string, inputs: { startPage?: number; endPage?: number }) =>
    ({ outcome: "fresh", inputs: { startPage: inputs.startPage ?? 1, endPage: inputs.endPage ?? 2 } }),
}))
vi.mock("../dag.ts", async (original) => {
  const real = await original<typeof import("../dag.js")>()
  return { ...real, runPipelineDAG: (executors: Parameters<typeof real.runPipelineDAG>[0], progress: Parameters<typeof real.runPipelineDAG>[1], _stages: unknown, signal?: AbortSignal) => {
    // Extract stage only; its PDF extraction and Book Summary steps are no-ops so only Metadata runs.
    const isolated = new Map(executors)
    isolated.set("extract", async () => {})
    isolated.set("book-summary", async () => {})
    return real.runPipelineDAG(isolated, progress, ["extract"], signal)
  } }
})
vi.mock("../pipeline-dag.ts", async (original) => {
  const real = await original<typeof import("../pipeline-dag.js")>()
  return { ...real, runFullPipeline: (...args: Parameters<typeof real.runFullPipeline>) => {
    const run = real.runFullPipeline(...args)
    transport.run = run
    return run
  } }
})
vi.mock("@adt/llm", async (original) => {
  const real = await original<typeof import("@adt/llm")>()
  return { ...real, createLLMModel: (options: Parameters<typeof real.createLLMModel>[0]) => real.createLLMModel({
    ...options,
    registry: real.createProviderRegistry().register({
      manifest: { id: "openai", displayName: "offline", modalities: ["structured-text"], credentialFields: [], defaultModels: { "structured-text": "gpt-6.1-sol" }, capabilities: { "structured-text": { strategies: ["native-schema"], recursiveSchemas: true, imageInput: true, temperature: false } } },
      credentialSchema: z.object({}),
      cacheFingerprint: () => ({ adapterVersion: "1", configurableOrigin: true }),
      createStructuredTextBackend: () => ({
        generateStructured: async <T>(request: StructuredTextRequest) => {
          const text = (content: unknown): string => typeof content === "string" ? content
            : Array.isArray(content) ? content.map(part => (part as { type: string; text?: string }).type === "text" ? (part as { text: string }).text : "").join("") : ""
          transport.calls.push({ modelId: options.modelId, sent: [request.system ?? "", ...request.messages.map(message => text(message.content))].join("\n") })
          const call = transport.calls.length
          transport.onCall?.(call)
          // The first attempt fails transiently, so the client retries within the same operation.
          if (call === 1) throw new Error("transient provider failure")
          const object = { title: "NEW", authors: [], publisher: null, language_code: "en", cover_page_number: null, reasoning: "ok" }
          return { object: object as T, usage: { inputTokens: 1, outputTokens: 1 } }
        },
      }),
    }).freeze(),
  }) }
})

const MARKER = "BOOK-METADATA-OVERRIDE"
const SAVED = "SAVED-MID-OPERATION-METADATA"
const PRIOR = { title: "PRIOR", authors: ["A"], publisher: null, language_code: "en", cover_page_number: 1, reasoning: "prior" }
const repo = process.cwd()
let workspace: string, books: string, bookPrompts: string, bundled: string

function metadataRows() {
  const storage = createBookStorage("meta", books)
  try { return { latest: storage.getLatestNodeData("metadata", "book"), pages: storage.getPages().length } } finally { storage.close() }
}

beforeEach(() => {
  workspace = fs.mkdtempSync(path.join(os.tmpdir(), "cli-metadata-prompts-"))
  books = path.join(workspace, "books")
  fs.cpSync(path.join(repo, "prompts"), path.join(workspace, "prompts"), { recursive: true })
  fs.symlinkSync(path.join(repo, "templates"), path.join(workspace, "templates"))
  fs.writeFileSync(path.join(workspace, "config.yaml"), "default_model: openai:gpt-6.1-sol\nconcurrency: 1\nstructure_types:\n  paragraph: Paragraph\nrole_types:\n  text: Text\nmetadata:\n  max_retries: 1\n")
  fs.writeFileSync(path.join(workspace, "fixture.pdf"), "extraction is isolated in this CLI test")
  const storage = createBookStorage("meta", books)
  for (const n of [1, 2]) {
    storage.putExtractedPage({ pageId: `p${n}`, pageNumber: n, text: `Page ${n} words`, positionedText: { drawItems: [], pageWidth: 4, pageHeight: 6, renderWidth: 4, renderHeight: 6 }, images: [], pageImage: { imageId: `p${n}_page`, pageId: `p${n}`, buffer: Buffer.from("pixels"), hash: "test", format: "png", width: 4, height: 6 } })
  }
  storage.putNodeData("metadata", "book", PRIOR)
  storage.close()
  // A book-tier legacy edit of the Metadata prompt.
  bundled = fs.readFileSync(path.join(workspace, "prompts", "metadata_extraction.liquid"), "utf8")
  bookPrompts = path.join(books, "meta", "prompts")
  fs.mkdirSync(bookPrompts, { recursive: true })
  const edited = bundled.replace('{% chat role: "system" %}\n', `{% chat role: "system" %}\n${MARKER} `)
  expect(edited).not.toBe(bundled)
  fs.writeFileSync(path.join(bookPrompts, "metadata_extraction.liquid"), edited)
  transport.calls = []; transport.run = undefined; transport.exits = []; transport.onCall = undefined
})
afterEach(() => {
  vi.restoreAllMocks()
  fs.rmSync(workspace, { recursive: true, force: true })
})

async function runCli() {
  const argv = process.argv, env = process.env.PROMPTS_DIR, configVar = process.env.CONFIG_PATH
  delete process.env.PROMPTS_DIR; delete process.env.CONFIG_PATH
  vi.spyOn(process, "cwd").mockReturnValue(workspace)
  vi.spyOn(process, "exit").mockImplementation(((code?: number) => { transport.exits.push(code) }) as typeof process.exit)
  vi.spyOn(process.stderr, "write").mockImplementation(() => true)
  process.argv = [argv[0], "cli.js", "meta", path.join(workspace, "fixture.pdf"), "--books-dir", books]
  try {
    vi.resetModules()
    await import("../cli.js")
    await vi.waitFor(() => expect(transport.run).toBeDefined())
    return await transport.run as { steps: { statuses: Map<string, string>; errors: Map<string, Error> } }
  } finally {
    process.argv = argv
    if (env !== undefined) process.env.PROMPTS_DIR = env
    if (configVar !== undefined) process.env.CONFIG_PATH = configVar
    vi.restoreAllMocks()
  }
}

it("Metadata: one CLI operation sends its admitted book edit on every attempt when the prompt is saved mid-operation", async () => {
  transport.onCall = (call) => { if (call === 1) fs.writeFileSync(path.join(bookPrompts, "metadata_extraction.liquid"), bundled.replace('{% chat role: "system" %}\n', `{% chat role: "system" %}\n${SAVED} `)) }
  const result = await runCli()
  expect(result.steps.statuses.get("metadata")).toBe("complete")
  expect(transport.calls).toHaveLength(2)
  for (const call of transport.calls) {
    expect(call.modelId).toBe("openai:gpt-6.1-sol")
    expect(call.sent).toContain(MARKER)
    expect(call.sent).not.toContain(SAVED)
  }
  expect(metadataRows().latest?.data).toMatchObject({ title: "NEW" })
}, 30_000)

it.each([
  { reason: "missing", arrange: () => fs.appendFileSync(path.join(workspace, "config.yaml"), "  prompt: metadata_missing_c4\n"), prompt: "metadata_missing_c4" },
  // A directory where the selected template file belongs: present but not a readable file.
  { reason: "unreadable", arrange: () => { fs.rmSync(path.join(bookPrompts, "metadata_extraction.liquid")); fs.mkdirSync(path.join(bookPrompts, "metadata_extraction.liquid")) }, prompt: "metadata_extraction" },
])("Metadata: a $reason required prompt fails the operation with a typed error before any provider call and keeps the prior Metadata", async ({ reason, arrange, prompt }) => {
  arrange()
  const before = metadataRows()
  const result = await runCli()
  expect(transport.calls).toEqual([])
  expect(result.steps.statuses.get("metadata")).not.toBe("complete")
  const error = result.steps.errors.get("metadata")
  expect(error).toMatchObject({ name: "PromptInputUnavailableError", code: "PROMPT_INPUT_UNAVAILABLE", reason, prompt })
  expect(metadataRows()).toEqual(before)
  expect(before.latest?.data).toEqual(PRIOR)
}, 30_000)

it("Metadata: a render-time include keeps the existing live render, so an unrelated broken entry in a prompt root does not refuse the operation", async () => {
  // A book edit whose include target is known only at render time, and a dangling entry the prompt never uses.
  fs.writeFileSync(path.join(workspace, "prompts", "meta_partial_c4.liquid"), "DYNAMIC-PARTIAL-TEXT")
  fs.symlinkSync(path.join(workspace, "nowhere.liquid"), path.join(workspace, "prompts", "junk.liquid"))
  fs.writeFileSync(path.join(bookPrompts, "metadata_extraction.liquid"),
    bundled.replace('{% chat role: "system" %}\n', `{% chat role: "system" %}\n${MARKER} {% assign part = "meta_partial_c4" %}{% include part %} `))
  const result = await runCli()
  expect(result.steps.errors.get("metadata")).toBeUndefined()
  expect(result.steps.statuses.get("metadata")).toBe("complete")
  expect(transport.calls.length).toBeGreaterThan(0)
  for (const call of transport.calls) {
    expect(call.sent).toContain(MARKER)
    expect(call.sent).toContain("DYNAMIC-PARTIAL-TEXT")
  }
  expect(metadataRows().latest?.data).toMatchObject({ title: "NEW" })
}, 30_000)
