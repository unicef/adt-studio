// SPEC-0011 C4/M11 (#1367): the actual CLI entry point (`cli.ts`) runs a
// bounded Sectioning window through the DAG's own prompt engine, and the
// provider transport receives the legacy global override selected for the
// effective task model — the same selection the landed #1501 producer reports
// for the same roots and model. Real: cli.ts argument/root derivation, writer
// admission and bounded-window persistence, the DAG prompt engine, the LLM
// client/cache/render path and the Sectioning executor. Isolated: extraction
// admission (fresh), DAG scheduling (Sectioning stage only) and the provider
// transport. Legacy precedence only; no D activation is implied.
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { z } from "zod"
import { createBookStorage } from "@adt/storage"
import { DEFAULT_BASE_PROMPT_MODEL_ID, resolveTaskModel } from "@adt/types"
import type { StructuredTextRequest } from "@adt/llm"

const transport = vi.hoisted(() => ({
  calls: [] as Array<{ modelId: string; sent: string }>,
  run: undefined as Promise<unknown> | undefined,
  /** The options cli.ts actually passed to runFullPipeline. */
  options: undefined as { promptsDir: string; templatesDir: string; webAssetsDir?: string; configPath?: string; startPage?: number; endPage?: number } | undefined,
  exits: [] as unknown[],
  /** Runs inside a provider call, after it is recorded (1-based call count). */
  onCall: undefined as ((call: number) => void) | undefined,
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
// The real runFullPipeline, observed only so the test can await cli.ts's run.
vi.mock("../pipeline-dag.ts", async (original) => {
  const real = await original<typeof import("../pipeline-dag.js")>()
  return { ...real, runFullPipeline: (...args: Parameters<typeof real.runFullPipeline>) => {
    transport.options = args[0]
    const run = real.runFullPipeline(...args)
    transport.run = run
    return run
  } }
})
vi.mock("@adt/llm", async (original) => {
  const real = await original<typeof import("@adt/llm")>()
  // Keep the real client/prompt/cache path; replace only provider transport.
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
          transport.onCall?.(transport.calls.length)
          const object = { reasoning: "valid", sections: [{ section_type: "text_only", background_color: "white", text_color: "black", page_number: 2, nodes: [{ role: "text", text: "Bounded page" }] }] }
          return { object: object as T, usage: { inputTokens: 1, outputTokens: 1 } }
        },
      }),
    }).freeze(),
  }) }
})
import { captureTaskPromptInput } from "@adt/llm"
import { LEGACY_PROMPT_PRECEDENCE } from "../easy-read.js"
import { loadBookConfig } from "../config.js"
import { runFullPipeline } from "../pipeline-dag.js"

const MARKER = "GLOBAL-OVERRIDE-M11"
const DECOY = "CWD-DECOY-NOT-CONFIGURED"
const TASK_MODEL = "openai:gpt-6-luna" // has a bundled page_sectioning variant
const DEFAULT_MODEL = "openai:gpt-6.1-sol" // has none: the base prompt
const VARIANT = "page_sectioning__openai_gpt_6_luna"
const repo = process.cwd()
let workspace: string, books: string, override: string

function seedBook(root: string) {
  const storage = createBookStorage("bounded", root)
  for (const n of [2, 7]) {
    storage.putExtractedPage({ pageId: `p${n}`, pageNumber: n, text: `Page ${n} words`, positionedText: { drawItems: [], pageWidth: 4, pageHeight: 6, renderWidth: 4, renderHeight: 6 }, images: [], pageImage: { imageId: `p${n}_page`, pageId: `p${n}`, buffer: Buffer.from("pixels"), hash: "test", format: "png", width: 4, height: 6 } })
    storage.putNodeData("image-filtering", `p${n}`, { images: [] })
  }
  storage.putNodeData("metadata", "book", { language_code: "en" })
  storage.putNodeData("book-outline", "book", { entries: [], styleClusters: [], reasoning: "fixture" })
  storage.close()
}

beforeEach(() => {
  workspace = fs.mkdtempSync(path.join(os.tmpdir(), "cli-sectioning-prompts-"))
  books = path.join(workspace, "books")
  // The CLI's roots are derived from its working directory: prompts/, templates/, config.yaml.
  fs.cpSync(path.join(repo, "prompts"), path.join(workspace, "prompts"), { recursive: true })
  fs.symlinkSync(path.join(repo, "templates"), path.join(workspace, "templates"))
  fs.writeFileSync(path.join(workspace, "config.yaml"), `default_model: ${DEFAULT_MODEL}\nconcurrency: 1\nstructure_types:\n  paragraph: Paragraph\nrole_types:\n  text: Text\nsection_types:\n  text_only: Text\npage_sectioning:\n  model: ${TASK_MODEL}\n  mode: page\n  max_retries: 0\n  max_refinements: 0\n`)
  fs.writeFileSync(path.join(workspace, "fixture.pdf"), "extraction admission is isolated in this CLI test")
  // A legacy global edit as the API writes it (routes/prompts.ts): a version plus `.current`.
  const bundled = fs.readFileSync(path.join(workspace, "prompts", "openai_gpt_6_luna", "page_sectioning.liquid"), "utf8")
  const versions = path.join(workspace, "prompts", ".versions", VARIANT)
  fs.mkdirSync(versions, { recursive: true })
  override = bundled.replace('{% chat role: "system" %}\n', `{% chat role: "system" %}\n${MARKER} `)
  expect(override).not.toBe(bundled)
  fs.writeFileSync(path.join(versions, "20261230T000000000Z.liquid"), override)
  fs.writeFileSync(path.join(versions, ".current"), "20261230T000000000Z.liquid")
  seedBook(books)
  transport.calls = []; transport.run = undefined; transport.options = undefined; transport.exits = []; transport.onCall = undefined
})
afterEach(() => {
  vi.restoreAllMocks()
  fs.rmSync(workspace, { recursive: true, force: true })
})

async function runCli({ bounded = true, promptsEnv, configEnv }: { bounded?: boolean; promptsEnv?: string; configEnv?: string } = {}) {
  const argv = process.argv, env = process.env.PROMPTS_DIR, configVar = process.env.CONFIG_PATH
  if (promptsEnv === undefined) delete process.env.PROMPTS_DIR
  else process.env.PROMPTS_DIR = promptsEnv
  if (configEnv === undefined) delete process.env.CONFIG_PATH
  else process.env.CONFIG_PATH = configEnv
  vi.spyOn(process, "cwd").mockReturnValue(workspace)
  vi.spyOn(process, "exit").mockImplementation(((code?: number) => { transport.exits.push(code) }) as typeof process.exit)
  vi.spyOn(process.stderr, "write").mockImplementation(() => true)
  process.argv = [argv[0], "cli.js", "bounded", path.join(workspace, "fixture.pdf"), "--books-dir", books, ...(bounded ? ["--start-page", "2", "--end-page", "2"] : [])]
  try {
    vi.resetModules()
    await import("../cli.js")
    await vi.waitFor(() => expect(transport.run).toBeDefined())
    return await transport.run
  } finally {
    process.argv = argv
    if (env === undefined) delete process.env.PROMPTS_DIR
    else process.env.PROMPTS_DIR = env
    if (configVar === undefined) delete process.env.CONFIG_PATH
    else process.env.CONFIG_PATH = configVar
    vi.restoreAllMocks()
  }
}

it("M11: bounded CLI Sectioning sends the global override selected for the effective task model, as the #1501 producer reports", async () => {
  const result = await runCli() as { steps: { statuses: Map<string, string> } }
  expect(transport.exits).toEqual([])
  expect(result.steps.statuses.get("page-sectioning")).toBe("complete")

  // Same task model and roots as the API's producer reads.
  const bookDir = path.join(books, "bounded")
  const config = loadBookConfig("bounded", books, path.join(workspace, "config.yaml"))
  const resolved = resolveTaskModel(config, "page_sectioning", config.default_model!)
  expect(resolved).toEqual({ model: TASK_MODEL, source: { kind: "own" } })
  const frozen = captureTaskPromptInput({ name: "page_sectioning", task: "page_sectioning",
    model: { effective: resolved.model, source: resolved.source }, basePromptModelId: config.base_prompt_model ?? DEFAULT_BASE_PROMPT_MODEL_ID, // as easy-read.ts:97
    roots: { book: path.join(bookDir, "prompts"), prompts: path.join(workspace, "prompts") }, precedence: LEGACY_PROMPT_PRECEDENCE })
  expect(frozen.input.selection).toMatchObject({ tier: "prompts-dir", resolvedName: VARIANT, version: "20261230T000000000Z.liquid" })
  expect(frozen.content).toBe(override)

  // Bounded: only page 2 reaches the provider, with the task model and the override bytes.
  expect(transport.calls).toHaveLength(1)
  expect(transport.calls[0].modelId).toBe(resolved.model)
  expect(transport.calls[0].modelId).not.toBe(DEFAULT_MODEL)
  expect(transport.calls[0].sent).toContain(MARKER)
  expect(transport.calls[0].sent).toContain("Page 2 words")
  expect(transport.calls[0].sent).not.toContain("Page 7 words")
  // The bounded window the CLI persisted for later readers.
  expect(config).toMatchObject({ start_page: 2, end_page: 2 })
  // PROMPTS_DIR unset: the CLI's default roots are unchanged.
  expect(transport.options).toMatchObject({ startPage: 2, endPage: 2, promptsDir: path.join(workspace, "prompts"),
    templatesDir: path.join(workspace, "templates"), webAssetsDir: path.join(workspace, "assets", "adt") })
  // CONFIG_PATH unset: no configPath is passed, so the global config stays cwd/config.yaml.
  expect(transport.options!.configPath).toBeUndefined()
}, 30_000)

it.each([
  { run: "ordinary", bounded: false, env: (deploy: string) => path.join(deploy, "prompts") },
  { run: "bounded", bounded: true, env: () => path.join("deploy", "prompts") }, // relative, resolved against the CLI's cwd
])("C4: $run CLI honours a configured PROMPTS_DIR over the cwd prompts, with templates as its sibling", async ({ bounded, env }) => {
  // The configured root holds the global override; cwd/prompts holds a decoy selection.
  const deploy = path.join(workspace, "deploy")
  fs.mkdirSync(deploy)
  fs.cpSync(path.join(workspace, "prompts"), path.join(deploy, "prompts"), { recursive: true })
  fs.symlinkSync(path.join(repo, "templates"), path.join(deploy, "templates"))
  const decoy = path.join(workspace, "prompts", ".versions", VARIANT, "20261230T000000000Z.liquid")
  fs.writeFileSync(decoy, override.replace(MARKER, DECOY))

  await runCli({ bounded, promptsEnv: env(deploy) })
  expect(transport.exits).toEqual([])
  // Same derivation as the API: PROMPTS_DIR resolved, templates its sibling; web assets unchanged.
  expect(transport.options).toMatchObject({ promptsDir: path.join(deploy, "prompts"), templatesDir: path.join(deploy, "templates"),
    webAssetsDir: path.join(workspace, "assets", "adt"), startPage: bounded ? 2 : undefined, endPage: bounded ? 2 : undefined })

  const config = loadBookConfig("bounded", books, path.join(workspace, "config.yaml"))
  const resolved = resolveTaskModel(config, "page_sectioning", config.default_model!)
  const frozen = captureTaskPromptInput({ name: "page_sectioning", task: "page_sectioning",
    model: { effective: resolved.model, source: resolved.source }, basePromptModelId: config.base_prompt_model ?? DEFAULT_BASE_PROMPT_MODEL_ID,
    roots: { book: path.join(books, "bounded", "prompts"), prompts: path.join(deploy, "prompts") }, precedence: LEGACY_PROMPT_PRECEDENCE })
  expect(frozen.input.selection).toMatchObject({ tier: "prompts-dir", resolvedName: VARIANT, version: "20261230T000000000Z.liquid" })
  expect(frozen.content).toBe(override)

  const pages = bounded ? ["Page 2 words"] : ["Page 2 words", "Page 7 words"]
  expect(transport.calls).toHaveLength(pages.length)
  for (const call of transport.calls) {
    expect(call.modelId).toBe(TASK_MODEL)
    expect(call.sent).toContain(MARKER)
    expect(call.sent).not.toContain(DECOY)
  }
  for (const page of pages) expect(transport.calls.some(call => call.sent.includes(page))).toBe(true)
  if (bounded) expect(transport.calls[0].sent).not.toContain("Page 7 words")
}, 30_000)

it("M11 control: without the global selection the same CLI run sends the bundled variant, so the assertion discriminates", async () => {
  fs.rmSync(path.join(workspace, "prompts", ".versions"), { recursive: true, force: true })
  await runCli()
  expect(transport.exits).toEqual([])
  expect(transport.calls).toHaveLength(1)
  expect(transport.calls[0].modelId).toBe(TASK_MODEL)
  expect(transport.calls[0].sent).not.toContain(MARKER)
}, 30_000)

it.each([
  { run: "ordinary", bounded: false, env: (deploy: string) => path.join(deploy, "config.yaml") },
  { run: "bounded", bounded: true, env: () => path.join("deploy", "config.yaml") }, // relative, resolved against the CLI's cwd
])("C4: $run CLI honours a configured CONFIG_PATH over the cwd config, so the effective task model matches the API", async ({ bounded, env }) => {
  // The configured config pins the Sectioning model; cwd/config.yaml is a decoy without that pin.
  const deploy = path.join(workspace, "deploy")
  fs.mkdirSync(deploy)
  fs.copyFileSync(path.join(workspace, "config.yaml"), path.join(deploy, "config.yaml"))
  const decoy = fs.readFileSync(path.join(workspace, "config.yaml"), "utf8").replace(`  model: ${TASK_MODEL}\n`, "")
  expect(decoy).not.toContain(TASK_MODEL)
  fs.writeFileSync(path.join(workspace, "config.yaml"), decoy)

  await runCli({ bounded, configEnv: env(deploy) })
  expect(transport.exits).toEqual([])
  // The configured file reaches runFullPipeline; prompt roots and the page window are unchanged.
  expect(transport.options).toMatchObject({ configPath: path.join(deploy, "config.yaml"), promptsDir: path.join(workspace, "prompts"),
    templatesDir: path.join(workspace, "templates"), startPage: bounded ? 2 : undefined, endPage: bounded ? 2 : undefined })

  // The API's model resolution and producer, given the configured file.
  const config = loadBookConfig("bounded", books, path.join(deploy, "config.yaml"))
  const resolved = resolveTaskModel(config, "page_sectioning", config.default_model!)
  expect(resolved).toEqual({ model: TASK_MODEL, source: { kind: "own" } })
  const frozen = captureTaskPromptInput({ name: "page_sectioning", task: "page_sectioning",
    model: { effective: resolved.model, source: resolved.source }, basePromptModelId: config.base_prompt_model ?? DEFAULT_BASE_PROMPT_MODEL_ID,
    roots: { book: path.join(books, "bounded", "prompts"), prompts: path.join(workspace, "prompts") }, precedence: LEGACY_PROMPT_PRECEDENCE })
  expect(frozen.input.selection).toMatchObject({ tier: "prompts-dir", resolvedName: VARIANT, version: "20261230T000000000Z.liquid" })

  const pages = bounded ? ["Page 2 words"] : ["Page 2 words", "Page 7 words"]
  expect(transport.calls).toHaveLength(pages.length)
  for (const call of transport.calls) {
    expect(call.modelId).toBe(TASK_MODEL)
    expect(call.modelId).not.toBe(DEFAULT_MODEL)
    expect(call.sent).toContain(MARKER)
  }
  for (const page of pages) expect(transport.calls.some(call => call.sent.includes(page))).toBe(true)
}, 30_000)

it("C4: an explicit programmatic configPath still wins over CONFIG_PATH; only the CLI entry reads the variable", async () => {
  const deploy = path.join(workspace, "deploy")
  fs.mkdirSync(deploy)
  fs.copyFileSync(path.join(workspace, "config.yaml"), path.join(deploy, "config.yaml"))
  const decoy = path.join(workspace, "decoy.yaml")
  fs.writeFileSync(decoy, fs.readFileSync(path.join(workspace, "config.yaml"), "utf8").replace(`  model: ${TASK_MODEL}\n`, ""))
  fs.copyFileSync(decoy, path.join(workspace, "config.yaml"))
  const configVar = process.env.CONFIG_PATH
  process.env.CONFIG_PATH = decoy
  try {
    await runFullPipeline({ label: "bounded", pdfPath: path.join(workspace, "fixture.pdf"), booksRoot: books, startPage: 2, endPage: 2,
      configPath: path.join(deploy, "config.yaml"), promptsDir: path.join(workspace, "prompts"), templatesDir: path.join(workspace, "templates") })
  } finally {
    if (configVar === undefined) delete process.env.CONFIG_PATH
    else process.env.CONFIG_PATH = configVar
  }
  expect(transport.calls).toHaveLength(1)
  expect(transport.calls[0].modelId).toBe(TASK_MODEL)
  expect(transport.calls[0].sent).toContain(MARKER)
}, 30_000)

it("C4: one ordinary CLI Sectioning operation keeps the prompt bytes it started with when the prompt is saved mid-operation", async () => {
  const versions = path.join(workspace, "prompts", ".versions", VARIANT)
  const saved = override.replace(MARKER, "SAVED-MID-OPERATION-C4")
  const saveNewVersion = () => {
    // A newer global version, written as the API writes it, while page 2's provider call is in flight.
    fs.writeFileSync(path.join(versions, "20261231T000000000Z.liquid"), saved)
    fs.writeFileSync(path.join(versions, ".current"), "20261231T000000000Z.liquid")
  }
  transport.onCall = (call) => { if (call === 1) saveNewVersion() }
  const result = await runCli({ bounded: false }) as { steps: { statuses: Map<string, string> } }
  expect(transport.exits).toEqual([])
  expect(result.steps.statuses.get("page-sectioning")).toBe("complete")
  expect(transport.calls.map((c) => c.sent.includes("Page 2 words") ? 2 : c.sent.includes("Page 7 words") ? 7 : 0)).toEqual([2, 7])
  // Both pages of the operation send the bytes captured when it started.
  for (const call of transport.calls) {
    expect(call.modelId).toBe(TASK_MODEL)
    expect(call.sent).toContain(MARKER)
    expect(call.sent).not.toContain("SAVED-MID-OPERATION-C4")
  }

  // The save was real: the next operation (a fresh book on the same roots) captures it.
  transport.calls = []; transport.run = undefined; transport.onCall = undefined
  books = path.join(workspace, "books-next")
  seedBook(books)
  await runCli({ bounded: true })
  expect(transport.exits).toEqual([])
  expect(transport.calls).toHaveLength(1)
  expect(transport.calls[0].sent).toContain("SAVED-MID-OPERATION-C4")
  expect(transport.calls[0].sent).not.toContain(MARKER)
}, 60_000)

it("C4: a missing prompt the operation needs fails the operation before any provider call", async () => {
  // Translation is enabled (en → fr) and names a prompt no root provides.
  fs.appendFileSync(path.join(workspace, "config.yaml"), "editing_language: fr\ntranslation:\n  prompt: translation_missing_c4\n")
  const result = await runCli({ bounded: false }) as { steps: { statuses: Map<string, string>; errors: Map<string, Error> } }
  expect(transport.calls).toEqual([])
  expect(result.steps.statuses.get("page-sectioning")).not.toBe("complete")
  const error = result.steps.errors.get("page-sectioning")
  expect(error).toMatchObject({ name: "PromptInputUnavailableError", code: "PROMPT_INPUT_UNAVAILABLE", reason: "missing" })
  expect(error?.message).toContain("translation_missing_c4")
}, 30_000)

it("S-1: CLI Sectioning with a render-time include succeeds beside an unrelated dangling prompts entry and keeps its captured bytes and absence across pages", async () => {
  const versions = path.join(workspace, "prompts", ".versions", VARIANT)
  const partial = path.join(workspace, "prompts", "sect_partial_s1.liquid")
  fs.writeFileSync(partial, "DYNAMIC-PARTIAL-S1")
  fs.writeFileSync(path.join(versions, "20261230T000000000Z.liquid"), override.replace(MARKER, `${MARKER} {% assign part = "sect_partial_s1" %}{% include part %}`))
  // Unrelated: a dangling entry no Sectioning render looks up; its target is outside the roots.
  const outside = path.join(workspace, "nowhere.liquid")
  fs.symlinkSync(outside, path.join(workspace, "prompts", "junk.liquid"))
  // While page 2's provider call is in flight: the partial changes and the dangling entry starts to resolve.
  transport.onCall = (call) => {
    if (call !== 1) return
    fs.writeFileSync(partial, "CHANGED-MID-OPERATION-S1")
    fs.writeFileSync(outside, "APPEARED-MID-OPERATION-S1")
  }
  const read = fs.readFileSync
  const outsideReads: string[] = []
  vi.spyOn(fs, "readFileSync").mockImplementation(((...args: Parameters<typeof read>) => {
    if (String(args[0]) === outside) outsideReads.push(String(args[0]))
    return read(...args)
  }) as typeof read)
  const result = await runCli({ bounded: false }) as { steps: { statuses: Map<string, string>; errors: Map<string, Error> } }
  expect(result.steps.errors.get("page-sectioning")).toBeUndefined()
  expect(result.steps.statuses.get("page-sectioning")).toBe("complete")
  expect(transport.calls.map((c) => c.sent.includes("Page 2 words") ? 2 : c.sent.includes("Page 7 words") ? 7 : 0)).toEqual([2, 7])
  for (const call of transport.calls) {
    expect(call.modelId).toBe(TASK_MODEL)
    expect(call.sent).toContain(MARKER)
    expect(call.sent).toContain("DYNAMIC-PARTIAL-S1")
    expect(call.sent).not.toContain("CHANGED-MID-OPERATION-S1")
    expect(call.sent).not.toContain("APPEARED-MID-OPERATION-S1")
  }
  expect(outsideReads).toEqual([])
}, 30_000)
