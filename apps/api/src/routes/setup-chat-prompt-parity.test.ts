// SPEC-0011 C4 (#1367): before a book exists, the Add Book assistant's chat
// resolves its prompt from the supplied shared prompts root only — a global
// edit, else the bundled template — for the effective setup model, with no
// book root and no book state. Real: the chat route, createChatModel, the
// prompt engine, the LLM client/cache/render path. Isolated: the credential
// gate (assertModel) and the provider transport (an offline stub). Legacy
// precedence only.
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { Hono } from "hono"
import { z } from "zod"
import { SetupChatInput, type SetupRecommendation } from "@adt/types"
import type { StructuredTextRequest } from "@adt/llm"

const REPLY = { reply: "Picture beside the words keeps them readable.", suggestion: null, followUps: [] }
// `respond` lets a case answer call n (1-based) differently; by default every call gets REPLY.
const transport = vi.hoisted(() => ({
  calls: [] as Array<{ modelId: string; sent: string }>,
  respond: undefined as ((call: number) => unknown) | undefined,
  /** Records the shared producer's captures (the real function runs). */
  captures: [] as Array<import("@adt/types").CapturedPromptInput>,
}))
vi.mock("@adt/llm", async (original) => {
  const real = await original<typeof import("@adt/llm")>()
  // Keep the real client/prompt/cache path; replace only provider transport.
  return { ...real,
    captureTaskPromptInput: (...args: Parameters<typeof real.captureTaskPromptInput>) => {
      const frozen = real.captureTaskPromptInput(...args)
      transport.captures.push(frozen.input)
      return frozen
    },
    createLLMModel: (options: Parameters<typeof real.createLLMModel>[0]) => real.createLLMModel({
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
          return { object: (transport.respond?.(transport.calls.length) ?? REPLY) as T, usage: { inputTokens: 1, outputTokens: 1 } }
        },
      }),
    }).freeze(),
  }) }
})
import { SETUP_CHAT_LOG_STEP } from "@adt/storage"
import { createSetupChatRoutes, SETUP_CHAT_PROMPT } from "./setup-chat.js"
import { holdRecommendationForTest } from "./setup-recommendation.js"

const VARIANT_MARKER = "GLOBAL-VARIANT-SETUP-C4"
const BASE_MARKER = "GLOBAL-BASE-SETUP-C4"
const DECOY = "CWD-DECOY-SETUP-C4"
const ASSISTANT_MODEL = "openai:gpt-6-luna"
const DEFAULT_MODEL = "openai:gpt-6.1-sol"
const VARIANT = `${SETUP_CHAT_PROMPT}__openai_gpt_6_luna`
const bundledRoot = path.resolve("prompts") // the repo's bundled templates (tests run from the repo root)
const bundled = fs.readFileSync(path.join(bundledRoot, `${SETUP_CHAT_PROMPT}.liquid`), "utf8")
const input = SetupChatInput.parse({
  candidates: [{ id: "two_column_story", pages: 4 }, { id: "fixed_layout", pages: 3 }],
  allowed: ["two_column_story", "fixed_layout"],
  layoutNames: { two_column_story: "Picture beside the words", fixed_layout: "Keep the printed page" },
  question: "Which one is better on a phone?",
  locale: "en",
})
const rec = { facts: [], measured: { pageStorage: "single-pages", textLayer: "digital" }, lockedSettings: [], pageCount: 8 }
let workspace: string, books: string, supplied: string

/** A legacy global edit as the API writes it (routes/prompts.ts): a version plus `.current`. */
function writeGlobalEdit(root: string, name: string, marker: string, version = "20261230T000000000Z.liquid") {
  const dir = path.join(root, ".versions", name)
  fs.mkdirSync(dir, { recursive: true })
  const edited = bundled.replace('{% chat role: "system" %}\n', `{% chat role: "system" %}\n${marker} `)
  expect(edited).not.toBe(bundled)
  fs.writeFileSync(path.join(dir, version), edited)
  fs.writeFileSync(path.join(dir, ".current"), version)
}

beforeEach(() => {
  workspace = fs.mkdtempSync(path.join(os.tmpdir(), "setup-chat-prompts-"))
  books = path.join(workspace, "books")
  fs.mkdirSync(books)
  // The supplied shared root: bundled templates, plus global edits per case.
  supplied = path.join(workspace, "shared", "prompts")
  fs.cpSync(bundledRoot, supplied, { recursive: true })
  // The working directory's own prompts carry decoy edits for both names.
  const cwdPrompts = path.join(workspace, "prompts")
  fs.cpSync(bundledRoot, cwdPrompts, { recursive: true })
  writeGlobalEdit(cwdPrompts, SETUP_CHAT_PROMPT, DECOY)
  writeGlobalEdit(cwdPrompts, VARIANT, DECOY)
  transport.calls = []
  transport.respond = undefined
  transport.captures = []
})
afterEach(() => {
  vi.restoreAllMocks()
  fs.rmSync(workspace, { recursive: true, force: true })
})

async function ask(config: string) {
  const configPath = path.join(workspace, "config.yaml")
  fs.writeFileSync(configPath, `structure_types: {}\nrole_types: {}\n${config}`)
  vi.spyOn(process, "cwd").mockReturnValue(workspace)
  const id = `setup-c4-${Math.random().toString(36).slice(2)}`
  holdRecommendationForTest({ ...rec, id } as unknown as SetupRecommendation)
  const app = new Hono().route("/api", createSetupChatRoutes(books, supplied, configPath, { assertModel: () => {} }))
  const res = await app.request(`/api/setup-recommendation/${id}/chat`, { method: "POST", body: JSON.stringify(input), headers: { "Content-Type": "application/json" } })
  expect(res.status).toBe(200)
  expect(transport.calls).toHaveLength(1)
  // No book root and no book state: only the shared setup cache exists under the books dir.
  expect(fs.readdirSync(books)).toEqual([".cache"])
  return transport.calls[0]
}

it("sends the supplied root's global edit for the effective setup model's variant", async () => {
  writeGlobalEdit(supplied, VARIANT, VARIANT_MARKER)
  writeGlobalEdit(supplied, SETUP_CHAT_PROMPT, BASE_MARKER)
  const call = await ask(`default_model: ${DEFAULT_MODEL}\nsetup_assistant_model: ${ASSISTANT_MODEL}\n`)
  expect(call.modelId).toBe(ASSISTANT_MODEL)
  expect(call.sent).toContain(VARIANT_MARKER)
  expect(call.sent).not.toContain(BASE_MARKER)
  expect(call.sent).not.toContain(DECOY)
  // The assistant's own setting is recorded as the model's own source.
  expect(transport.captures).toHaveLength(1)
  expect(transport.captures[0]).toMatchObject({ model: { effective: ASSISTANT_MODEL, source: { kind: "own" } }, selection: { tier: "prompts-dir", resolvedName: VARIANT } })
})

it("sends the supplied root's global base edit when the effective model has no variant", async () => {
  writeGlobalEdit(supplied, VARIANT, VARIANT_MARKER)
  writeGlobalEdit(supplied, SETUP_CHAT_PROMPT, BASE_MARKER)
  const call = await ask(`default_model: ${DEFAULT_MODEL}\n`)
  expect(call.modelId).toBe(DEFAULT_MODEL)
  expect(call.sent).toContain(BASE_MARKER)
  expect(call.sent).not.toContain(VARIANT_MARKER)
  expect(call.sent).not.toContain(DECOY)
})

it("sends the bundled template when the supplied root has no global edit", async () => {
  const call = await ask(`default_model: ${DEFAULT_MODEL}\nsetup_assistant_model: ${ASSISTANT_MODEL}\n`)
  expect(call.modelId).toBe(ASSISTANT_MODEL)
  expect(call.sent).toContain("You are the ADT Wizard, the assistant in ADT Studio's Add Book flow.")
  expect(call.sent).not.toContain(VARIANT_MARKER)
  expect(call.sent).not.toContain(BASE_MARKER)
  expect(call.sent).not.toContain(DECOY)
})

it("captures once per question: a retry sends the captured bytes, the next question captures again", async () => {
  const configPath = path.join(workspace, "config.yaml")
  fs.writeFileSync(configPath, `structure_types: {}\nrole_types: {}\ndefault_model: ${DEFAULT_MODEL}\n`)
  vi.spyOn(process, "cwd").mockReturnValue(workspace)
  writeGlobalEdit(supplied, SETUP_CHAT_PROMPT, "GLOBAL-FIRST-SETUP-C4")
  // The first attempt's answer does not fit, so the question retries; meanwhile a newer global edit is saved.
  transport.respond = (call) => {
    if (call !== 1) return undefined
    writeGlobalEdit(supplied, SETUP_CHAT_PROMPT, "GLOBAL-SECOND-SETUP-C4", "20261231T000000000Z.liquid")
    return { reply: "", suggestion: null, followUps: [] }
  }
  const id = `setup-c4-${Math.random().toString(36).slice(2)}`
  holdRecommendationForTest({ ...rec, id } as unknown as SetupRecommendation)
  const app = new Hono().route("/api", createSetupChatRoutes(books, supplied, configPath, { assertModel: () => {} }))
  const post = () => app.request(`/api/setup-recommendation/${id}/chat`, { method: "POST", body: JSON.stringify(input), headers: { "Content-Type": "application/json" } })

  expect((await post()).status).toBe(200)
  expect(transport.calls).toHaveLength(2)
  // One no-book admission for the question, from the shared producer: no book root, no book evidence.
  expect(transport.captures).toHaveLength(1)
  expect(transport.captures[0]).toMatchObject({
    task: SETUP_CHAT_LOG_STEP, precedence: "legacy", namespace: { status: "no-book-root" },
    model: { effective: DEFAULT_MODEL, source: { kind: "default" } },
    selection: { kind: "legacy-file", tier: "prompts-dir", resolvedName: SETUP_CHAT_PROMPT, version: "20261230T000000000Z.liquid" },
    legacyBookObservations: { modelEdit: { status: "not-observed" }, baseEdit: { status: "not-observed" } },
    projection: null,
  })
  for (const call of transport.calls) {
    expect(call.sent).toContain("GLOBAL-FIRST-SETUP-C4")
    expect(call.sent).not.toContain("GLOBAL-SECOND-SETUP-C4")
  }

  expect((await post()).status).toBe(200)
  expect(transport.calls).toHaveLength(3)
  expect(transport.captures).toHaveLength(2)
  expect(transport.captures[1].selection.version).toBe("20261231T000000000Z.liquid")
  expect(transport.captures[1].revision).not.toBe(transport.captures[0].revision)
  expect(transport.calls[2].sent).toContain("GLOBAL-SECOND-SETUP-C4")
  expect(transport.calls[2].sent).not.toContain("GLOBAL-FIRST-SETUP-C4")
  expect(fs.readdirSync(books)).toEqual([".cache"])
})
