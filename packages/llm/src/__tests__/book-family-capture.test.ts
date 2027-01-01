import { createHash, randomUUID } from "node:crypto"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { PromptNamespaceState, promptLegacyEvidenceCanonical, type PromptLegacyEvidenceEntry, type PromptNamespaceState as State } from "@adt/types"

// The namespace read is observed and, where a case needs a state B1 cannot
// publish (an empty legacy copy, a migration cause, recorded evidence), replaced.
const hooks = vi.hoisted(() => ({
  read: null as null | ((real: (...args: unknown[]) => State, ...args: unknown[]) => State),
  calls: [] as unknown[][],
}))
vi.mock("../prompt-store-read.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("../prompt-store-read.js")>()
  return {
    readPromptNamespace: (...args: unknown[]) => {
      hooks.calls.push(args)
      const through = real.readPromptNamespace as unknown as (...args: unknown[]) => State
      return hooks.read ? hooks.read(through, ...args) : through(...args)
    },
  }
})

import { bookFamilyBoundInputsDigest, bookFamilyRevisionInputs, captureBookFamilyRequests, PromptInputRequestError, PromptInputUnavailableError } from "../prompt-inputs.js"
import { capturePromptSources, promptModelFolderName } from "../prompt.js"
import { savePromptVersion } from "../prompt-store.js"

const FAMILY = "page_sectioning"
const MODEL = "openai:gpt-5"
const BASE = "openai:gpt-4o"
const ROOT_ID = "book-1"
const sha = (text: string) => createHash("sha256").update(text, "utf8").digest("hex")

let tmp: string, book: string, prompts: string
let observerCalls: string[]
let evidenceEntries: PromptLegacyEvidenceEntry[]
const write = (dir: string, name: string, text: string) => {
  fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true })
  fs.writeFileSync(path.join(dir, name), text)
}
const observe = (family: string) => {
  observerCalls.push(family)
  return { digest: sha(promptLegacyEvidenceCanonical(family, evidenceEntries)), entries: evidenceEntries }
}
const SIBLINGS = [{ name: "page_sectioning_refinement", modelId: MODEL }, { name: "translation", modelId: MODEL }]
const requests = [{ name: FAMILY, modelId: MODEL, task: "page_sectioning" }, ...SIBLINGS]
const run = (overrides: Partial<Parameters<typeof captureBookFamilyRequests>[0]> = {}) => captureBookFamilyRequests({
  roots: { book, prompts }, basePromptModelId: BASE, requests, activated: [FAMILY], bookRootId: ROOT_ID,
  observeLegacyEvidence: observe, ...overrides,
})
const unavailable = (reason: string) => expect.objectContaining({ code: "PROMPT_INPUT_UNAVAILABLE", reason })

/** A namespace state the real store would report, with the bound digest in its revision. */
const crafted = (bound: string, fields: Record<string, unknown>): State => PromptNamespaceState.parse({ revision: `pr1-${sha(bound)}`, ...fields })
/** The same committed state on every read, with each read's bound digest in its revision. */
const committed = (fields: Record<string, unknown>) => (_real: unknown, _root: unknown, _target: unknown, bound: unknown) => crafted(bound as string, fields)
const selection = (generation: number, fields: Record<string, unknown>) => ({
  format: 1, selectionId: randomUUID(), generation, previousSelectionId: generation === 1 ? null : randomUUID(), createdAt: "2027-01-01T00:00:00.000Z", ...fields,
})
const versionMeta = (content: string, extra: Record<string, unknown> = {}) => ({
  format: 1, versionId: randomUUID(), contentSha256: sha(content), byteLength: Buffer.byteLength(content),
  createdAt: "2027-01-01T00:00:00.000Z", origin: "legacy-snapshot", savedModel: null, shippedBase: { status: "unknown" }, ...extra,
})

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "book-family-"))
  book = path.join(tmp, "book", "prompts")
  prompts = path.join(tmp, "prompts")
  write(prompts, "page_sectioning.liquid", "SHIPPED {% include '_rules' %}")
  write(prompts, "_rules.liquid", "shipped rules")
  write(prompts, "page_sectioning_refinement.liquid", "SHIPPED REFINE")
  write(prompts, "translation.liquid", "SHIPPED TRANSLATE")
  // Legacy book edits: the activated family's Sol edit, and a sibling's base edit.
  write(book, ".versions/page_sectioning__openai_gpt_5/.current", "b.liquid\n")
  write(book, ".versions/page_sectioning__openai_gpt_5/b.liquid", "BOOK SOL {% include '_rules' %}")
  write(book, "page_sectioning_refinement.liquid", "BOOK REFINE")
  write(book, "_rules.liquid", "book rules")
  evidenceEntries = [{ location: "versions", variant: "openai_gpt_5", selection: { via: "pointer", currentSha256: sha("b.liquid\n"), file: { name: "b.liquid", sha256: sha("BOOK SOL {% include '_rules' %}"), byteLength: 31 } } }]
  observerCalls = []
  hooks.read = null
  hooks.calls = []
})
afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }))

describe("per-request family roots (capture)", () => {
  it("narrows only the named template, keeps every root for includes, and leaves unnarrowed captures unchanged", async () => {
    const plain = capturePromptSources([book, prompts], { requests: SIBLINGS, basePromptModelId: BASE })
    expect(capturePromptSources([book, prompts], { requests: SIBLINGS.map((r) => ({ ...r })), basePromptModelId: BASE }).digest).toBe(plain.digest)
    const narrowed = capturePromptSources([book, prompts], {
      requests: [{ name: FAMILY, modelId: MODEL, familyRoots: [prompts] }, ...SIBLINGS], basePromptModelId: BASE,
    })
    expect(narrowed.requests.map((r) => r.resolved)).toEqual(["1:page_sectioning.liquid", "0:page_sectioning_refinement.liquid", "1:translation.liquid"])
    const { createPromptEngine } = await import("../prompt.js")
    const engine = createPromptEngine(narrowed)
    // The family comes from the prompts root; its include resolves as for any template found there.
    expect(await engine.renderText(FAMILY, {}, { modelId: MODEL })).toBe("SHIPPED shipped rules")
    expect(await engine.renderText("page_sectioning_refinement", {}, { modelId: MODEL })).toBe("BOOK REFINE")
    expect(() => capturePromptSources([book, prompts], { requests: [{ name: FAMILY, familyRoots: [prompts] }, { name: FAMILY, modelId: MODEL }], basePromptModelId: BASE })).toThrow(/disagree/)
    expect(() => capturePromptSources([book, prompts], { requests: [{ name: FAMILY, familyRoots: [tmp] }], basePromptModelId: BASE })).toThrow(/capture roots/)
  })
})

describe("captureBookFamilyRequests", () => {
  it("does no namespace, observer or extra work without an activated family", () => {
    const result = run({ activated: [] })
    expect(result.facts).toEqual([])
    expect(observerCalls).toEqual([])
    expect(hooks.calls).toEqual([])
    expect(result.capture.digest).toBe(capturePromptSources([book, prompts], { requests: requests.map(({ name, modelId }) => ({ name, modelId })), basePromptModelId: BASE }).digest)
  })

  it("serves a legacy activated family exactly as the legacy reader, with its projection and a revision bound to the fresh evidence", () => {
    const result = run()
    const plain = capturePromptSources([book, prompts], { requests: requests.map(({ name, modelId }) => ({ name, modelId })), basePromptModelId: BASE })
    expect(result.capture.digest).toBe(plain.digest)
    const [fact] = result.facts
    expect(fact).toMatchObject({ state: "legacy", served: { kind: "legacy", sourceId: "0:.versions/page_sectioning__openai_gpt_5" }, evidence: { marker: "legacy" } })
    expect(fact!.projection).toMatchObject({ outcome: "selected" })
    expect(fact!.consent).toEqual(["legacy", "0:.versions/page_sectioning__openai_gpt_5", sha("BOOK SOL {% include '_rules' %}")])
    // Both reads bound the observer's digest and the inherited content, never a placeholder or the capture digest.
    const bound = bookFamilyBoundInputsDigest(sha(promptLegacyEvidenceCanonical(FAMILY, evidenceEntries)), sha("SHIPPED {% include '_rules' %}"))
    expect(hooks.calls.map((call) => call[2])).toEqual([bound, bound])
    expect(observerCalls).toEqual([FAMILY, FAMILY])
  })

  it("serves a saved version for the activated family only; legacy siblings keep their book edits", async () => {
    const bound = bookFamilyBoundInputsDigest(sha(promptLegacyEvidenceCanonical(FAMILY, evidenceEntries)), sha("SHIPPED {% include '_rules' %}"))
    const { readPromptNamespace } = await import("../prompt-store.js")
    const ctx = { rootDir: book, rootId: ROOT_ID, externallySerialized: true as const, legacyRetentionVerified: true as const }
    const target = { scope: "book" as const, family: FAMILY }
    const root = { rootDir: book, rootId: ROOT_ID }
    const legacy = readPromptNamespace(root, target, bound)
    savePromptVersion(ctx, target, { expectedRevision: legacy.revision, boundInputsDigest: bound, content: "SAVED {% include '_rules' %}", intent: "save", savedModel: MODEL, shippedBase: { status: "unknown" }, currentEffectiveContentSha256: null })
    hooks.calls = []
    const result = run()
    expect(await result.engine.renderText(FAMILY, {}, { modelId: MODEL })).toBe("SAVED book rules")
    expect(await result.engine.renderText("page_sectioning_refinement", {}, { modelId: MODEL })).toBe("BOOK REFINE")
    expect(await result.engine.renderText("translation", {}, { modelId: MODEL })).toBe("SHIPPED TRANSLATE")
    const [fact] = result.facts
    expect(fact).toMatchObject({ state: "materialized", generation: 1, cause: "save", served: { kind: "version", legacySource: null }, evidence: { marker: "unrecorded" } })
    expect(fact!.revision).toBe(readPromptNamespace(root, target, bound).revision)
    expect(fact!.consent[0]).toBe("book-namespace")
    expect(hooks.calls).toHaveLength(2)
  })

  it("serves inherit for the activated family alone, and an empty legacy version as present", async () => {
    hooks.read = committed({ state: "materialized", generation: 1, selection: selection(1, { kind: "inherit", cause: "migration" }), selected: null })
    const inherit = run()
    expect(await inherit.engine.renderText(FAMILY, {}, { modelId: MODEL })).toBe("SHIPPED shipped rules")
    expect(await inherit.engine.renderText("page_sectioning_refinement", {}, { modelId: MODEL })).toBe("BOOK REFINE")
    expect(inherit.facts[0]).toMatchObject({ served: { kind: "inherit", sourceId: "1:page_sectioning.liquid" }, consent: ["legacy", "1:page_sectioning.liquid", sha("SHIPPED {% include '_rules' %}")] })

    const empty = versionMeta("")
    hooks.read = committed({ state: "materialized", generation: 1, selection: selection(1, { kind: "version", cause: "migration", versionId: empty.versionId }), selected: { metadata: empty, content: "" } })
    const served = run()
    expect(await served.engine.renderText(FAMILY, {}, { modelId: MODEL })).toBe("")
    expect(served.facts[0]).toMatchObject({ served: { kind: "version", versionId: empty.versionId, contentSha256: sha("") } })
  })

  it("serves an unresolved snapshot's entry for the model, else the generic one, else inherit", async () => {
    const forModel = versionMeta("SOL ENTRY"), generic = versionMeta("GENERIC ENTRY")
    const snapshot = (entries: Array<[unknown, ReturnType<typeof versionMeta>, string]>) => committed({
      state: "unresolved", generation: 1,
      selection: selection(1, { kind: "unresolved", cause: "migration-unresolved", snapshot: entries.map(([candidate, meta]) => ({ candidate, versionId: meta.versionId })) }),
      snapshot: entries.map(([candidate, metadata, content]) => ({ candidate, metadata, content })),
    })
    hooks.read = snapshot([[{ kind: "model", modelId: MODEL }, forModel, "SOL ENTRY"], [{ kind: "generic" }, generic, "GENERIC ENTRY"]])
    expect(await run().engine.renderText(FAMILY, {}, { modelId: MODEL })).toBe("SOL ENTRY")
    hooks.read = snapshot([[{ kind: "generic" }, generic, "GENERIC ENTRY"]])
    expect(await run().engine.renderText(FAMILY, {}, { modelId: MODEL })).toBe("GENERIC ENTRY")
    hooks.read = snapshot([[{ kind: "model", modelId: "anthropic:other" }, forModel, "SOL ENTRY"]])
    expect(await run().engine.renderText(FAMILY, {}, { modelId: MODEL })).toBe("SHIPPED shipped rules")
  })

  it("keeps consent for a same-choice, same-bytes migration and changes it for any managed selection, including A→B→A", () => {
    const legacy = run().facts[0]!.consent
    const bytes = "BOOK SOL {% include '_rules' %}"
    const legacySource = { location: "versions", variant: "openai_gpt_5", name: "b.liquid" }
    const at = (generation: number, cause: string, meta = versionMeta(bytes, { legacySource })) => {
      hooks.read = committed({ state: "materialized", generation, selection: selection(generation, { kind: "version", cause, versionId: meta.versionId }), selected: { metadata: meta, content: bytes } })
      return run().facts[0]!.consent
    }
    expect(at(1, "migration")).toEqual(legacy)
    expect(at(1, "save", versionMeta(bytes, { origin: "save" }))).not.toEqual(legacy)
    const a = at(1, "migration"), b = at(2, "restore"), aAgain = at(3, "restore")
    expect(a).toEqual(legacy)
    expect(new Set([JSON.stringify(a), JSON.stringify(b), JSON.stringify(aAgain)]).size).toBe(3)
    // The same bytes under another legacy file are another choice.
    expect(at(1, "migration", versionMeta(bytes, { legacySource: { location: "flat", variant: null } }))).not.toEqual(legacy)
  })

  it("refuses before serving when the evidence, the inherited content or the selection moves during the capture, or diverges from the marker", () => {
    // An old-build Use default between the two observations removes the recorded location.
    let calls = 0
    const moving = (family: string) => {
      const entries = ++calls === 2 ? [] : evidenceEntries
      return { digest: sha(promptLegacyEvidenceCanonical(family, entries)), entries }
    }
    expect(() => run({ observeLegacyEvidence: moving })).toThrow(unavailable("namespace-unavailable"))

    let reads = 0
    hooks.read = (_r, _root, _t, bound) => {
      reads += 1
      return crafted(bound as string, { state: "materialized", generation: reads, selection: selection(reads, { kind: "inherit", cause: "reset" }), selected: null })
    }
    expect(() => run()).toThrow(unavailable("namespace-unavailable"))

    hooks.read = null
    let inheritedReads = 0
    const original = fs.readFileSync
    vi.spyOn(fs, "readFileSync").mockImplementation(((file: fs.PathOrFileDescriptor, ...rest: unknown[]) => {
      // The shipped family changes after the pre-capture probe read it.
      if (String(file) === path.join(prompts, "page_sectioning.liquid") && ++inheritedReads >= 2) return "SHIPPED CHANGED"
      return (original as (...args: unknown[]) => unknown)(file, ...rest)
    }) as typeof fs.readFileSync)
    try { expect(() => run()).toThrow(unavailable("namespace-unavailable")) }
    finally { vi.restoreAllMocks() }

    // Simulates a materialized family's read state carrying the marker's evidence: a pre-D write since first publication.
    const recorded = { format: "legacy-evidence-v1", family: FAMILY, entries: [], digest: sha(promptLegacyEvidenceCanonical(FAMILY, [])) }
    hooks.read = committed({ state: "materialized", generation: 1, selection: selection(1, { kind: "inherit", cause: "migration" }), selected: null, legacyEvidence: recorded })
    observerCalls = []
    expect(() => run()).toThrow(unavailable("legacy-diverged"))
    expect(observerCalls).toEqual([FAMILY])
    evidenceEntries = []
    expect(run().facts[0]).toMatchObject({ evidence: { marker: "matched" } })
  })

  it("refuses an unsupported activation, a repeated or task-less activated request, and a malformed observer", () => {
    for (const overrides of [
      { activated: ["page_sectioning_refinement"] },
      { requests: [...requests, { name: FAMILY, modelId: "anthropic:other", task: "page_sectioning" }] },
      { requests: [{ name: FAMILY, modelId: MODEL }, ...SIBLINGS] },
    ]) expect(() => run(overrides)).toThrow(PromptInputRequestError)
    expect(hooks.calls).toEqual([])
    expect(() => run({ observeLegacyEvidence: () => ({ digest: "0".repeat(64), entries: evidenceEntries }) })).toThrow(unavailable("namespace-unavailable"))
    expect(() => run({ observeLegacyEvidence: () => { throw new Error("EACCES") } })).toThrow(PromptInputUnavailableError)
  })
})

describe("bookFamilyRevisionInputs (shared by capture, writer and read)", () => {
  const SOL = "openai:gpt-6-sol"
  const LUNA = "openai:gpt-6-luna"
  const inputs = (modelId: string) => bookFamilyRevisionInputs({ roots: { book, prompts }, family: FAMILY, modelId, basePromptModelId: BASE, observeLegacyEvidence: observe })

  it("binds the effective model's inherited content, so Sol and Luna get different revisions that the writer reproduces", async () => {
    write(prompts, `${promptModelFolderName(LUNA)}/${FAMILY}.liquid`, "LUNA SHIPPED")
    const sol = inputs(SOL)
    const luna = inputs(LUNA)
    expect(sol.evidence.digest).toBe(luna.evidence.digest)
    expect(sol.inheritedContentSha256).toBe(sha("SHIPPED {% include '_rules' %}"))
    expect(luna.inheritedContentSha256).toBe(sha("LUNA SHIPPED"))
    expect(luna.boundInputsDigest).toBe(bookFamilyBoundInputsDigest(luna.evidence.digest, sha("LUNA SHIPPED")))
    expect(luna.boundInputsDigest).not.toBe(sol.boundInputsDigest)

    const { readPromptNamespace } = await import("../prompt-store.js")
    const root = { rootDir: book, rootId: ROOT_ID }
    const target = { scope: "book" as const, family: FAMILY }
    const [fact] = run({ requests: [{ name: FAMILY, modelId: LUNA, task: "page_sectioning" }, ...SIBLINGS] }).facts
    expect(fact!.revision).toBe(readPromptNamespace(root, target, inputs(LUNA).boundInputsDigest).revision)
    expect(fact!.revision).not.toBe(readPromptNamespace(root, target, inputs(SOL).boundInputsDigest).revision)

    // A write presenting the captured revision succeeds only with the same family and model's inputs.
    const ctx = { rootDir: book, rootId: ROOT_ID, externallySerialized: true as const, legacyRetentionVerified: true as const }
    const save = (boundInputsDigest: string) => savePromptVersion(ctx, target, {
      expectedRevision: fact!.revision, boundInputsDigest, content: "SAVED", intent: "save", savedModel: LUNA,
      shippedBase: { status: "unknown" }, currentEffectiveContentSha256: null,
    })
    expect(() => save(inputs(SOL).boundInputsDigest)).toThrow(expect.objectContaining({ code: "PROMPT_CONFLICT" }))
    expect(save(inputs(LUNA).boundInputsDigest).outcome).toBe("published")
  })

  it("refuses a family that cannot be activated, and a forged observation", () => {
    expect(() => bookFamilyRevisionInputs({ roots: { book, prompts }, family: "translation", modelId: SOL, basePromptModelId: BASE, observeLegacyEvidence: observe }))
      .toThrow(PromptInputRequestError)
    expect(() => bookFamilyRevisionInputs({ roots: { book, prompts }, family: FAMILY, modelId: SOL, basePromptModelId: BASE, observeLegacyEvidence: () => ({ digest: "0".repeat(64), entries: evidenceEntries }) }))
      .toThrow(unavailable("namespace-unavailable"))
  })
})
