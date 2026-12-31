// SPEC-0011 C (#1367), acceptance row "Caller parity / M11": with a stranded
// global prompt lock, the actual bounded-Sectioning CLI entry point (`cli.ts`)
// still sends the committed global and book prompt bytes, takes no prompt
// mutation gate, runs no migration and changes neither the lock nor any prompt
// root. The lock is the global prompt gate's own artifact for the directory that
// holds the committed global selections, owned by a foreign host: the gate can
// never prove that owner dead, so it refuses and never replaces it.
//
// Same technique as cli-sectioning-prompt-parity.test.ts. Real: cli.ts argument
// and root derivation, writer admission and bounded-window persistence, the DAG
// prompt engine, the LLM client/cache/render path and the Sectioning executor.
// Isolated: extraction admission (fresh), DAG scheduling (Sectioning stage only)
// and the provider transport.
//
// Pre-D legacy only: the C read path never reads a D store, so there is no
// initialized namespace, migration, recovery or platform closure here. The book
// root's prompt gate is the book-writer admission the CLI itself holds for the
// run, so a stranded book lock is governed by that existing admission, not by
// this test.
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { randomUUID } from "node:crypto"
import { spawnSync } from "node:child_process"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { z } from "zod"
import { createBookStorage } from "@adt/storage"
import { GlobalPromptWriterOwner } from "@adt/types"
import type { StructuredTextRequest } from "@adt/llm"
// The inactive global prompt gate, built in this workspace; it is not in the package exports.
import { withGlobalPromptWriter } from "../../../storage/dist/global-prompt-writer.js"

const transport = vi.hoisted(() => ({
  calls: [] as Array<{ modelId: string; sent: string }>,
  run: undefined as Promise<unknown> | undefined,
  exits: [] as unknown[],
}))
vi.mock("../extraction-admission.ts", async (original) => ({
  ...await original<typeof import("../extraction-admission.js")>(),
  prepareExtractionAdmission: (_book: string, inputs: { startPage?: number; endPage?: number }) =>
    ({ outcome: "fresh", inputs: { startPage: inputs.startPage ?? 1, endPage: inputs.endPage ?? 7 } }),
}))
vi.mock("../dag.ts", async (original) => {
  const real = await original<typeof import("../dag.js")>()
  return { ...real, runPipelineDAG: (executors: Parameters<typeof real.runPipelineDAG>[0], progress: Parameters<typeof real.runPipelineDAG>[1], _stages: unknown, signal?: AbortSignal) =>
    real.runPipelineDAG(executors, progress, ["sectioning"], signal) }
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
          const object = { reasoning: "valid", sections: [{ section_type: "text_only", background_color: "white", text_color: "black", page_number: 2, nodes: [{ role: "text", text: "Bounded page" }] }] }
          return { object: object as T, usage: { inputTokens: 1, outputTokens: 1 } }
        },
      }),
    }).freeze(),
  }) }
})

const GLOBAL_MARKER = "GLOBAL-SAVED-STRANDED-LOCK"
const BOOK_MARKER = "BOOK-EDIT-STRANDED-LOCK"
const TASK_MODEL = "openai:gpt-6-luna" // has a bundled page_sectioning variant
const VARIANT = "page_sectioning__openai_gpt_6_luna"
const repo = process.cwd()
let workspace: string, books: string, prompts: string, bookPrompts: string

/** Every entry below a folder: directories and file bytes. */
function tree(folder: string, prefix = ""): Record<string, string> {
  const found: Record<string, string> = {}
  for (const name of fs.readdirSync(folder).sort()) {
    const file = path.join(folder, name), key = prefix + name
    if (fs.lstatSync(file).isDirectory()) { found[`${key}/`] = "<dir>"; Object.assign(found, tree(file, `${key}/`)) }
    else found[key] = fs.readFileSync(file, "utf8")
  }
  return found
}

beforeEach(() => {
  workspace = fs.mkdtempSync(path.join(os.tmpdir(), "cli-stranded-prompt-lock-"))
  books = path.join(workspace, "books")
  prompts = path.join(workspace, "prompts")
  fs.cpSync(path.join(repo, "prompts"), prompts, { recursive: true })
  fs.symlinkSync(path.join(repo, "templates"), path.join(workspace, "templates"))
  fs.writeFileSync(path.join(workspace, "config.yaml"), `default_model: openai:gpt-6.1-sol\nconcurrency: 1\nstructure_types:\n  paragraph: Paragraph\nrole_types:\n  text: Text\nsection_types:\n  text_only: Text\npage_sectioning:\n  model: ${TASK_MODEL}\n  mode: page\n  max_retries: 0\n  max_refinements: 0\n`)
  fs.writeFileSync(path.join(workspace, "fixture.pdf"), "extraction admission is isolated in this CLI test")
  const storage = createBookStorage("bounded", books)
  for (const n of [2, 7]) {
    storage.putExtractedPage({ pageId: `p${n}`, pageNumber: n, text: `Page ${n} words`, positionedText: { drawItems: [], pageWidth: 4, pageHeight: 6, renderWidth: 4, renderHeight: 6 }, images: [], pageImage: { imageId: `p${n}_page`, pageId: `p${n}`, buffer: Buffer.from("pixels"), hash: "test", format: "png", width: 4, height: 6 } })
    storage.putNodeData("image-filtering", `p${n}`, { images: [] })
  }
  storage.putNodeData("metadata", "book", { language_code: "en" })
  storage.putNodeData("book-outline", "book", { entries: [], styleClusters: [], reasoning: "fixture" })
  storage.close()
  bookPrompts = path.join(books, "bounded", "prompts")
  fs.mkdirSync(bookPrompts, { recursive: true })
  transport.calls = []; transport.run = undefined; transport.exits = []
})
afterEach(() => {
  vi.restoreAllMocks()
  fs.rmSync(workspace, { recursive: true, force: true })
})

it("M11: bounded CLI Sectioning sends the committed global and book prompt bytes despite a stranded global prompt lock, and changes neither", async () => {
  // A committed global selection, as the API saves it: a version plus `.current`.
  const bundled = fs.readFileSync(path.join(prompts, "openai_gpt_6_luna", "page_sectioning.liquid"), "utf8")
  const versions = path.join(prompts, ".versions", VARIANT)
  fs.mkdirSync(versions, { recursive: true })
  fs.writeFileSync(path.join(versions, "20261230T000000000Z.liquid"), bundled.replace('{% chat role: "system" %}\n', `{% chat role: "system" %}\n${GLOBAL_MARKER} `))
  fs.writeFileSync(path.join(versions, ".current"), "20261230T000000000Z.liquid")
  // A legacy book edit of the template's literal include (book root first in include lookup).
  fs.writeFileSync(path.join(bookPrompts, "_reading_direction.liquid"), `${BOOK_MARKER}\n${fs.readFileSync(path.join(prompts, "_reading_direction.liquid"), "utf8")}`)

  // The stranded lock: a strict global gate owner record on a foreign host, at the gate's lock path for this root.
  const lock = path.join(prompts, ".global-prompt-writer.json")
  const owner = GlobalPromptWriterOwner.parse({ format: "adt-global-prompt-owner-v1", token: randomUUID(), pid: spawnSync(process.execPath, ["-e", ""]).pid, host: `${os.hostname()}-elsewhere` })
  fs.writeFileSync(lock, JSON.stringify(owner))
  const globalBefore = tree(prompts), bookBefore = tree(bookPrompts)
  // It is this root's gate lock: the gate refuses a mutation and leaves everything as it was.
  const refuse = () => {
    let admitted = false
    expect(() => withGlobalPromptWriter(prompts, () => { admitted = true })).toThrow(expect.objectContaining({ code: "GLOBAL_PROMPTS_BUSY" }))
    expect(admitted).toBe(false)
    expect(tree(prompts)).toEqual(globalBefore)
  }
  refuse()

  const argv = process.argv, env = process.env.PROMPTS_DIR, configVar = process.env.CONFIG_PATH
  delete process.env.PROMPTS_DIR; delete process.env.CONFIG_PATH
  vi.spyOn(process, "cwd").mockReturnValue(workspace)
  vi.spyOn(process, "exit").mockImplementation(((code?: number) => { transport.exits.push(code) }) as typeof process.exit)
  vi.spyOn(process.stderr, "write").mockImplementation(() => true)
  process.argv = [argv[0], "cli.js", "bounded", path.join(workspace, "fixture.pdf"), "--books-dir", books, "--start-page", "2", "--end-page", "2"]
  let result: { steps: { statuses: Map<string, string> } }
  try {
    vi.resetModules()
    await import("../cli.js")
    await vi.waitFor(() => expect(transport.run).toBeDefined())
    result = await transport.run as typeof result
  } finally {
    process.argv = argv
    if (env !== undefined) process.env.PROMPTS_DIR = env
    if (configVar !== undefined) process.env.CONFIG_PATH = configVar
    vi.restoreAllMocks()
  }

  expect(transport.exits).toEqual([])
  expect(result.steps.statuses.get("page-sectioning")).toBe("complete")
  // Only page 2, with the task model, the committed global selection and the book edit.
  expect(transport.calls).toHaveLength(1)
  expect(transport.calls[0].modelId).toBe(TASK_MODEL)
  expect(transport.calls[0].sent).toContain(GLOBAL_MARKER)
  expect(transport.calls[0].sent).toContain(BOOK_MARKER)
  expect(transport.calls[0].sent).toContain("Page 2 words")
  expect(transport.calls[0].sent).not.toContain("Page 7 words")
  // Nothing in either prompt root changed: the lock bytes, versions and `.current`;
  // no admission residue, no `.prompt-store`, no migration output.
  expect(tree(prompts)).toEqual(globalBefore)
  expect(tree(bookPrompts)).toEqual(bookBefore)
  expect(fs.readFileSync(lock, "utf8")).toBe(JSON.stringify(owner))
  // The lock is still stranded: the gate still refuses.
  refuse()
}, 30_000)
