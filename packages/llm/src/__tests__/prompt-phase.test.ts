import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { capturePromptContexts, capturePromptSources, createContextBoundPromptEngine, createPromptEngine, createPromptPhaseEvaluator } from "../prompt.js"

let root: string
const request = { name: "main" }
const scope = { pageId: "p1", sectionId: "s1", role: "answer" as const }
const write = (name: string, text: string) => { const file = path.join(root, name); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text) }
const permit = (value = scope) => ({ ...value, requests: [request] })
beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), "prompt-phase-")) })
afterEach(() => { vi.restoreAllMocks(); fs.rmSync(root, { recursive: true, force: true }) })
function noDisk() {
  for (const method of ["readFileSync", "readdirSync", "statSync", "realpathSync", "existsSync", "openSync"] as const) {
    vi.spyOn(fs, method).mockImplementation(() => { throw new Error(`unexpected live ${method}`) })
  }
}

describe("dormant prompt phase evaluator", () => {
  it("uses held ordered sources and async custom tags without changing the capture or message identity", async () => {
    write("main.liquid", '{% chat role: "user" %}{{ label }}{% image page %}{% include target %}{% endchat %}')
    write("part.liquid", " held")
    const context = { label: "page", page: "UEFHRQ==", target: "part" }
    const expected = await createPromptEngine(root).renderPrompt("main", context)
    const capture = capturePromptSources(root, { requests: [request] }), digest = capture.digest
    const owner = {}, phases = createPromptPhaseEvaluator(capture, owner, [permit()])
    write("main.liquid", "changed"); write("part.liquid", "changed")
    noDisk()
    const prepared = await phases.prepare(owner, scope, request, context)
    expect(phases.consume(owner, scope, request, context, prepared)).toEqual(expected)
    expect(prepared.evidence.dependencyLookups.some(value => value.target === "0:part.liquid" && value.present)).toBe(true)
    expect(capture.digest).toBe(digest)
    expect(capture.complete).toBe(false)
    expect(prepared.evidence).toMatchObject({ sourceKind: capture.kind, sourceComplete: false })
    const modified = phases.consume(owner, scope, request, context, prepared)
    modified[0].content = "tampered"
    expect(phases.consume(owner, scope, request, context, prepared)).toEqual(expected)
    expect(Object.isFrozen(prepared.evidence.lookups)).toBe(true)
    expect(prepared.evidence.lookups.every(Object.isFrozen)).toBe(true)
  })

  it("keeps initial context authority separate from successful answer evaluation", async () => {
    write("main.liquid", '{% chat role: "user" %}{% include target %}{% endchat %}')
    write("a.liquid", "A"); write("b.liquid", "B")
    const capture = await capturePromptContexts(root, { requests: [request, { name: "b" }], evaluations: [{ name: "main", context: { target: "a" } }] })
    const owner = {}, initial = { ...scope, role: "initial" as const }
    const phases = createPromptPhaseEvaluator(capture, owner, [permit(), { ...initial, requests: [request] }])
    const answer = await phases.prepare(owner, scope, request, { target: "b" })
    expect(phases.consume(owner, scope, request, { target: "b" }, answer)).toEqual([{ role: "user", content: [{ type: "text", text: "B" }] }])
    await expect(phases.prepare(owner, initial, request, { target: "b" })).rejects.toMatchObject({ code: "CONTEXT_NOT_PREPARED" })
    const original = await phases.prepare(owner, initial, request, { target: "a" })
    expect(phases.consume(owner, initial, request, { target: "a" }, original)).toEqual(await createContextBoundPromptEngine(capture).renderPrompt("main", { target: "a" }))
    const sameContextAnswer = await phases.prepare(owner, scope, request, { target: "a" })
    expect(sameContextAnswer.evidence.digest).not.toBe(original.evidence.digest)
    expect(sameContextAnswer.evidence).toMatchObject({ kind: "prompt-phase-v1", scope, sourceDigest: capture.digest, sourceKind: capture.kind, sourceComplete: capture.complete })
  })

  it("retains static initial contexts without requiring a prior dynamic evaluation", async () => {
    write("main.liquid", '{% chat role: "user" %}{{ value }}{% endchat %}')
    const capture = await capturePromptContexts(root, { requests: [request], evaluations: [] })
    const owner = {}, initial = { ...scope, role: "initial" as const }
    const phases = createPromptPhaseEvaluator(capture, owner, [{ ...initial, requests: [request] }])
    const value = await phases.prepare(owner, initial, request, { value: "new" })
    expect(phases.consume(owner, initial, request, { value: "new" }, value)).toEqual([{ role: "user", content: [{ type: "text", text: "new" }] }])
  })

  it("refuses unknown history without touching disk and keeps independent known phases usable", async () => {
    write(".versions/main/.current", "selected.liquid")
    write(".versions/main/selected.liquid", '{% chat role: "user" %}{% include target %}{% endchat %}')
    write(".versions/main/old.liquid", "unobserved history"); write("good.liquid", "good")
    const capture = capturePromptSources(root, { requests: [request] })
    const owner = {}, phases = createPromptPhaseEvaluator(capture, owner, [permit()])
    noDisk()
    let providers = 0
    const dependent = async (target: string) => {
      const result = await phases.prepare(owner, scope, request, { target })
      const messages = phases.consume(owner, scope, request, { target }, result)
      providers++; return messages
    }
    await expect(dependent("old")).rejects.toMatchObject({ code: "CAPTURE_MISS" })
    expect(providers).toBe(0)
    const failure = await phases.prepare(owner, scope, request, { target: "old" }).catch(error => error)
    failure.code = "ANNOTATED_BY_CALLER"
    const retryFailure = await phases.prepare(owner, scope, request, { target: "old" }).catch(error => error)
    expect(retryFailure).not.toBe(failure)
    expect(retryFailure.code).toBe("CAPTURE_MISS")
    expect(await dependent("good")).toEqual([{ role: "user", content: [{ type: "text", text: "good" }] }])
    expect(providers).toBe(1)
  })

  it("preserves a namespace absence when a higher-priority shadow appears later", async () => {
    write(".versions/main/.current", "selected.liquid")
    write(".versions/main/selected.liquid", '{% chat role: "user" %}{% include target %}{% endchat %}')
    write("part.liquid", "root winner")
    const capture = capturePromptSources(root, { requests: [request] })
    write(".versions/main/part.liquid", "new shadow")
    const owner = {}, phases = createPromptPhaseEvaluator(capture, owner, [permit()])
    noDisk()
    const result = await phases.prepare(owner, scope, request, { target: "part" })
    expect(phases.consume(owner, scope, request, { target: "part" }, result)).toEqual([{ role: "user", content: [{ type: "text", text: "root winner" }] }])
    expect(result.evidence.dependencyLookups).toEqual(expect.arrayContaining([expect.objectContaining({ target: "0:.versions/main/part.liquid", present: false })]))
  })

  it("rejects owner, page, section, role, request, context and evaluator replay", async () => {
    write("main.liquid", '{% chat role: "user" %}{{ value }}{% endchat %}')
    const capture = capturePromptSources(root, { requests: [request] })
    const owner = {}, review = { ...scope, role: "review" as const }, p2 = { ...scope, pageId: "p2" }
    const scopes = [permit(), { ...review, requests: [request] }, permit(p2)]
    const phases = createPromptPhaseEvaluator(capture, owner, scopes)
    const result = await phases.prepare(owner, scope, request, { value: 1 })
    expect(() => phases.consume({}, scope, request, { value: 1 }, result)).toThrow()
    expect(() => phases.consume(owner, p2, request, { value: 1 }, result)).toThrow()
    expect(() => phases.consume(owner, { ...scope, sectionId: "s2" }, request, { value: 1 }, result)).toThrow()
    expect(() => phases.consume(owner, review, request, { value: 1 }, result)).toThrow()
    expect(() => phases.consume(owner, scope, { name: "other" }, { value: 1 }, result)).toThrow()
    expect(() => phases.consume(owner, scope, request, { value: 2 }, result)).toThrow()
    expect(() => phases.consume(owner, scope, request, { value: 1 }, { ...result })).toThrow()
    const other = createPromptPhaseEvaluator(capture, owner, scopes)
    expect(() => other.consume(owner, scope, request, { value: 1 }, result)).toThrow()
  })

  it("snapshots selectors and context before awaits and isolates concurrent evaluation logs", async () => {
    write("main.liquid", '{% chat role: "user" %}{% image image %}{% include target %}{% endchat %}')
    write("a.liquid", "A"); write("b.liquid", "B")
    const capture = capturePromptSources(root, { requests: [request] }), owner = {}
    const allowed = [permit()], phases = createPromptPhaseEvaluator(capture, owner, allowed)
    const original = { target: "a", image: "QQ==" }, changed = { ...original }, selection = { ...scope }, prompt = { ...request }
    const a = phases.prepare(owner, selection, prompt, changed)
    changed.target = "b"; selection.pageId = "p2"; prompt.name = "other"; allowed[0].pageId = "p3"
    const b = phases.prepare(owner, scope, request, { target: "b", image: "Qg==" })
    const [pa, pb] = await Promise.all([a, b])
    expect(pa.evidence.dependencyLookups.some(value => value.target === "0:a.liquid")).toBe(true)
    expect(pa.evidence.dependencyLookups.some(value => value.target === "0:b.liquid")).toBe(false)
    expect(pb.evidence.dependencyLookups.some(value => value.target === "0:a.liquid")).toBe(false)
    expect(phases.consume(owner, scope, request, original, pa)[0].content).toEqual([{ type: "image", image: "QQ==" }, { type: "text", text: "A" }])
  })

  it("invalidates pending evaluations and prepared results at terminal disposal", async () => {
    write("main.liquid", '{% chat role: "user" %}{% image page %}{% endchat %}')
    const capture = capturePromptSources(root, { requests: [request] }), owner = {}, context = { page: "QQ==" }
    const phases = createPromptPhaseEvaluator(capture, owner, [permit()])
    const prepared = await phases.prepare(owner, scope, request, context)
    const pending = phases.prepare(owner, scope, request, context)
    phases.dispose(); phases.dispose()
    await expect(pending).rejects.toMatchObject({ code: "PHASE_DISPOSED" })
    expect(() => phases.consume(owner, scope, request, context, prepared)).toThrow(expect.objectContaining({ code: "PHASE_DISPOSED" }))
    await expect(phases.prepare(owner, scope, request, context)).rejects.toMatchObject({ code: "PHASE_DISPOSED" })
  })

  it("preserves cancellation reason and never makes a pending result consumable", async () => {
    write("main.liquid", '{% chat role: "user" %}{% image page %}{% endchat %}')
    const capture = capturePromptSources(root, { requests: [request] }), owner = {}, controller = new AbortController()
    const phases = createPromptPhaseEvaluator(capture, owner, [permit()], controller.signal)
    const remove = vi.spyOn(controller.signal, "removeEventListener")
    const pending = phases.prepare(owner, scope, request, { page: "QQ==" })
    const reason = new Error("stop phase"); controller.abort(reason)
    await expect(pending).rejects.toBe(reason)
    expect(remove).toHaveBeenCalledWith("abort", expect.any(Function))
    await expect(phases.prepare(owner, scope, request, {})).rejects.toBe(reason)
    phases.dispose()
  })

  it("retains entry and dependency roles for the same held file", async () => {
    write("main.liquid", '{% chat role: "user" %}{% unless nested %}{% assign nested = true %}{% include "main" %}{% endunless %}body{% endchat %}')
    const capture = await capturePromptContexts(root, { requests: [request], evaluations: [{ name: "main", context: {} }] })
    const owner = {}, phases = createPromptPhaseEvaluator(capture, owner, [permit()])
    const result = await phases.prepare(owner, scope, request, {})
    expect(result.evidence.entryLookups.some(value => value.target === "0:main.liquid" && value.present)).toBe(true)
    expect(result.evidence.dependencyLookups.some(value => value.target === "0:main.liquid" && value.present)).toBe(true)
  })

  it("rejects reconstructed capture handles and unknown or duplicated scope grants", () => {
    write("main.liquid", "static")
    const capture = capturePromptSources(root, { requests: [request] })
    expect(() => createPromptPhaseEvaluator({ ...capture }, {}, [permit()])).toThrow()
    expect(() => createPromptPhaseEvaluator(capture, {}, [permit(), permit()])).toThrow()
    expect(() => createPromptPhaseEvaluator(capture, {}, [{ ...scope, requests: [{ name: "not-captured" }] }])).toThrow()
  })

  it("retains nested include/render/layout parity using only the held namespace", async () => {
    write("main.liquid", '{% layout frame %}{% block body %}{% include entry %}{% endblock %}')
    write("frames/plain.liquid", '{% chat role: "user" %}<{% block body %}{% endblock %}>{% endchat %}')
    write("parts/outer.liquid", "outer({% include './inner' %}|{% render leaf, word: word %})")
    write("parts/inner.liquid", "inner({% include '../deep/static' %})")
    write("deep/static.liquid", "static"); write("deep/leaf.liquid", "leaf {{ word }}")
    const context = { frame: "frames/plain", entry: "parts/outer", leaf: "deep/leaf", word: "w" }
    const expected = await createPromptEngine(root).renderPrompt("main", context)
    const capture = capturePromptSources(root, { requests: [request] }), owner = {}
    const phases = createPromptPhaseEvaluator(capture, owner, [permit()])
    noDisk()
    const result = await phases.prepare(owner, scope, request, context)
    expect(phases.consume(owner, scope, request, context, result)).toEqual(expected)
  })

  it("returns promises for validation failures so fan-out can observe every rejection", async () => {
    write("main.liquid", "{% include target %}")
    const capture = await capturePromptContexts(root, { requests: [request], evaluations: [] })
    const owner = {}, phases = createPromptPhaseEvaluator(capture, owner, [permit()])
    const pending = [{ target: "uncaptured" }, { target: "also_uncaptured" }].map((context, index) =>
      phases.prepare(index ? {} : owner, scope, request, context))
    expect(pending.every(value => value instanceof Promise)).toBe(true)
    const results = await Promise.allSettled(pending)
    expect(results.map(value => value.status)).toEqual(["rejected", "rejected"])
    expect(results[0]).toMatchObject({ reason: { code: "CAPTURE_MISS" } })
    expect(results[1]).toMatchObject({ reason: { code: "PHASE_SCOPE_MISMATCH" } })
  })

  it("retains model-variant resolution and canonical model binding", async () => {
    write("main.liquid", '{% chat role: "user" %}base{% endchat %}')
    write("main__anthropic_claude_test.liquid", '{% chat role: "user" %}variant{% endchat %}')
    const modelRequest = { name: "main", modelId: "anthropic:claude-test" }
    const capture = capturePromptSources(root, { requests: [modelRequest] }), owner = {}
    const phases = createPromptPhaseEvaluator(capture, owner, [{ ...scope, requests: [modelRequest] }])
    const result = await phases.prepare(owner, scope, { ...modelRequest, modelId: " ANTHROPIC:CLAUDE-TEST " }, {})
    expect(result.evidence).toMatchObject({ modelId: modelRequest.modelId, resolved: "0:main__anthropic_claude_test.liquid" })
    expect(phases.consume(owner, scope, modelRequest, {}, result)).toEqual(await createPromptEngine(capture).renderPrompt("main", {}, { modelId: modelRequest.modelId }))
    expect(() => phases.consume(owner, scope, request, {}, result)).toThrow(expect.objectContaining({ code: "PHASE_SCOPE_MISMATCH" }))
  })

  it("distinguishes an uninstalled override used as include from a prompt root", async () => {
    const book = path.join(root, "book"), shared = path.join(root, "shared")
    fs.mkdirSync(book); fs.mkdirSync(shared)
    write("shared/main.liquid", '{% chat role: "user" %}{% include part %}{% endchat %}')
    const capture = capturePromptSources([book, shared], { requests: [request], sourceOverrides: {
      [path.join(book, "main.liquid")]: "must not become the root",
      [path.join(book, "part.liquid")]: "prospective include",
    } })
    const owner = {}, phases = createPromptPhaseEvaluator(capture, owner, [permit()])
    const result = await phases.prepare(owner, scope, request, { part: "part" })
    expect(result.evidence.resolved).toBe("1:main.liquid")
    expect(result.evidence.entryLookups).toContainEqual(expect.objectContaining({ target: "0:main.liquid", present: false, origin: "uninstalled-override" }))
    expect(result.evidence.dependencyLookups).toContainEqual(expect.objectContaining({ target: "0:part.liquid", present: true, origin: "uninstalled-override" }))
    expect(phases.consume(owner, scope, request, { part: "part" }, result)).toEqual(await createPromptEngine(capture).renderPrompt("main", { part: "part" }))
  })
})
