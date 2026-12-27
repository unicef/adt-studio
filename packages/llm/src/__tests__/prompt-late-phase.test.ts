import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { capturePromptContexts, capturePromptSources, createPromptEngine, createLatePromptPhaseEvaluator } from "../prompt.js"
let root: string
beforeEach(() => { root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "late-phase-"))) })
afterEach(() => { vi.restoreAllMocks(); fs.rmSync(root, { recursive: true, force: true }) })
const scope = { pageId: "p1", sectionId: "s1", role: "answer" as const }
const request = { name: "main" }
function write(name: string, text: string) { const target = path.join(root, name); fs.mkdirSync(path.dirname(target), { recursive: true }); fs.writeFileSync(target, text) }
it("compares actual imported historical sibling resolution and original namespace false", async () => {
  write(".versions/main/.current", "selected.liquid")
  write(".versions/main/selected.liquid", '{% chat role: "user" %}{% include target %}{% endchat %}')
  write(".versions/main/imported-custom.liquid", "historical")
  const context = { target: "imported-custom" }
  const expected = await createPromptEngine(root).renderPrompt("main", context)
  const captured = capturePromptSources(root, { requests: [request] })
  const owner = {}
  const phases = createLatePromptPhaseEvaluator(captured, owner, [{ ...scope, requests: [request] }], { canonicalBookDir: root, assertActive() {} }, { admittedAtMs: Date.now() })
  const result = await phases.prepare(owner, scope, request, context)
  expect(phases.consume(owner, scope, request, context, result)).toEqual(expected)
  phases.dispose()
})
it("compares nested historical import resolution", async () => {
  write(".versions/main/.current", "selected.liquid")
  write(".versions/main/selected.liquid", '{% chat role: "user" %}{% include target %}{% endchat %}')
  write(".versions/main/nested/custom.liquid", "nested historical")
  const context = { target: "nested/custom" }
  const expected = await createPromptEngine(root).renderPrompt("main", context)
  const captured = capturePromptSources(root, { requests: [request] }), owner = {}
  const phases = createLatePromptPhaseEvaluator(captured, owner, [{ ...scope, requests: [request] }], { canonicalBookDir: root, assertActive() {} }, { admittedAtMs: Date.now() })
  const result = await phases.prepare(owner, scope, request, context)
  expect(phases.consume(owner, scope, request, context, result)).toEqual(expected)
  phases.dispose()
})

import { createGlobalPromptReader, globalPromptAmbiguity } from "../global-prompt-reader.js"
import { createLLMModel } from "../client.js"
import { createProviderRegistry } from "../registry.js"
import { z } from "zod"
import type { AnyProviderModule } from "../ports/index.js"

it("pins metadata policy boundaries including writer-name lag, ctime, pointer and equality", () => {
  const admitted = Date.parse("2026-12-23T12:00:10.000Z")
  const cases = [
    ["20261223T120009000Z-000.liquid", admitted - 1000, admitted - 1000],
    ["20261223T120010000Z-000.liquid", admitted - 9000, admitted - 9000],
    ["20261223T120011000Z-000.liquid", admitted - 9000, admitted - 9000],
    ["imported.liquid", admitted - 9000, admitted - 1000],
    [".current", admitted - 1000, admitted - 1000],
    ["equal.liquid", admitted - 2000, admitted - 2000],
  ] as const
  for (const [name, mtimeMs, ctimeMs] of cases) {
    write(name, "value")
    const reader = createGlobalPromptReader(root, { admittedAtMs: admitted, metadata: () => ({ mtimeMs, ctimeMs }) }, () => {}, () => {})
    let error: unknown
    try { reader.file(path.join(root, name)) } catch (failure) { error = failure }
    expect(globalPromptAmbiguity(error)).toEqual({ logicalName: name })
    expect(globalPromptAmbiguity(Object.assign(new Error("forged"), { code: "GLOBAL_INPUT_AMBIGUOUS" }))).toBeUndefined()
    reader.dispose()
  }
})

it("fresh admission retries admit only after margin and retain first values without rereads", () => {
  write("custom.liquid", "first")
  let reads = 0
  const policy = (admittedAtMs: number) => ({ admittedAtMs, metadata: () => { reads++; return { mtimeMs: 10000, ctimeMs: 10000 } } })
  const target = path.join(root, "custom.liquid")
  const early = createGlobalPromptReader(root, policy(12000), () => {}, () => {})
  expect(() => early.file(target)).toThrow(); early.dispose()
  const later = createGlobalPromptReader(root, policy(12001), () => {}, () => {})
  expect(later.file(target)).toBe("first")
  const readCount = reads
  write("custom.liquid", "second")
  expect(later.file(target)).toBe("first")
  expect(reads).toBe(readCount)
  later.dispose()
})

it("real Liquid and LLM client stop dependent provider, continue independent page, then fresh retry", async () => {
  const book = path.join(root, "book"), shared = path.join(root, "shared")
  fs.mkdirSync(book); fs.mkdirSync(shared)
  write("shared/.versions/main/.current", "selected.liquid")
  write("shared/.versions/main/selected.liquid", '{% chat role: "user" %}{% include target %}{% endchat %}')
  write("shared/.versions/main/custom.liquid", "late global")
  write("shared/known.liquid", "known held")
  const roots = [shared, book]
  const captured = await capturePromptContexts(roots, { requests: [request], evaluations: [{ name: "main", context: { target: "known" } }] }), digest = captured.digest
  let providers = 0
  const registry = createProviderRegistry().register({
    manifest: { id: "fake", displayName: "fake", modalities: ["structured-text"], credentialFields: [],
      capabilities: { "structured-text": { strategies: ["native-schema"], recursiveSchemas: true, imageInput: false, temperature: true } },
      defaultModels: { "structured-text": "m" } },
    credentialSchema: z.object({}), cacheFingerprint: () => ({ adapterVersion: "test" }),
    createStructuredTextBackend: () => ({ generateStructured: async () => { providers++; return { object: { ok: true }, usage: { inputTokens: 1, outputTokens: 1 } } } }),
  } as AnyProviderModule).freeze()
  const other = { ...scope, pageId: "p2" }
  function model(admittedAtMs: number, source = captured) {
    const owner = {}
    const phases = createLatePromptPhaseEvaluator(source, owner, [{ ...scope, requests: [request] }, { ...other, requests: [request] }],
      { canonicalBookDir: book, assertActive() {} }, { admittedAtMs, metadata: () => ({ mtimeMs: 10000, ctimeMs: 10000 }) })
    const forScope = (selectedScope = scope) => {
      const engine = {
        fingerprint: () => source.digest, resolvePrompt: () => "main",
        renderText: async () => { throw new Error("unused") },
        renderPrompt: async (_name: string, context: Record<string, unknown>) => {
          const prepared = await phases.prepare(owner, selectedScope, request, context)
          return phases.consume(owner, selectedScope, request, context, prepared)
        },
      }
      return createLLMModel({ modelId: "fake:m", registry, promptEngine: engine, logLevel: "silent" })
    }
    return { phases, llm: forScope(), forScope }
  }
  const failing = model(12000)
  const options = { schema: z.object({ ok: z.boolean() }), prompt: "main", context: { target: "custom" } }
  const error = await failing.llm.generateObject(options).catch(error => error)
  expect(globalPromptAmbiguity(error)).toEqual({ logicalName: ".versions/main/custom.liquid" })
  expect(providers).toBe(0)
  // Same operation evaluator/first-observation store; only trusted page scope differs.
  await failing.forScope(other).generateObject({ ...options, context: { target: "known" } })
  expect(providers).toBe(1)
  const freshCapture = await capturePromptContexts(roots, { requests: [request], evaluations: [{ name: "main", context: { target: "known" } }] })
  expect(freshCapture).not.toBe(captured)
  const fresh = model(12001, freshCapture)
  await fresh.llm.generateObject(options)
  expect(providers).toBe(2)
  expect(captured.digest).toBe(digest)
  expect(captured.complete).toBe(false)
  failing.phases.dispose(); fresh.phases.dispose()
})

it("answer observations never authorize an initial unknown historical lookup; expired scope refuses cached consume", async () => {
  write(".versions/main/.current", "selected.liquid")
  write(".versions/main/selected.liquid", '{% chat role: "user" %}{% include target %}{% endchat %}')
  write(".versions/main/history.liquid", "history")
  const captured = capturePromptSources(root, { requests: [request] }), owner = {}
  const initial = { ...scope, role: "initial" as const }
  let active = true
  const phases = createLatePromptPhaseEvaluator(captured, owner, [{ ...scope, requests: [request] }, { ...initial, requests: [request] }],
    { canonicalBookDir: root, assertActive() { if (!active) throw new Error("scope expired") } }, { admittedAtMs: 12000 })
  const context = { target: "history" }
  const answer = await phases.prepare(owner, scope, request, context)
  await expect(phases.prepare(owner, initial, request, context)).rejects.toMatchObject({ code: "CAPTURE_MISS" })
  active = false
  expect(() => phases.consume(owner, scope, request, context, answer)).toThrow("scope expired")
  await expect(phases.prepare(owner, scope, request, context)).rejects.toThrow("scope expired")
  phases.dispose()
})

it("original held bytes and captured absences dominate late readers", async () => {
  write(".versions/main/.current", "selected.liquid")
  write(".versions/main/selected.liquid", '{% chat role: "user" %}{% include target %}{% endchat %}')
  write("part.liquid", "held")
  const captured = capturePromptSources(root, { requests: [request] }), owner = {}
  write("part.liquid", "changed"); write(".versions/main/part.liquid", "new shadow")
  let metadataReads = 0
  const phases = createLatePromptPhaseEvaluator(captured, owner, [{ ...scope, requests: [request] }],
    { canonicalBookDir: root, assertActive() {} }, { admittedAtMs: 12000, metadata() { metadataReads++; throw new Error("no new global facts") } })
  const context = { target: "part" }
  const result = await phases.prepare(owner, scope, request, context)
  expect(phases.consume(owner, scope, request, context, result)).toEqual([{ role: "user", content: [{ type: "text", text: "held" }] }])
  expect(metadataReads).toBe(0)
  expect(result.evidence.dependencyLookups).toEqual(expect.arrayContaining([expect.objectContaining({ target: "0:.versions/main/part.liquid", present: false })]))
  phases.dispose()
})


it("refuses global Reset deleting unseen historical winner before a captured lower fallback", async () => {
  const book = path.join(root, "book"), shared = path.join(root, "shared")
  fs.mkdirSync(book); fs.mkdirSync(shared)
  write("shared/.versions/main/.current", "selected.liquid")
  write("shared/.versions/main/selected.liquid", '{% chat role: "user" %}{% include target %}{% endchat %}')
  write("shared/.versions/main/custom.liquid", "admission winner")
  write("shared/known.liquid", "known initial")
  write("book/custom.liquid", "lower fallback")
  const roots = [shared, book], context = { target: "custom" }
  const baseline = await createPromptEngine(roots).renderPrompt("main", context)
  expect(baseline).toEqual([{ role: "user", content: [{ type: "text", text: "admission winner" }] }])
  const captured = await capturePromptContexts(roots, { requests: [request, { name: "custom" }], evaluations: [{ name: "main", context: { target: "known" } }] })
  // Source-equivalent global Reset: prompts.ts removes the version directory.
  fs.rmSync(path.join(shared, ".versions/main"), { recursive: true })
  const owner = {}, phases = createLatePromptPhaseEvaluator(captured, owner, [{ ...scope, requests: [request] }],
    { canonicalBookDir: book, assertActive() {} }, { admittedAtMs: 12001, metadata: () => ({ mtimeMs: 10000, ctimeMs: 10000 }) })
  const failure = await phases.prepare(owner, scope, request, context).catch(error => error)
  expect(globalPromptAmbiguity(failure)).toEqual({ logicalName: ".versions/main/custom.liquid" })
  phases.dispose()
})

it.each(["new-pointer", "restored-original"])("refuses global Reset/recreate %s despite restored known directory presence", async variant => {
  const book = path.join(root, "book"), shared = path.join(root, "shared")
  fs.mkdirSync(book); fs.mkdirSync(shared)
  const selected = '{% chat role: "user" %}{% include target %}{% endchat %}'
  write("shared/.versions/main/.current", "selected.liquid")
  write("shared/.versions/main/selected.liquid", selected)
  write("shared/.versions/main/custom.liquid", "admission winner")
  write("shared/known.liquid", "known initial")
  write("book/custom.liquid", "lower fallback")
  const roots = [shared, book]
  const captured = await capturePromptContexts(roots, { requests: [request, { name: "custom" }], evaluations: [{ name: "main", context: { target: "known" } }] })
  fs.rmSync(path.join(shared, ".versions/main"), { recursive: true })
  const version = variant === "new-pointer" ? "next.liquid" : "selected.liquid"
  write("shared/.versions/main/.current", version)
  write(`shared/.versions/main/${version}`, selected)
  const owner = {}, phases = createLatePromptPhaseEvaluator(captured, owner, [{ ...scope, requests: [request] }],
    { canonicalBookDir: book, assertActive() {} }, { admittedAtMs: 12001, metadata: () => ({ mtimeMs: 10000, ctimeMs: 10000 }) })
  const failure = await phases.prepare(owner, scope, request, { target: "custom" }).catch(error => error)
  expect(globalPromptAmbiguity(failure)).toEqual({ logicalName: ".versions/main/custom.liquid" })
  phases.dispose()
})


async function globalFixture() {
  const book = path.join(root, "book"), shared = path.join(root, "shared")
  fs.mkdirSync(book); fs.mkdirSync(shared)
  write("shared/.versions/main/.current", "selected.liquid")
  write("shared/.versions/main/selected.liquid", '{% chat role: "user" %}{% include target %}{% endchat %}')
  write("shared/.versions/main/custom.liquid", "first global")
  write("shared/known.liquid", "known initial")
  const captured = await capturePromptContexts([shared, book], { requests: [request], evaluations: [{ name: "main", context: { target: "known" } }] })
  const owner = {}
  return { book, shared, captured, owner }
}

it("unchanged original version ancestor permits first held global bytes without unrelated I/O or later refresh", async () => {
  const { book, shared, captured, owner } = await globalFixture()
  write("shared/.versions/unrelated/.current", "selected.liquid")
  write("shared/.versions/unrelated/selected.liquid", "unrelated")
  const stat = fs.statSync, seen: string[] = []
  vi.spyOn(fs, "statSync").mockImplementation(((...args: Parameters<typeof stat>) => { seen.push(String(args[0])); return stat(...args) }) as typeof stat)
  vi.spyOn(fs, "readdirSync").mockImplementation(() => { throw new Error("no directory listing permitted") })
  const phases = createLatePromptPhaseEvaluator(captured, owner, [{ ...scope, requests: [request] }],
    { canonicalBookDir: book, assertActive() {} }, { admittedAtMs: 12001, metadata: () => ({ mtimeMs: 10000, ctimeMs: 10000 }) })
  const context = { target: "custom" }, first = await phases.prepare(owner, scope, request, context)
  expect(phases.consume(owner, scope, request, context, first)).toEqual([{ role: "user", content: [{ type: "text", text: "first global" }] }])
  const count = seen.length
  fs.rmSync(path.join(shared, ".versions/main"), { recursive: true })
  const repeated = await phases.prepare(owner, scope, request, context)
  expect(phases.consume(owner, scope, request, context, repeated)).toEqual(phases.consume(owner, scope, request, context, first))
  expect(seen).toHaveLength(count)
  expect(seen.some(target => target.includes("unrelated"))).toBe(false)
  phases.dispose()
})

it("refuses ancestor replacement during first supplemental lookup before accepting absence", async () => {
  const { book, shared, captured, owner } = await globalFixture()
  let mutated = false
  const phases = createLatePromptPhaseEvaluator(captured, owner, [{ ...scope, requests: [request] }],
    { canonicalBookDir: book, assertActive() {} }, { admittedAtMs: 12001, metadata() {
      if (!mutated) { mutated = true; fs.rmSync(path.join(shared, ".versions/main"), { recursive: true }) }
      return { mtimeMs: 10000, ctimeMs: 10000 }
    } })
  const error = await phases.prepare(owner, scope, request, { target: "custom" }).catch(error => error)
  expect(mutated).toBe(true)
  expect(globalPromptAmbiguity(error)).toEqual({ logicalName: ".versions/main/custom.liquid" })
  phases.dispose()
})

it("cloned and fabricated legacy capture identity cannot gain global late authority", async () => {
  const { book, shared, owner } = await globalFixture()
  const genuine = capturePromptSources([shared, book], { requests: [request] })
  let metadata = 0
  for (const value of [{ ...genuine }, Object.create(genuine)] as typeof genuine[]) {
    expect(() => createLatePromptPhaseEvaluator(value, owner, [{ ...scope, requests: [request] }],
      { canonicalBookDir: book, assertActive() {} }, { admittedAtMs: 12001, metadata() { metadata++; return { mtimeMs: 10000, ctimeMs: 10000 } } })).toThrow()
  }
  expect(metadata).toBe(0)
})


it("preserves ordinary global root-level partial resolution without a version-parent prerequisite", async () => {
  const book = path.join(root, "book"), shared = path.join(root, "shared")
  fs.mkdirSync(book); fs.mkdirSync(shared)
  write("shared/main.liquid", '{% chat role: "user" %}{% include target %}{% endchat %}')
  write("shared/known.liquid", "known initial")
  write("shared/ordinary.liquid", "ordinary global")
  write("book/ordinary.liquid", "lower ordinary")
  const roots = [shared, book], context = { target: "ordinary" }
  const expected = await createPromptEngine(roots).renderPrompt("main", context)
  const captured = await capturePromptContexts(roots, { requests: [request], evaluations: [{ name: "main", context: { target: "known" } }] }), owner = {}
  const phases = createLatePromptPhaseEvaluator(captured, owner, [{ ...scope, requests: [request] }],
    { canonicalBookDir: book, assertActive() {} }, { admittedAtMs: 12001, metadata: () => ({ mtimeMs: 10000, ctimeMs: 10000 }) })
  const prepared = await phases.prepare(owner, scope, request, context)
  expect(phases.consume(owner, scope, request, context, prepared)).toEqual(expected)
  phases.dispose()
})

it("pins first supplemental directory and checks revoked scope before ancestor I/O", () => {
  const target = path.join(root, "child"); fs.mkdirSync(target)
  let active = true, checks = 0
  const reader = createGlobalPromptReader(root, { admittedAtMs: 12001, metadata: () => ({ mtimeMs: 1000, ctimeMs: 1000 }) }, () => { if (!active) throw new Error("expired") }, () => { checks++ })
  expect(reader.directory(target)).toBe(true)
  fs.rmSync(target, { recursive: true })
  expect(reader.directory(target)).toBe(true)
  expect(checks).toBe(2)
  active = false
  expect(() => reader.directory(target)).toThrow("expired")
  expect(checks).toBe(2)
  reader.dispose()
})

async function nestedGlobalFixture() {
  const book = path.join(root, "book"), shared = path.join(root, "shared")
  fs.mkdirSync(book); fs.mkdirSync(shared)
  write("shared/.versions/main/.current", "selected.liquid")
  write("shared/.versions/main/selected.liquid", '{% chat role: "user" %}{% include target %}{% endchat %}')
  write("shared/.versions/main/nested/custom.liquid", "nested admission winner")
  write("shared/known.liquid", "known initial")
  write("book/nested/custom.liquid", "nested lower fallback")
  const roots = [shared, book]
  const capture = () => capturePromptContexts(roots, { requests: [request, { name: "nested/custom" }], evaluations: [{ name: "main", context: { target: "known" } }] })
  return { book, shared, roots, capture, captured: await capture() }
}

it.each(["replacement", "removal", "child-deletion"])("refuses late nested %s with original outer identity unchanged", async mutation => {
  const { book, shared, captured } = await nestedGlobalFixture()
  const outer = path.join(shared, ".versions/main"), nested = path.join(outer, "nested")
  const outerInode = fs.statSync(outer).ino
  if (mutation === "child-deletion") fs.rmSync(path.join(nested, "custom.liquid"))
  else { fs.rmSync(nested, { recursive: true }); if (mutation === "replacement") fs.mkdirSync(nested) }
  expect(fs.statSync(outer).ino).toBe(outerInode)
  const recentParent = mutation === "removal" ? outer : nested
  const owner = {}, phases = createLatePromptPhaseEvaluator(captured, owner, [{ ...scope, requests: [request] }],
    { canonicalBookDir: book, assertActive() {} }, { admittedAtMs: 12001, metadata(target) {
      fs.statSync(target) // real existence/ENOTDIR; deterministic precision/time seam only
      return { mtimeMs: target === recentParent ? 11000 : 1000, ctimeMs: target === recentParent ? 11000 : 1000 }
    } })
  const failure = await phases.prepare(owner, scope, request, { target: "nested/custom" }).catch(error => error)
  expect(globalPromptAmbiguity(failure)).toEqual({ logicalName: ".versions/main/nested/custom.liquid" })
  phases.dispose()
})


it("keeps old unchanged nested winner and admits missing fallback only on fresh capture after margin", async () => {
  const { book, shared, captured, capture } = await nestedGlobalFixture()
  const nested = path.join(shared, ".versions/main/nested"), target = path.join(nested, "custom.liquid")
  const owner = {}, context = { target: "nested/custom" }
  function evaluator(source: typeof captured, admittedAtMs: number, recent = false) {
    return createLatePromptPhaseEvaluator(source, owner, [{ ...scope, requests: [request] }],
      { canonicalBookDir: book, assertActive() {} }, { admittedAtMs, metadata(file) {
        fs.statSync(file)
        const time = recent && file === nested ? 11000 : 1000
        return { mtimeMs: time, ctimeMs: time }
      } })
  }
  const old = evaluator(captured, 12001)
  const first = await old.prepare(owner, scope, request, context)
  expect(old.consume(owner, scope, request, context, first)).toEqual([{ role: "user", content: [{ type: "text", text: "nested admission winner" }] }])
  old.dispose()
  fs.rmSync(target)
  const freshCapture = await capture()
  expect(freshCapture).not.toBe(captured)
  const early = evaluator(freshCapture, 13000, true)
  const firstError = await early.prepare(owner, scope, request, context).catch(error => error)
  expect(globalPromptAmbiguity(firstError)).toEqual({ logicalName: ".versions/main/nested/custom.liquid" })
  // Repeated prepare follows the evaluator's owned Error-copy/cause path.
  const repeated = await early.prepare(owner, scope, request, context).catch(error => error)
  expect(repeated).not.toBe(firstError)
  expect(globalPromptAmbiguity(repeated)).toEqual(globalPromptAmbiguity(firstError))
  early.dispose()
  const laterCapture = await capture(), later = evaluator(laterCapture, 13001, true)
  const ready = await later.prepare(owner, scope, request, context)
  expect(later.consume(owner, scope, request, context, ready)).toEqual([{ role: "user", content: [{ type: "text", text: "nested lower fallback" }] }])
  later.dispose()
})

it("refuses nonfinite unobserved intermediate metadata and a nested mutation during first read", async () => {
  const { book, shared, captured, owner } = await globalFixture()
  write("shared/.versions/main/nested/custom.liquid", "nested")
  const nested = path.join(shared, ".versions/main/nested"), target = path.join(nested, "custom.liquid")
  const make = (race: boolean) => {
    let mutated = false
    return createLatePromptPhaseEvaluator(captured, owner, [{ ...scope, requests: [request] }],
      { canonicalBookDir: book, assertActive() {} }, { admittedAtMs: 12001, metadata(file) {
        fs.statSync(file)
        if (race && !mutated && file === target) { mutated = true; fs.rmSync(target) }
        return { mtimeMs: file === nested ? race ? mutated ? 11000 : 1000 : NaN : 1000, ctimeMs: 1000 }
      } })
  }
  const invalid = make(false)
  expect(globalPromptAmbiguity(await invalid.prepare(owner, scope, request, { target: "nested/custom" }).catch(error => error))).toEqual({ logicalName: ".versions/main/nested/custom.liquid" })
  invalid.dispose()
  const raced = make(true)
  expect(globalPromptAmbiguity(await raced.prepare(owner, scope, request, { target: "nested/custom" }).catch(error => error))).toEqual({ logicalName: ".versions/main/nested/custom.liquid" })
  raced.dispose()
})

it.each(["file", "directory"] as const)("qualifies non-directory obstruction before accepting %s ENOTDIR absence", kind => {
  write("obstruction", "not a directory")
  const obstruction = path.join(root, "obstruction"), target = path.join(obstruction, "child.liquid")
  const reader = createGlobalPromptReader(root, { admittedAtMs: 12001, metadata(file) {
    fs.statSync(file)
    return { mtimeMs: file === obstruction ? 11000 : 1000, ctimeMs: 1000 }
  } }, () => {}, () => {})
  let failure: unknown
  try { reader[kind](target) } catch (error) { failure = error }
  expect(globalPromptAmbiguity(failure)).toEqual({ logicalName: "obstruction/child.liquid" })
  reader.dispose()
})


it("terminal global disposal and scope failure perform no later metadata I/O", () => {
  write("part.liquid", "part")
  let metadata = 0, active = true
  const reader = createGlobalPromptReader(root, { admittedAtMs: 12001, metadata() { metadata++; return { mtimeMs: 1000, ctimeMs: 1000 } } },
    () => { if (!active) throw new Error("scope expired") }, () => {})
  expect(reader.file(path.join(root, "part.liquid"))).toBe("part")
  const count = metadata
  active = false
  expect(() => reader.file(path.join(root, "part.liquid"))).toThrow("scope expired")
  expect(() => reader.directory(root)).toThrow("scope expired")
  expect(metadata).toBe(count)
  reader.dispose()
  active = true
  expect(() => reader.file(path.join(root, "part.liquid"))).toThrow("disposed")
  expect(() => reader.directory(root)).toThrow("disposed")
  expect(metadata).toBe(count)
})

it("genuine synchronous static initial capture supports dynamic answer and review through real LLM client", async () => {
  const book = path.join(root, "book"), shared = path.join(root, "shared")
  fs.mkdirSync(book); fs.mkdirSync(shared)
  write("shared/main.liquid", '{% chat role: "user" %}static initial{% endchat %}')
  write("shared/.versions/answer/.current", "selected.liquid")
  write("shared/.versions/answer/selected.liquid", '{% chat role: "user" %}{% include target %}{% endchat %}')
  write("shared/.versions/answer/history.liquid", "late answer")
  const requests = [request, { name: "answer" }]
  const captured = capturePromptSources([shared, book], { requests }), digest = captured.digest
  const owner = {}, initial = { ...scope, role: "initial" as const }, review = { ...scope, role: "review" as const }
  const phases = createLatePromptPhaseEvaluator(captured, owner, [
    { ...initial, requests: [request] }, { ...scope, requests: [{ name: "answer" }] }, { ...review, requests: [{ name: "answer" }] },
  ], { canonicalBookDir: book, assertActive() {} }, { admittedAtMs: 12001, metadata: () => ({ mtimeMs: 1000, ctimeMs: 1000 }) })
  let providers = 0
  const registry = createProviderRegistry().register({
    manifest: { id: "fake", displayName: "fake", modalities: ["structured-text"], credentialFields: [],
      capabilities: { "structured-text": { strategies: ["native-schema"], recursiveSchemas: true, imageInput: false, temperature: true } }, defaultModels: { "structured-text": "m" } },
    credentialSchema: z.object({}), cacheFingerprint: () => ({ adapterVersion: "test" }),
    createStructuredTextBackend: () => ({ generateStructured: async () => { providers++; return { object: { ok: true }, usage: { inputTokens: 1, outputTokens: 1 } } } }),
  } as AnyProviderModule).freeze()
  for (const [phase, selectedRequest, context] of [
    [initial, request, {}], [scope, { name: "answer" }, { target: "history" }], [review, { name: "answer" }, { target: "history" }],
  ] as const) {
    const engine = { fingerprint: () => digest, resolvePrompt: () => selectedRequest.name, renderText: async () => { throw new Error("unused") },
      renderPrompt: async (_name: string, input: Record<string, unknown>) => {
        const prepared = await phases.prepare(owner, phase, selectedRequest, input)
        return phases.consume(owner, phase, selectedRequest, input, prepared)
      } }
    await createLLMModel({ modelId: "fake:m", registry, promptEngine: engine, logLevel: "silent" }).generateObject({ schema: z.object({ ok: z.boolean() }), prompt: selectedRequest.name, context })
  }
  expect(providers).toBe(3)
  expect(captured.digest).toBe(digest)
  expect(captured.complete).toBe(false)
  phases.dispose()
})

it.each(["reset", "new-pointer", "restored-original"])("genuine synchronous capture refuses global version ancestor %s", async mutation => {
  const book = path.join(root, "book"), shared = path.join(root, "shared")
  fs.mkdirSync(book); fs.mkdirSync(shared)
  write("shared/main.liquid", "static initial")
  const answer = '{% chat role: "user" %}{% include target %}{% endchat %}'
  write("shared/.versions/answer/.current", "selected.liquid")
  write("shared/.versions/answer/selected.liquid", answer)
  write("shared/.versions/answer/history.liquid", "original late winner")
  const captured = capturePromptSources([shared, book], { requests: [request, { name: "answer" }] })
  fs.rmSync(path.join(shared, ".versions/answer"), { recursive: true })
  if (mutation !== "reset") {
    const name = mutation === "new-pointer" ? "next.liquid" : "selected.liquid"
    write("shared/.versions/answer/.current", name); write(`shared/.versions/answer/${name}`, answer)
  }
  const owner = {}, phases = createLatePromptPhaseEvaluator(captured, owner, [{ ...scope, requests: [{ name: "answer" }] }],
    { canonicalBookDir: book, assertActive() {} }, { admittedAtMs: 12001, metadata: () => ({ mtimeMs: 1000, ctimeMs: 1000 }) })
  const failure = await phases.prepare(owner, scope, { name: "answer" }, { target: "history" }).catch(error => error)
  expect(globalPromptAmbiguity(failure)).toEqual({ logicalName: ".versions/answer/history.liquid" })
  phases.dispose()
})

it("synchronous capture and late phase have identical ordered I/O with 0 or 300 unused history files", async () => {
  const book = path.join(root, "book"), shared = path.join(root, "shared")
  fs.mkdirSync(book); fs.mkdirSync(shared)
  write("shared/main.liquid", "static initial")
  write("shared/.versions/answer/.current", "selected.liquid")
  write("shared/.versions/answer/selected.liquid", '{% chat role: "user" %}{% include target %}{% endchat %}')
  write("shared/.versions/answer/history.liquid", "late history")
  const trace: string[] = []
  for (const method of ["statSync", "realpathSync", "readFileSync", "readdirSync", "openSync"] as const) {
    const original = fs[method] as (...args: unknown[]) => unknown
    vi.spyOn(fs, method).mockImplementation(((...args: unknown[]) => {
      trace.push(`${method}:${String(args[0])}`)
      return original(...args)
    }) as never)
  }
  const collect = async () => {
    trace.length = 0
    const capture = capturePromptSources([shared, book], { requests: [request, { name: "answer" }] })
    const captureTrace = [...trace], owner = {}
    const phases = createLatePromptPhaseEvaluator(capture, owner, [{ ...scope, requests: [{ name: "answer" }] }],
      { canonicalBookDir: book, assertActive() {} }, { admittedAtMs: 12001, metadata: () => ({ mtimeMs: 1000, ctimeMs: 1000 }) })
    const value = await phases.prepare(owner, scope, { name: "answer" }, { target: "history" })
    expect(phases.consume(owner, scope, { name: "answer" }, { target: "history" }, value)).toEqual([{ role: "user", content: [{ type: "text", text: "late history" }] }])
    phases.dispose()
    // Descriptor readFileSync receives an OS fd, whose numeric value is not an input identity.
    return { digest: capture.digest, captureTrace, fullTrace: trace.map(entry => entry.replace(/^readFileSync:\d+$/, "readFileSync:fd")) }
  }
  const zero = await collect()
  for (let i = 0; i < 300; i++) write(`shared/.versions/answer/inactive-${i}.liquid`, "unused")
  const many = await collect()
  expect(many).toEqual(zero)
  expect(many.fullTrace.some(entry => entry.includes("inactive-"))).toBe(false)
  expect(many.fullTrace).not.toContain(`readdirSync:${path.join(shared, ".versions/answer")}`)
})

it.each(["book", "global"] as const)("uses original captured root alias for %s historical input without changing evidence paths", async kind => {
  const actual = path.join(root, "actual"), alias = path.join(root, "alias")
  fs.mkdirSync(actual); fs.symlinkSync(actual, alias, "dir")
  write("actual/book/prompts/main.liquid", "book initial")
  write("actual/global/main.liquid", "global initial")
  const base = kind === "book" ? "book/prompts" : "global"
  write(`actual/${base}/.versions/answer/.current`, "selected.liquid")
  write(`actual/${base}/.versions/answer/selected.liquid`, '{% chat role: "user" %}{% include target %}{% endchat %}')
  write(`actual/${base}/.versions/answer/history.liquid`, "alias late winner")
  const book = path.join(actual, "book"), logicalRoot = path.join(alias, base)
  const captured = capturePromptSources([path.join(alias, "book/prompts"), path.join(alias, "global")], { requests: [request, { name: "answer" }] }), digest = captured.digest
  const owner = {}; let metadata = 0, assertions = 0
  const phases = createLatePromptPhaseEvaluator(captured, owner, [{ ...scope, requests: [{ name: "answer" }] }],
    { canonicalBookDir: book, assertActive() { assertions++ } }, { admittedAtMs: 12001, metadata: () => { metadata++; return { mtimeMs: 1000, ctimeMs: 1000 } } })
  const context = { target: "history" }, result = await phases.prepare(owner, scope, { name: "answer" }, context)
  expect(phases.consume(owner, scope, { name: "answer" }, context, result)).toEqual([{ role: "user", content: [{ type: "text", text: "alias late winner" }] }])
  expect(result.evidence.dependencyLookups.some(value => value.target === `${kind === "book" ? 0 : 1}:.versions/answer/history.liquid`)).toBe(true)
  expect(captured.roots).toContain(logicalRoot)
  expect(captured.digest).toBe(digest)
  expect(assertions).toBeGreaterThan(0)
  expect(metadata === 0).toBe(kind === "book") // Book alias uses lease authority, never global clocks.
  phases.dispose()
})

it.each(["switch-alias", "replace-root", "escape-child", "during-read"])("refuses %s under an originally bound global root", async mutation => {
  const actual = path.join(root, "actual"), alias = path.join(root, "alias")
  fs.mkdirSync(actual); fs.symlinkSync(actual, alias, "dir")
  write("actual/book/main.liquid", "initial")
  write("actual/global/.versions/answer/.current", "selected.liquid")
  write("actual/global/.versions/answer/selected.liquid", '{% chat role: "user" %}{% include target %}{% endchat %}')
  write("actual/global/.versions/answer/history.liquid", "original")
  const logicalRoot = path.join(alias, "global"), book = path.join(actual, "book")
  const captured = capturePromptSources([book, logicalRoot], { requests: [request, { name: "answer" }] })
  if (mutation === "switch-alias") {
    write("replacement/global/.versions/answer/history.liquid", "replacement")
    fs.unlinkSync(alias); fs.symlinkSync(path.join(root, "replacement"), alias, "dir")
  } else if (mutation === "replace-root") {
    fs.rmSync(path.join(actual, "global"), { recursive: true })
    write("actual/global/.versions/answer/history.liquid", "replacement")
  } else if (mutation === "escape-child") {
    write("outside/history.liquid", "escape")
    fs.rmSync(path.join(actual, "global/.versions/answer/history.liquid"))
    fs.symlinkSync(path.join(root, "outside/history.liquid"), path.join(actual, "global/.versions/answer/history.liquid"))
  }
  let changedDuringRead = false
  const owner = {}, phases = createLatePromptPhaseEvaluator(captured, owner, [{ ...scope, requests: [{ name: "answer" }] }],
    { canonicalBookDir: book, assertActive() {} }, { admittedAtMs: 12001, metadata() {
      if (mutation === "during-read" && !changedDuringRead) {
        changedDuringRead = true
        write("replacement/global/.versions/answer/history.liquid", "replacement")
        fs.unlinkSync(alias); fs.symlinkSync(path.join(root, "replacement"), alias, "dir")
      }
      return { mtimeMs: 1000, ctimeMs: 1000 }
    } })
  const failure = await phases.prepare(owner, scope, { name: "answer" }, { target: "history" }).catch(error => error)
  if (mutation === "escape-child") expect(failure).toMatchObject({ code: "CAPTURE_MISS" })
  else expect(globalPromptAmbiguity(failure)).toEqual({ logicalName: ".versions/answer/history.liquid" })
  phases.dispose()
})

it("system temporary-directory alias preserves the branded global ambiguity instead of CAPTURE_MISS", async () => {
  const book = path.join(root, "book"), global = path.join(root, "global")
  fs.mkdirSync(book); fs.mkdirSync(global)
  write("book/main.liquid", "initial")
  write("global/.versions/answer/.current", "selected.liquid")
  write("global/.versions/answer/selected.liquid", '{% chat role: "user" %}{% include target %}{% endchat %}')
  write("global/.versions/answer/history.liquid", "answer")
  // macOS os.tmpdir() is commonly /var/... while the witness root is /private/var/....
  const logicalGlobal = path.join(os.tmpdir(), path.basename(root), "global")
  expect(fs.realpathSync(logicalGlobal)).toBe(global)
  const captured = capturePromptSources([book, logicalGlobal], { requests: [request, { name: "answer" }] })
  const owner = {}, phases = createLatePromptPhaseEvaluator(captured, owner, [{ ...scope, requests: [{ name: "answer" }] }],
    { canonicalBookDir: book, assertActive() {} }, { admittedAtMs: 12001, metadata: () => ({ mtimeMs: 11000, ctimeMs: 11000 }) })
  const failure = await phases.prepare(owner, scope, { name: "answer" }, { target: "history" }).catch(error => error)
  expect(globalPromptAmbiguity(failure)).toEqual({ logicalName: ".versions/answer/history.liquid" })
  phases.dispose()
})

it("an originally missing capture root cannot gain late authority by appearing", async () => {
  const book = path.join(root, "book"), missing = path.join(root, "missing-global")
  write("book/.versions/main/.current", "selected.liquid")
  write("book/.versions/main/selected.liquid", '{% chat role: "user" %}{% include target %}{% endchat %}')
  const captured = capturePromptSources([book, missing], { requests: [request] })
  write("missing-global/.versions/new/history.liquid", "not originally bound")
  const owner = {}; let metadata = 0
  const phases = createLatePromptPhaseEvaluator(captured, owner, [{ ...scope, requests: [request] }],
    { canonicalBookDir: book, assertActive() {} }, { admittedAtMs: 12001, metadata: () => { metadata++; return { mtimeMs: 1000, ctimeMs: 1000 } } })
  await expect(phases.prepare(owner, scope, request, { target: path.join(missing, ".versions/new/history.liquid") })).rejects.toMatchObject({ code: "CAPTURE_MISS" })
  expect(metadata).toBe(0)
  phases.dispose()
})


it.each([0n, undefined, -1n])("ordinary capture survives unavailable birthtime %s but late authority refuses", async birthtime => {
  const book = path.join(root, "book"), shared = path.join(root, "shared")
  fs.mkdirSync(book); fs.mkdirSync(shared)
  write("shared/main.liquid", "ordinary static")
  write("shared/.versions/answer/.current", "selected.liquid")
  write("shared/.versions/answer/selected.liquid", '{% chat role: "user" %}{% include target %}{% endchat %}')
  write("shared/.versions/answer/history.liquid", "late")
  const stat = fs.statSync
  const spy = vi.spyOn(fs, "statSync").mockImplementation(((...args: Parameters<typeof stat>) => {
    const value = stat(...args)
    if ((args[1] as { bigint?: boolean } | undefined)?.bigint && value.isDirectory()) {
      return new Proxy(value, { get(target, key) { if (key === "birthtimeNs") return birthtime; const field = Reflect.get(target, key); return typeof field === "function" ? field.bind(target) : field } })
    }
    return value
  }) as typeof stat)
  const captured = capturePromptSources([shared, book], { requests: [request, { name: "answer" }] })
  expect(await createPromptEngine(captured).renderText("main", {})).toBe("ordinary static")
  const owner = {}, phases = createLatePromptPhaseEvaluator(captured, owner, [{ ...scope, requests: [{ name: "answer" }] }],
    { canonicalBookDir: book, assertActive() {} }, { admittedAtMs: 12001, metadata: () => ({ mtimeMs: 1000, ctimeMs: 1000 }) })
  const failure = await phases.prepare(owner, scope, { name: "answer" }, { target: "history" }).catch(error => error)
  expect({ rendered: failure?.evidence?.outcome === "rendered", ambiguity: globalPromptAmbiguity(failure) }).toEqual({ rendered: false, ambiguity: { logicalName: ".versions/answer/history.liquid" } })
  phases.dispose()
  spy.mockRestore()
})


it("detects post-capture positive birthtime change with unchanged dev/ino and retains valid control", async () => {
  const { book, shared, captured, owner } = await globalFixture()
  const version = path.join(shared, ".versions/main")
  const identity = fs.statSync(version, { bigint: true })
  const make = () => createLatePromptPhaseEvaluator(captured, owner, [{ ...scope, requests: [request] }],
    { canonicalBookDir: book, assertActive() {} }, { admittedAtMs: 12001, metadata: () => ({ mtimeMs: 1000, ctimeMs: 1000 }) })
  const valid = make(), context = { target: "custom" }
  const ready = await valid.prepare(owner, scope, request, context)
  expect(valid.consume(owner, scope, request, context, ready)).toEqual([{ role: "user", content: [{ type: "text", text: "first global" }] }])
  valid.dispose()
  const stat = fs.statSync
  vi.spyOn(fs, "statSync").mockImplementation(((...args: Parameters<typeof stat>) => {
    const value = stat(...args)
    if (String(args[0]) === version && (args[1] as { bigint?: boolean } | undefined)?.bigint) {
      expect(value.dev).toBe(identity.dev); expect(value.ino).toBe(identity.ino)
      return new Proxy(value, { get(target, key) { if (key === "birthtimeNs") return identity.birthtimeNs + 1n; const field = Reflect.get(target, key); return typeof field === "function" ? field.bind(target) : field } })
    }
    return value
  }) as typeof stat)
  const changed = make()
  const failure = await changed.prepare(owner, scope, request, context).catch(error => error)
  expect({ rendered: failure?.evidence?.outcome === "rendered", ambiguity: globalPromptAmbiguity(failure) }).toEqual({ rendered: false, ambiguity: { logicalName: ".versions/main/custom.liquid" } })
  changed.dispose()
})
