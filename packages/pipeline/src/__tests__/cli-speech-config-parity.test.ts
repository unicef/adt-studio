// SPEC-0011 C4 (#1367): the actual CLI entry point (`cli.ts`) reads speech
// configuration from the same folder as the API — the `config/` directory next
// to CONFIG_PATH (apps/api/src/routes/tts.ts getConfigDir), else `<cwd>/config`.
// The observable is the Speech Preparation (core-tts-catalog) executor: the
// core_tts_profiles.yaml guidance it loads is rendered into the
// core_tts_preparation prompt and reaches the provider transport. Real:
// cli.ts root derivation, the DAG executor, profile loading, the LLM
// client/cache/render path. Isolated: extraction admission (fresh), DAG
// scheduling (core-tts-catalog only) and the provider transport. No paid calls.
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { z } from "zod"
import { createBookStorage } from "@adt/storage"
import type { StructuredTextRequest } from "@adt/llm"

const transport = vi.hoisted(() => ({
  calls: [] as string[],
  run: undefined as Promise<unknown> | undefined,
  /** The options cli.ts actually passed to runFullPipeline. */
  options: undefined as { configPath?: string; configDir?: string } | undefined,
  exits: [] as unknown[],
}))
vi.mock("../extraction-admission.ts", async (original) => ({
  ...await original<typeof import("../extraction-admission.js")>(),
  prepareExtractionAdmission: (_book: string, inputs: { startPage?: number; endPage?: number }) =>
    ({ outcome: "fresh", inputs: { startPage: inputs.startPage ?? 1, endPage: inputs.endPage ?? 1 } }),
}))
vi.mock("../dag.ts", async (original) => {
  const real = await original<typeof import("../dag.js")>()
  return { ...real, runPipelineDAG: (executors: Parameters<typeof real.runPipelineDAG>[0], progress: Parameters<typeof real.runPipelineDAG>[1], _stages: unknown, signal?: AbortSignal) =>
    real.runPipelineDAG(new Map([["core-tts-catalog", executors.get("core-tts-catalog")!]]), progress, ["translate"], signal) }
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
          transport.calls.push([request.system ?? "", ...request.messages.map(message => text(message.content))].join("\n"))
          const object = { entries: [{ id: "pg001_t001", speech_text: "Twelve apples", transformation_kinds: ["language-normalization"], failure_reason: null }] }
          return { object: object as T, usage: { inputTokens: 1, outputTokens: 1 } }
        },
      }),
    }).freeze(),
  }) }
})

const DEPLOY = "DEPLOY-PROFILE-C4"
const DECOY = "CWD-DECOY-PROFILE"
const repo = process.cwd()
let workspace: string, books: string

function writeProfiles(dir: string, marker: string) {
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, "core_tts_profiles.yaml"), `default: Say numbers as words. ${marker}\n`)
}

beforeEach(() => {
  workspace = fs.mkdtempSync(path.join(os.tmpdir(), "cli-speech-config-"))
  books = path.join(workspace, "books")
  fs.symlinkSync(path.join(repo, "prompts"), path.join(workspace, "prompts"))
  fs.symlinkSync(path.join(repo, "templates"), path.join(workspace, "templates"))
  const config = "default_model: openai:gpt-6.1-sol\nconcurrency: 1\nstructure_types: {}\nrole_types: {}\ncore_tts:\n  max_retries: 0\n"
  // The working directory's own config.yaml and config/ folder: the decoy roots.
  fs.writeFileSync(path.join(workspace, "config.yaml"), config)
  writeProfiles(path.join(workspace, "config"), DECOY)
  // A deployment config elsewhere, with its speech settings beside it as the API reads them.
  fs.mkdirSync(path.join(workspace, "deploy"))
  fs.writeFileSync(path.join(workspace, "deploy", "config.yaml"), config)
  writeProfiles(path.join(workspace, "deploy", "config"), DEPLOY)
  fs.writeFileSync(path.join(workspace, "fixture.pdf"), "extraction admission is isolated in this CLI test")
  const storage = createBookStorage("speech", books)
  storage.putNodeData("metadata", "book", { language_code: "en" })
  storage.putNodeData("text-catalog", "book", { entries: [{ id: "pg001_t001", text: "12 apples" }], generatedAt: "fixture" })
  storage.close()
  transport.calls = []; transport.run = undefined; transport.options = undefined; transport.exits = []
})
afterEach(() => {
  vi.restoreAllMocks()
  fs.rmSync(workspace, { recursive: true, force: true })
})

async function runCli(configEnv?: string) {
  const argv = process.argv, promptsVar = process.env.PROMPTS_DIR, configVar = process.env.CONFIG_PATH
  delete process.env.PROMPTS_DIR
  if (configEnv === undefined) delete process.env.CONFIG_PATH
  else process.env.CONFIG_PATH = configEnv
  vi.spyOn(process, "cwd").mockReturnValue(workspace)
  vi.spyOn(process, "exit").mockImplementation(((code?: number) => { transport.exits.push(code) }) as typeof process.exit)
  vi.spyOn(process.stderr, "write").mockImplementation(() => true)
  process.argv = [argv[0], "cli.js", "speech", path.join(workspace, "fixture.pdf"), "--books-dir", books]
  try {
    vi.resetModules()
    await import("../cli.js")
    await vi.waitFor(() => expect(transport.run).toBeDefined())
    return await transport.run as { steps: { statuses: Map<string, string> } }
  } finally {
    process.argv = argv
    if (promptsVar === undefined) delete process.env.PROMPTS_DIR
    else process.env.PROMPTS_DIR = promptsVar
    if (configVar === undefined) delete process.env.CONFIG_PATH
    else process.env.CONFIG_PATH = configVar
    vi.restoreAllMocks()
  }
}

it("default: without CONFIG_PATH the CLI sends the working directory's config/ speech profile", async () => {
  const result = await runCli()
  expect(transport.exits).toEqual([])
  expect(result.steps.statuses.get("core-tts-catalog")).toBe("complete")
  expect(transport.options?.configDir).toBeUndefined()
  expect(transport.calls).toHaveLength(1)
  expect(transport.calls[0]).toContain(DECOY)
})

it("CONFIG_PATH: the CLI sends the speech profile from the config/ folder beside CONFIG_PATH, as the API reads it", async () => {
  const result = await runCli(path.join(workspace, "deploy", "config.yaml"))
  expect(transport.exits).toEqual([])
  expect(result.steps.statuses.get("core-tts-catalog")).toBe("complete")
  expect(transport.calls).toHaveLength(1)
  expect(transport.calls[0]).toContain(DEPLOY)
  expect(transport.calls[0]).not.toContain(DECOY)
})
