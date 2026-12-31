/**
 * SPEC-0011 C (#1367): no-read records of consumed late prompt phases
 * (Storyboard answer and visual review), derived only from evidence the
 * actual late evaluator issued and consumed.
 */
import { createHash } from "node:crypto"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { CapturedPromptPhaseInput } from "@adt/types"
import { capturePromptSources, createLatePromptPhaseEvaluator } from "../prompt.js"
import { derivePromptPhaseInput, PromptInputRequestError } from "../prompt-inputs.js"

const BASE = "openai:gpt-5.4", VARIANT = "openai:gpt-6-luna"
const sha = (text: string) => createHash("sha256").update(text, "utf8").digest("hex")
const ANSWER_VARIANT = '{% chat role: "user" %}variant {% include target %}{% endchat %}'
const DYN = "dynamic late"
const REVIEW_V2 = '{% chat role: "user" %}review {{ x }}{% endchat %}'
const page = { pageId: "p1", sectionId: "s1" }
const answerScope = { ...page, role: "answer" as const }, reviewScope = { ...page, role: "review" as const }
const answerRequest = { name: "answer", modelId: VARIANT }, reviewRequest = { name: "review" }
const answerContext = { target: "dyn" }, reviewContext = { x: 1 }
const answerIdentity = { task: "render_strategies.quiz", model: { effective: VARIANT, source: { kind: "own" as const } } }
const reviewIdentity = { task: "visual_review", model: { effective: BASE, source: { kind: "default" as const } } }

let root: string, book: string, prompts: string
const write = (rel: string, text: string) => { const target = path.join(root, rel); fs.mkdirSync(path.dirname(target), { recursive: true }); fs.writeFileSync(target, text) }
beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "phase-input-")))
  book = path.join(root, "book"); prompts = path.join(root, "prompts")
  write("prompts/answer.liquid", '{% chat role: "user" %}base {% include target %}{% endchat %}')
  write("prompts/openai_gpt_6_luna/answer.liquid", ANSWER_VARIANT)
  write("prompts/dyn.liquid", DYN)
  write("prompts/review.liquid", '{% chat role: "user" %}shipped review{% endchat %}')
  write("book/.versions/review/.current", "v2.liquid")
  write("book/.versions/review/v2.liquid", REVIEW_V2)
})
afterEach(() => { vi.restoreAllMocks(); fs.rmSync(root, { recursive: true, force: true }) })

function evaluator(options: { sourceOverrides?: Record<string, string> } = {}) {
  const captured = capturePromptSources([book, prompts], { requests: [answerRequest, reviewRequest], basePromptModelId: BASE, ...options })
  const owner = {}
  const phases = createLatePromptPhaseEvaluator(captured, owner, [
    { ...answerScope, requests: [answerRequest] }, { ...reviewScope, requests: [reviewRequest] },
  ], { canonicalBookDir: book, assertActive() {} }, { admittedAtMs: 12001, metadata: () => ({ mtimeMs: 1000, ctimeMs: 1000 }) })
  const run = async (scope: typeof answerScope | typeof reviewScope, request: { name: string; modelId?: string }, context: Record<string, unknown>, consume = true) => {
    const prepared = await phases.prepare(owner, scope, request, context)
    const messages = consume ? phases.consume(owner, scope, request, context, prepared) : null
    return { prepared, messages }
  }
  return { captured, phases, owner, run }
}
const roots = () => ({ book, prompts })

it("records a consumed dynamic answer phase: variant entry, late dependency hashes, strategy task", async () => {
  const { captured, phases, run } = evaluator()
  const { prepared, messages } = await run(answerScope, answerRequest, answerContext)
  expect(messages).toEqual([{ role: "user", content: [{ type: "text", text: "variant dynamic late" }] }])
  const record = derivePromptPhaseInput(prepared.evidence, { ...answerIdentity, scope: answerScope, roots: roots() })
  expect(CapturedPromptPhaseInput.parse(record)).toEqual(record)
  expect(Object.isFrozen(record)).toBe(true)
  expect(record).toMatchObject({
    format: 1, kind: "prompt-phase", phase: "answer", name: "answer", task: "render_strategies.quiz",
    model: { effective: VARIANT, source: { kind: "own" }, promptModelId: VARIANT },
    precedence: "legacy", namespace: { status: "not-observed" },
    selection: { kind: "legacy-file", tier: "prompts-dir", sourceId: "1:openai_gpt_6_luna/answer.liquid", resolvedName: "answer__openai_gpt_6_luna", version: null },
    content: {
      sha256: sha(ANSWER_VARIANT),
      dependencies: [{ sourceId: "1:dyn.liquid", sha256: sha(DYN), bytes: Buffer.byteLength(DYN) }],
      contextDigest: prepared.evidence.contextDigest, phaseDigest: prepared.evidence.digest,
      capture: { digest: captured.digest, kind: "captured-liquid-sources", complete: false },
    },
    provenance: { shippedBase: { status: "unknown" } },
  })
  expect(record.revision).toMatch(/^pp1-[a-f0-9]{64}$/)
  phases.dispose()
})

it("records a consumed review phase from a selected book version under the visual_review step", async () => {
  const { phases, run } = evaluator()
  const { prepared } = await run(reviewScope, reviewRequest, reviewContext)
  const record = derivePromptPhaseInput(prepared.evidence, { ...reviewIdentity, scope: reviewScope, roots: roots() })
  expect(record).toMatchObject({
    phase: "review", task: "visual_review", model: { effective: BASE, source: { kind: "default" }, promptModelId: null },
    selection: { kind: "legacy-file", tier: "book", sourceId: "0:.versions/review/v2.liquid", resolvedName: "review", version: "v2.liquid" },
    content: { sha256: sha(REVIEW_V2), dependencies: [] },
  })
  phases.dispose()
})

it("derives without reading after disk changes and disposal, keeping the consumed bytes' hashes", async () => {
  const { phases, run } = evaluator()
  const { prepared } = await run(answerScope, answerRequest, answerContext)
  const options = { ...answerIdentity, scope: answerScope, roots: roots() }
  const first = derivePromptPhaseInput(prepared.evidence, options)
  phases.dispose()
  write("prompts/openai_gpt_6_luna/answer.liquid", "CHANGED"); write("prompts/dyn.liquid", "CHANGED")
  const calls: string[] = []
  for (const name of ["readFileSync", "existsSync", "statSync", "lstatSync", "readdirSync", "realpathSync", "openSync", "readSync"] as const) {
    const original = fs[name] as (...args: unknown[]) => unknown
    vi.spyOn(fs, name).mockImplementation(((...args: unknown[]) => { calls.push(name); return original(...args) }) as never)
  }
  const again = derivePromptPhaseInput(prepared.evidence, options)
  expect(calls).toEqual([])
  expect(again).toEqual(first)
  expect(again.content.sha256).toBe(sha(ANSWER_VARIANT))
  expect(again.content.dependencies[0].sha256).toBe(sha(DYN))
})

it("refuses evidence that was prepared but never consumed, or structurally rebuilt", async () => {
  const { phases, run } = evaluator()
  const unconsumed = await run(reviewScope, reviewRequest, reviewContext, false)
  expect(() => derivePromptPhaseInput(unconsumed.prepared.evidence, { ...reviewIdentity, scope: reviewScope, roots: roots() })).toThrow(PromptInputRequestError)
  const consumed = await run(answerScope, answerRequest, answerContext)
  const forged = JSON.parse(JSON.stringify(consumed.prepared.evidence))
  expect(() => derivePromptPhaseInput(forged, { ...answerIdentity, scope: answerScope, roots: roots() })).toThrow(PromptInputRequestError)
  expect(() => derivePromptPhaseInput({ ...consumed.prepared.evidence }, { ...answerIdentity, scope: answerScope, roots: roots() })).toThrow(PromptInputRequestError)
  phases.dispose()
})

it("refuses a wrong scope, roots, model or phase task, and an invalid source", async () => {
  const { phases, run } = evaluator()
  const { prepared } = await run(answerScope, answerRequest, answerContext)
  const ok = { ...answerIdentity, scope: answerScope, roots: roots() }
  const refused = [
    { ...ok, scope: { ...answerScope, sectionId: "s2" } },
    { ...ok, scope: { ...answerScope, role: "review" as const } },
    { ...ok, roots: { book: prompts, prompts: book } },
    { ...ok, roots: { book, prompts: path.join(root, "other") } },
    { ...ok, roots: { book: null, prompts } },
    { ...ok, model: { effective: BASE, source: { kind: "own" as const } } },
    { ...ok, task: "visual_review" },
    { ...ok, task: "web-rendering" },
    { ...ok, task: "unknown_step" },
    { ...ok, model: { ...ok.model, source: { kind: "invalid" } } },
  ]
  for (const options of refused) expect(() => derivePromptPhaseInput(prepared.evidence, options as never), JSON.stringify(options)).toThrow(PromptInputRequestError)
  const review = await run(reviewScope, reviewRequest, reviewContext)
  expect(() => derivePromptPhaseInput(review.prepared.evidence, { ...reviewIdentity, task: "render_strategies.quiz", scope: reviewScope, roots: roots() })).toThrow(PromptInputRequestError)
  phases.dispose()
})

it("an override-served phase still executes, but has no record", async () => {
  const { phases, run } = evaluator({ sourceOverrides: { [path.join(prompts, "dyn.liquid")]: "draft dependency" } })
  const { prepared, messages } = await run(answerScope, answerRequest, answerContext)
  expect(messages).toEqual([{ role: "user", content: [{ type: "text", text: "variant draft dependency" }] }])
  expect(prepared.evidence.dependencyLookups.some(lookup => lookup.origin === "override")).toBe(true)
  expect(() => derivePromptPhaseInput(prepared.evidence, { ...answerIdentity, scope: answerScope, roots: roots() })).toThrow(PromptInputRequestError)
  phases.dispose()
})

it("keeps the evaluator's consume and disposal semantics", async () => {
  const { phases, owner, run } = evaluator()
  const { prepared, messages } = await run(answerScope, answerRequest, answerContext)
  expect(phases.consume(owner, answerScope, answerRequest, answerContext, prepared)).toEqual(messages)
  expect(() => phases.consume({}, answerScope, answerRequest, answerContext, prepared)).toThrow(expect.objectContaining({ code: "PHASE_SCOPE_MISMATCH" }))
  expect(() => phases.consume(owner, answerScope, answerRequest, { target: "other" }, prepared)).toThrow(expect.objectContaining({ code: "PHASE_NOT_PREPARED" }))
  phases.dispose()
  expect(() => phases.consume(owner, answerScope, answerRequest, answerContext, prepared)).toThrow(expect.objectContaining({ code: "PHASE_DISPOSED" }))
})
