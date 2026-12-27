import { createHash } from "node:crypto"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { DEFAULT_BASE_PROMPT_MODEL_ID } from "@adt/types"
import {
  capturePromptContexts, createContextBoundPromptEngine, capturePromptSources, capturedLiquidFs, capturedSourceEntries, createPromptEngine, assertPromptContextCaptureCurrent,
  isCapturedLiquidSources, isCapturedPromptContexts, resolvePromptDependencies,
  type CapturedLiquidSources, type CapturedPromptContexts, type PromptContextLookup,
} from "../prompt.js"

let root: string, book: string, shared: string
const write = (file: string, content: string) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, content) }
const versionDir = (name: string) => path.join(book, ".versions", name)
/** Save one book-level version the way the prompt routes do. */
function saveVersion(name: string, version: string, content: string, select = true) {
  write(path.join(versionDir(name), `${version}.liquid`), content)
  if (select) fs.writeFileSync(path.join(versionDir(name), ".current"), `${version}.liquid`)
}
const sha = (text: string) => createHash("sha256").update(text, "utf8").digest("hex")
const MODEL = "anthropic:claude-test"
const MODEL_FOLDER = "anthropic_claude_test"
const OLD = "20250101T000000000Z", SELECTED = "20260101T000000000Z", NEWEST = "20270101T000000000Z"
const roots = () => [book, shared]
const fileFacts = (lookups: readonly PromptContextLookup[]) => lookups.filter((lookup) => lookup.kind === "file")
const find = (lookups: readonly PromptContextLookup[], target: string) => lookups.find((lookup) => lookup.kind === "file" && lookup.target === target)

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "prompt-context-capture-"))
  book = path.join(root, "book", "prompts"); shared = path.join(root, "prompts")
  fs.mkdirSync(shared, { recursive: true })
})
afterEach(() => { vi.restoreAllMocks(); fs.rmSync(root, { recursive: true, force: true }) })

/** Count every disk operation the capture can make. */
function observeDisk() {
  const reads: string[] = [], lists: string[] = []
  const counts = { read: 0, list: 0, exists: 0, stat: 0 }
  const read = fs.readFileSync, list = fs.readdirSync, exists = fs.existsSync, stat = fs.statSync
  vi.spyOn(fs, "readFileSync").mockImplementation(((...args: Parameters<typeof read>) => { counts.read++; reads.push(String(args[0])); return read(...args) }) as typeof read)
  vi.spyOn(fs, "readdirSync").mockImplementation(((...args: Parameters<typeof list>) => { counts.list++; lists.push(String(args[0])); return list(...args) }) as typeof list)
  vi.spyOn(fs, "existsSync").mockImplementation(((...args: Parameters<typeof exists>) => { counts.exists++; return exists(...args) }) as typeof exists)
  vi.spyOn(fs, "statSync").mockImplementation(((...args: Parameters<typeof stat>) => { counts.stat++; return stat(...args) }) as typeof stat)
  return { counts, reads, lists }
}

describe("capturePromptContexts", () => {
  it("retains both entry and dependency roles when an include reads the entry path again", async () => {
    write(path.join(shared, "main.liquid"), '{% unless nested %}{% assign nested = true %}{% include "main" %}{% endunless %}body')
    const capture = await capturePromptContexts(roots(), { requests: [{ name: "main" }], evaluations: [{ name: "main", context: {} }] })
    const evidence = capture.evaluations[0]
    expect(evidence.outcome).toBe("rendered")
    expect(find(evidence.entryLookups, "1:main.liquid")).toMatchObject({ present: true })
    expect(find(evidence.dependencyLookups, "1:main.liquid")).toEqual(find(evidence.entryLookups, "1:main.liquid"))
    expect(evidence.lookups.filter(lookup => lookup.kind === "file" && lookup.target === "1:main.liquid")).toHaveLength(2)
    // First-observed bytes are still held once across both roles.
    expect(capture.lookups.filter(lookup => lookup.kind === "file" && lookup.target === "1:main.liquid")).toHaveLength(1)
    expect(await createContextBoundPromptEngine(capture).renderText("main", {})).toBe("bodybody")
  })

  it("can retain a failed evaluation without authorizing it or aborting an independent context", async () => {
    write(path.join(shared, "main.liquid"), "{% include target %}")
    write(path.join(shared, "bad.liquid"), "{% unknown_tag %}")
    write(path.join(shared, "good.liquid"), "good body")
    const options = { requests: [{ name: "main" }], evaluations: [
      { name: "main", context: { target: "bad" } }, { name: "main", context: { target: "good" } },
    ] }
    await expect(capturePromptContexts(roots(), options)).rejects.toThrow()
    const capture = await capturePromptContexts(roots(), { ...options, continueOnEvaluationError: true })
    expect(capture.evaluations.map(evaluation => evaluation.outcome)).toEqual(["failed", "rendered"])
    const { createContextBoundPromptEngine } = await import("../prompt.js")
    const engine = createContextBoundPromptEngine(capture)
    await expect(engine.renderText("main", { target: "bad" })).rejects.toMatchObject({ code: "CONTEXT_NOT_PREPARED" })
    expect(await engine.renderText("main", { target: "good" })).toBe("good body")
    expect(capture.complete).toBe(false)
  })

  it.each([false, true])("keeps the original failure policy when continueOnEvaluationError starts as %s", async (initial) => {
    write(path.join(shared, "main.liquid"), "{% include target %}")
    write(path.join(shared, "bad.liquid"), "{% unknown_tag %}")
    const options = {
      requests: [{ name: "main" }],
      evaluations: [{ name: "main", context: { target: "bad" } }],
      continueOnEvaluationError: initial,
    }
    const pending = capturePromptContexts(roots(), options)
    options.continueOnEvaluationError = !initial
    if (!initial) {
      await expect(pending).rejects.toThrow()
    } else {
      const capture = await pending
      expect(capture.evaluations[0].outcome).toBe("failed")
      await expect(createContextBoundPromptEngine(capture).renderText("main", { target: "bad" }))
        .rejects.toMatchObject({ code: "CONTEXT_NOT_PREPARED" })
    }
  })

  it("validates consumed bytes and observed absences before admission without changing held execution", async () => {
    saveVersion("main", SELECTED, "{% include which %}")
    write(path.join(shared, "part.liquid"), "original")
    const capture = () => capturePromptContexts(roots(), {
      requests: [{ name: "main" }], evaluations: [{ name: "main", context: { which: "part" } }],
    })
    const prepared = await capture()
    expect(() => assertPromptContextCaptureCurrent(prepared)).not.toThrow()
    write(path.join(shared, "captions.liquid"), "unrelated")
    expect(() => assertPromptContextCaptureCurrent(prepared)).not.toThrow()
    write(path.join(shared, "part.liquid"), "changed")
    expect(() => assertPromptContextCaptureCurrent(prepared)).toThrow(expect.objectContaining({ code: "CONTEXT_INPUT_CHANGED" }))
    expect(await createPromptEngine(prepared).renderText("main", { which: "part" })).toBe("original")
    const next = await capture()
    write(path.join(versionDir("main"), "part.liquid"), "changed")
    // Even equal bytes at a formerly absent earlier candidate change resolution.
    expect(() => assertPromptContextCaptureCurrent(next)).toThrow(expect.objectContaining({ code: "CONTEXT_INPUT_CHANGED" }))
    expect(() => assertPromptContextCaptureCurrent({ ...next })).toThrow(TypeError)
  })

  it("checks selected and explicit history paths with no history-length validation growth", async () => {
    saveVersion("main", OLD, "historical", false)
    saveVersion("main", SELECTED, `{% assign target = "${OLD}" %}{% include target %}`)
    const capture = () => capturePromptContexts(roots(), {
      requests: [{ name: "main" }], evaluations: [{ name: "main", context: {} }],
    })
    const first = await capture()
    let disk = observeDisk()
    assertPromptContextCaptureCurrent(first)
    const baseline = { ...disk.counts }
    expect(disk.lists).toEqual([])
    vi.restoreAllMocks()
    for (let index = 0; index < 300; index++) saveVersion("main", `inactive-${index}`, "unused", false)
    const many = await capture()
    disk = observeDisk()
    assertPromptContextCaptureCurrent(many)
    expect(disk.counts).toEqual(baseline)
    expect(disk.lists).toEqual([])
    expect(disk.reads.some(file => file.includes("inactive-"))).toBe(false)
    expect(disk.reads).toContain(path.join(versionDir("main"), `${OLD}.liquid`))
  })

  it("separates exact selection consent from static effective sources and the legacy cache fingerprint", async () => {
    const source = 'main: {% include "part" %} {{ title }}'
    saveVersion("main", SELECTED, source)
    write(path.join(shared, "part.liquid"), "unchanged dependency")
    const prepare = (title = "Title") => capturePromptContexts(roots(), {
      requests: [{ name: "main" }], evaluations: [{ name: "main", context: { title } }],
    })
    const first = await prepare()
    const effective = (capture: CapturedPromptContexts) => resolvePromptDependencies(capture, "main").sources
    const fingerprint = (capture: CapturedPromptContexts) => createPromptEngine(capture).fingerprint("main")
    saveVersion("main", NEWEST, source)
    const moved = await prepare()
    expect(moved.complete).toBe(true)
    expect(moved.digest).not.toBe(first.digest)
    expect(moved.evaluations[0].digest).not.toBe(first.evaluations[0].digest)
    expect(moved.evaluations[0].contextDigest).toBe(first.evaluations[0].contextDigest)
    expect(effective(moved)).toEqual(effective(first))
    expect(fingerprint(moved)).toBe(fingerprint(first))
    expect(await createPromptEngine(moved).renderText("main", { title: "Title" }))
      .toBe(await createPromptEngine(first).renderText("main", { title: "Title" }))

    const changedContext = await prepare("Different title")
    expect(changedContext.evaluations[0].contextDigest).not.toBe(moved.evaluations[0].contextDigest)
    expect(changedContext.evaluations[0].digest).not.toBe(moved.evaluations[0].digest)
    expect(effective(changedContext)).toEqual(effective(moved))
    // Context belongs to the generation inputs, not the source-only fingerprint.
    expect(fingerprint(changedContext)).toBe(fingerprint(moved))

    write(path.join(shared, "part.liquid"), "changed dependency")
    const changedBytes = await prepare()
    expect(effective(changedBytes)).not.toEqual(effective(moved))
    expect(fingerprint(changedBytes)).not.toBe(fingerprint(moved))
    expect(changedBytes.evaluations[0].digest).not.toBe(moved.evaluations[0].digest)
    // Moving an equal-byte dependency into an earlier root changes the exact
    // resolution proof, while keeping the static effective content identical.
    write(path.join(book, "part.liquid"), "changed dependency")
    const changedResolution = await prepare()
    expect(changedResolution.evaluations[0].digest).not.toBe(changedBytes.evaluations[0].digest)
    expect(effective(changedResolution)).toEqual(effective(changedBytes))
    expect(fingerprint(changedResolution)).toBe(fingerprint(changedBytes))
  })

  it("captures the historical file a selected version names at render time", async () => {
    // The selected version is not the newest, and it includes a sibling by a
    // name it assigns itself: only a render can tell which file that is.
    saveVersion("main", OLD, "historical body", false)
    saveVersion("main", NEWEST, "newest body", false)
    saveVersion("main", SELECTED, `{% assign past = "${OLD}" %}selected + {% include past %}`)
    const disk = await createPromptEngine(roots()).renderText("main", {})
    expect(disk).toBe("selected + historical body")

    const captured = await capturePromptContexts(roots(), { requests: [{ name: "main" }], evaluations: [{ name: "main", context: {} }] })
    expect(captured.complete).toBe(false)
    expect(captured.requests).toEqual([{ name: "main", modelId: null, resolved: `0:.versions/main/${SELECTED}.liquid`, dynamic: true, missing: [] }])
    const [evidence] = captured.evaluations
    expect(evidence).toMatchObject({ name: "main", modelId: null, resolved: `0:.versions/main/${SELECTED}.liquid`, outcome: "rendered", missing: null })
    expect(find(evidence.lookups, `0:.versions/main/${OLD}.liquid`)).toEqual({
      kind: "file", target: `0:.versions/main/${OLD}.liquid`, present: true, origin: "disk", sha256: sha("historical body"), bytes: 15, entries: null,
    })
    expect(find(evidence.lookups, "0:.versions/main/.current")).toMatchObject({ present: true, sha256: sha(`${SELECTED}.liquid`) })
    // The newest, unselected and unnamed version was never touched.
    expect(captured.lookups.some((lookup) => lookup.target.includes(NEWEST))).toBe(false)
    expect(captured.lookups.some((lookup) => lookup.kind === "listing")).toBe(false)

    fs.writeFileSync(path.join(versionDir("main"), `${OLD}.liquid`), "rewritten history")
    expect(await createPromptEngine(captured).renderText("main", {})).toBe(disk)
    // The source capture cannot serve this template: its namespace has no inactive siblings.
    await expect(createPromptEngine(capturePromptSources(roots(), { requests: [{ name: "main" }] })).renderText("main", {})).rejects.toThrow()
  })

  it("gives two contexts their own exact targets and evidence", async () => {
    write(path.join(shared, "main.liquid"), "main: {% include which %}")
    write(path.join(shared, "alpha.liquid"), "ALPHA")
    write(path.join(shared, "beta.liquid"), "BETA")
    write(path.join(shared, "gamma.liquid"), "GAMMA")
    const captured = await capturePromptContexts(roots(), {
      requests: [{ name: "main" }],
      evaluations: [{ name: "main", context: { which: "alpha" } }, { name: "main", context: { which: "beta" } }],
    })
    const [alpha, beta] = captured.evaluations
    expect(find(alpha.lookups, "1:alpha.liquid")).toMatchObject({ present: true, sha256: sha("ALPHA"), bytes: 5 })
    expect(find(alpha.lookups, "1:beta.liquid")).toBeUndefined()
    expect(find(beta.lookups, "1:beta.liquid")).toMatchObject({ present: true, sha256: sha("BETA") })
    expect(find(beta.lookups, "1:alpha.liquid")).toBeUndefined()
    expect(alpha.contextDigest).not.toBe(beta.contextDigest)
    expect(alpha.digest).not.toBe(beta.digest)
    // Both evaluations repeat the root resolution; the capture lists each lookup once.
    expect(find(alpha.lookups, "1:main.liquid")).toEqual(find(beta.lookups, "1:main.liquid"))
    expect(captured.lookups.filter((lookup) => lookup.target === "1:main.liquid" && lookup.kind === "file")).toHaveLength(1)
    expect(fileFacts(captured.lookups).filter((lookup) => lookup.present).map((lookup) => lookup.target).sort()).toEqual(["1:alpha.liquid", "1:beta.liquid", "1:main.liquid"])

    const engine = createPromptEngine(captured)
    expect(await engine.renderText("main", { which: "alpha" })).toBe("main: ALPHA")
    expect(await engine.renderText("main", { which: "beta" })).toBe("main: BETA")

    // Evidence follows the bytes and the context, not the call.
    const again = await capturePromptContexts(roots(), {
      requests: [{ name: "main" }],
      evaluations: [{ name: "main", context: { which: "alpha" } }, { name: "main", context: { which: "beta" } }],
    })
    expect(again.digest).toBe(captured.digest)
    expect(again.evaluations.map((evaluation) => evaluation.digest)).toEqual([alpha.digest, beta.digest])
    fs.writeFileSync(path.join(shared, "beta.liquid"), "BETA 2")
    const changed = await capturePromptContexts(roots(), {
      requests: [{ name: "main" }],
      evaluations: [{ name: "main", context: { which: "alpha" } }, { name: "main", context: { which: "beta" } }],
    })
    expect(changed.evaluations[0].digest).toBe(alpha.digest)
    expect(changed.evaluations[1].digest).not.toBe(beta.digest)
    expect(changed.digest).not.toBe(captured.digest)
    const one = await capturePromptContexts(roots(), { requests: [{ name: "main" }], evaluations: [{ name: "main", context: { which: "alpha" } }] })
    expect(one.digest).not.toBe(changed.digest)
  })

  it("rejects a context that was not prepared with CAPTURE_MISS", async () => {
    write(path.join(shared, "main.liquid"), "main: {% include which %}")
    for (const name of ["alpha", "gamma"]) write(path.join(shared, `${name}.liquid`), name)
    const captured = await capturePromptContexts(roots(), { requests: [{ name: "main" }], evaluations: [{ name: "main", context: { which: "alpha" } }] })
    const engine = createPromptEngine(captured)
    await expect(engine.renderText("main", { which: "gamma" })).rejects.toMatchObject({ code: "CAPTURE_MISS" })
    await expect(engine.renderPrompt("main", { which: "gamma" })).rejects.toMatchObject({ code: "CAPTURE_MISS" })
    // Neither an installed prompt nobody asked for nor a model nobody evaluated is served.
    write(path.join(shared, "unrequested.liquid"), "x")
    expect(() => engine.resolvePrompt("unrequested")).toThrow(expect.objectContaining({ code: "CAPTURE_MISS" }))
    expect(() => engine.resolvePrompt("main", { modelId: MODEL })).toThrow(expect.objectContaining({ code: "CAPTURE_MISS" }))
    expect(() => resolvePromptDependencies(captured, "unrequested")).toThrow(expect.objectContaining({ code: "CAPTURE_MISS" }))
    expect(resolvePromptDependencies(captured, "main")).toMatchObject({ dynamic: true, missing: [], sources: ["main: {% include which %}"] })
  })

  it("follows the legacy order when the same name exists in the book and the shared root", async () => {
    // The directory of the resolved file is searched first, then the roots in order.
    write(path.join(shared, "from_shared.liquid"), "{% include which %}")
    write(path.join(book, "from_book.liquid"), "{% include which %}")
    saveVersion("from_version", SELECTED, "{% include which %}")
    write(path.join(shared, "part.liquid"), "shared part")
    write(path.join(book, "part.liquid"), "book part")
    const disk = createPromptEngine(roots())
    const names = ["from_shared", "from_book", "from_version"]
    const captured = await capturePromptContexts(roots(), {
      requests: names.map((name) => ({ name })), evaluations: names.map((name) => ({ name, context: { which: "part" } })),
    })
    const engine = createPromptEngine(captured)
    for (const name of names) expect(await engine.renderText(name, { which: "part" })).toBe(await disk.renderText(name, { which: "part" }))
    expect(await engine.renderText("from_shared", { which: "part" })).toBe("shared part")
    expect(await engine.renderText("from_book", { which: "part" })).toBe("book part")
    expect(await engine.renderText("from_version", { which: "part" })).toBe("book part")
    const [fromShared, fromBook, fromVersion] = captured.evaluations
    expect(find(fromShared.lookups, "1:part.liquid")).toMatchObject({ present: true, sha256: sha("shared part") })
    expect(find(fromShared.lookups, "0:part.liquid")).toBeUndefined()
    expect(find(fromBook.lookups, "0:part.liquid")).toMatchObject({ present: true, sha256: sha("book part") })
    expect(find(fromBook.lookups, "1:part.liquid")).toBeUndefined()
    // The version directory is probed first and recorded as an exact absence.
    expect(fileFacts(fromVersion.lookups).slice(-2)).toEqual([
      { kind: "file", target: "0:.versions/from_version/part.liquid", present: false, origin: null, sha256: null, bytes: null, entries: null },
      { kind: "file", target: "0:part.liquid", present: true, origin: "disk", sha256: sha("book part"), bytes: 9, entries: null },
    ])
  })

  it("resolves relative, nested and layout targets like the disk engine", async () => {
    write(path.join(shared, "main.liquid"), "{% layout frame %}{% block body %}[{% include entry %}]{% endblock %}")
    write(path.join(shared, "frames", "plain.liquid"), "<{% block body %}{% endblock %}>")
    write(path.join(shared, "parts", "outer.liquid"), "outer({% include './inner' %}|{% render leaf, word: word %})")
    write(path.join(shared, "parts", "inner.liquid"), "inner({% include '../deep/static' %})")
    write(path.join(shared, "deep", "static.liquid"), "static")
    write(path.join(shared, "deep", "leaf.liquid"), "leaf {{ word }}")
    write(path.join(shared, "deep", "unused.liquid"), "unused")
    const context = { frame: "frames/plain", entry: "parts/outer", leaf: "deep/leaf", word: "w" }
    const disk = await createPromptEngine(roots()).renderText("main", context)
    expect(disk).toBe("<[outer(inner(static)|leaf w)]>")
    const captured = await capturePromptContexts(roots(), { requests: [{ name: "main" }], evaluations: [{ name: "main", context }] })
    expect(fileFacts(captured.lookups).filter((lookup) => lookup.present).map((lookup) => lookup.target)).toEqual([
      "1:main.liquid", "1:frames/plain.liquid", "1:parts/outer.liquid", "1:parts/inner.liquid", "1:deep/static.liquid", "1:deep/leaf.liquid",
    ])
    fs.rmSync(path.join(shared, "parts"), { recursive: true })
    fs.rmSync(path.join(shared, "deep"), { recursive: true })
    expect(await createPromptEngine(captured).renderText("main", context)).toBe(disk)
    await expect(createPromptEngine(captured).renderText("main", { ...context, leaf: "deep/unused" })).rejects.toMatchObject({ code: "CAPTURE_MISS" })
  })

  it("captures the literal targets of a request that no evaluation reaches", async () => {
    write(path.join(shared, "main.liquid"), "{% if deep %}{% include 'rare' %}{% else %}{% include which %}{% endif %}")
    write(path.join(shared, "rare.liquid"), "rare {% include 'rarer' %}")
    write(path.join(shared, "rarer.liquid"), "rarer")
    write(path.join(shared, "common.liquid"), "common")
    write(path.join(shared, "static_only.liquid"), "static {% include 'rarer' %}")
    const captured = await capturePromptContexts(roots(), {
      requests: [{ name: "static_only" }], evaluations: [{ name: "main", context: { which: "common" } }],
    })
    // An evaluated prompt is a request too.
    expect(captured.requests.map((request) => [request.name, request.dynamic])).toEqual([["static_only", false], ["main", true]])
    expect(captured.complete).toBe(false)
    expect(captured.staticLookups.map((lookup) => lookup.target)).toEqual(expect.arrayContaining(["1:static_only.liquid", "1:rare.liquid", "1:rarer.liquid"]))
    expect(find(captured.evaluations[0].lookups, "1:rare.liquid")).toBeUndefined()
    for (const name of ["rare", "rarer", "static_only"]) fs.rmSync(path.join(shared, `${name}.liquid`))
    const engine = createPromptEngine(captured)
    expect(await engine.renderText("main", { deep: true })).toBe("rare rarer")
    expect(await engine.renderText("static_only", {})).toBe("static rarer")

    const closed = await capturePromptContexts(roots(), { requests: [{ name: "common" }], evaluations: [] })
    expect(closed).toMatchObject({ complete: true, evaluations: [] })
    expect(await createPromptEngine(closed).renderText("common", {})).toBe("common")
  })

  it("reports a missing target as evidence and reproduces the failure", async () => {
    write(path.join(book, "main.liquid"), "main: {% include which %}")
    const captured = await capturePromptContexts(roots(), {
      requests: [{ name: "main" }, { name: "nowhere" }],
      evaluations: [{ name: "main", context: { which: "ghost" } }, { name: "nowhere", context: {} }],
    })
    expect(captured.requests[1]).toEqual({ name: "nowhere", modelId: null, resolved: null, dynamic: false, missing: ["nowhere"] })
    const [ghost, nowhere] = captured.evaluations
    expect(ghost).toMatchObject({ outcome: "missing-target", missing: "ghost", resolved: "0:main.liquid" })
    expect(fileFacts(ghost.lookups).filter((lookup) => !lookup.present).map((lookup) => lookup.target)).toEqual(["0:ghost.liquid", "1:ghost.liquid"])
    expect(nowhere).toMatchObject({ outcome: "missing-template", missing: "nowhere", resolved: null })
    expect(nowhere.lookups).toEqual(expect.arrayContaining([
      { kind: "directory", target: "0:.versions/nowhere", present: false, origin: null, sha256: null, bytes: null, entries: null },
      { kind: "file", target: "1:nowhere.liquid", present: false, origin: null, sha256: null, bytes: null, entries: null },
    ]))

    // The target appears afterwards: the disk engine now renders, the capture still does not.
    write(path.join(shared, "ghost.liquid"), "late ghost")
    write(path.join(shared, "nowhere.liquid"), "late prompt")
    expect(await createPromptEngine(roots()).renderText("main", { which: "ghost" })).toBe("main: late ghost")
    const engine = createPromptEngine(captured)
    await expect(engine.renderText("main", { which: "ghost" })).rejects.toThrow('Failed to lookup "ghost"')
    expect(() => engine.resolvePrompt("nowhere")).toThrow("Prompt template not found: nowhere")
  })

  it("propagates an unreadable target instead of recording it as absent", async () => {
    write(path.join(shared, "main.liquid"), "main: {% include which %}")
    write(path.join(shared, "secret.liquid"), "secret")
    const secret = path.join(shared, "secret.liquid")
    const read = fs.readFileSync, stat = fs.statSync
    vi.spyOn(fs, "readFileSync").mockImplementation(((...args: Parameters<typeof read>) => {
      if (String(args[0]) === secret) throw Object.assign(new Error("read denied"), { code: "EACCES" })
      return read(...args)
    }) as typeof read)
    const options = { requests: [{ name: "main" }], evaluations: [{ name: "main", context: { which: "secret" } }] }
    await expect(capturePromptContexts(roots(), options)).rejects.toThrow("read denied")
    vi.restoreAllMocks()
    vi.spyOn(fs, "statSync").mockImplementation(((...args: Parameters<typeof stat>) => {
      if (String(args[0]) === secret) throw Object.assign(new Error("stat denied"), { code: "EPERM" })
      return stat(...args)
    }) as typeof stat)
    await expect(capturePromptContexts(roots(), options)).rejects.toThrow("stat denied")
    vi.restoreAllMocks()

    // A directory where a file is expected, and a link out of the roots, are errors too.
    fs.mkdirSync(path.join(shared, "folder.liquid"))
    await expect(capturePromptContexts(roots(), { ...options, evaluations: [{ name: "main", context: { which: "folder" } }] })).rejects.toThrow("not a regular file")
    write(path.join(root, "outside.liquid"), "outside")
    fs.symlinkSync(path.join(root, "outside.liquid"), path.join(shared, "linked.liquid"))
    await expect(capturePromptContexts(roots(), { ...options, evaluations: [{ name: "main", context: { which: "linked" } }] })).rejects.toThrow("outside roots")
    // A name that leaves the roots is not looked up at all, as on disk.
    const escaped = await capturePromptContexts(roots(), { ...options, evaluations: [{ name: "main", context: { which: "../outside" } }] })
    expect(escaped.evaluations[0]).toMatchObject({ outcome: "missing-target", missing: "../outside" })
    expect(escaped.lookups.some((lookup) => lookup.target.includes("outside"))).toBe(false)
    await expect(createPromptEngine(roots()).renderText("main", { which: "../outside" })).rejects.toThrow("Failed to lookup")
  })

  it("keeps the prepared bytes, chat messages and images after the files change", async () => {
    write(path.join(shared, "main.liquid"), [
      '{% chat role: "system" %}{% include tone %}{% endchat %}',
      '{% chat role: "user" %}Look at {{ label }}{% image page %}{% include extra %}{% image missing_image %}{% endchat %}',
    ].join("\n"))
    write(path.join(shared, "formal.liquid"), "Be formal.")
    write(path.join(shared, "figure.liquid"), "and this figure{% image figure %}")
    const context = { tone: "formal", extra: "figure", label: "page 3", page: "UEFHRQ==", figure: "RklH" }
    const expected = [
      { role: "system", content: "Be formal." },
      { role: "user", content: [
        { type: "text", text: "Look at page 3" }, { type: "image", image: "UEFHRQ==" },
        { type: "text", text: "and this figure" }, { type: "image", image: "RklH" },
      ] },
    ]
    expect(await createPromptEngine(roots()).renderPrompt("main", context)).toEqual(expected)
    const captured = await capturePromptContexts(roots(), { requests: [{ name: "main" }], evaluations: [{ name: "main", context }] })

    fs.writeFileSync(path.join(shared, "main.liquid"), '{% chat role: "user" %}rewritten{% endchat %}')
    fs.writeFileSync(path.join(shared, "formal.liquid"), "Be rude.")
    fs.rmSync(path.join(shared, "figure.liquid"))
    saveVersion("main", NEWEST, '{% chat role: "user" %}a later book version{% endchat %}')
    expect(await createPromptEngine(roots()).renderPrompt("main", context)).toEqual([{ role: "user", content: [{ type: "text", text: "a later book version" }] }])
    const engine = createPromptEngine(captured)
    expect(await engine.renderPrompt("main", context)).toEqual(expected)
    expect(await engine.renderPrompt("main", context)).toEqual(expected)
    expect(engine.resolvePrompt("main").filePath).toBe(path.join(shared, "main.liquid"))
  })

  it("keeps an exact negative lookup after the file is created", async () => {
    write(path.join(book, "main.liquid"), "main: {% include which %}")
    write(path.join(shared, "part.liquid"), "shared part")
    const captured = await capturePromptContexts(roots(), { requests: [{ name: "main" }], evaluations: [{ name: "main", context: { which: "part" } }] })
    expect(fileFacts(captured.evaluations[0].lookups).map((lookup) => [lookup.target, lookup.present])).toEqual([
      ["0:main.liquid", true], ["0:part.liquid", false], ["1:part.liquid", true],
    ])
    expect(captured.evaluations[0].lookups[0]).toEqual({ kind: "directory", target: "0:.versions/main", present: false, origin: null, sha256: null, bytes: null, entries: null })

    write(path.join(book, "part.liquid"), "book part, created later")
    saveVersion("main", NEWEST, "a version created later")
    expect(await createPromptEngine(roots()).renderText("main", { which: "part" })).toBe("a version created later")
    expect(await createPromptEngine(captured).renderText("main", { which: "part" })).toBe("main: shared part")
  })

  it("retains the first observation when a file changes while an evaluation awaits", async () => {
    write(path.join(shared, "main.liquid"), "{% include which %} / {% include which %}")
    write(path.join(shared, "part.liquid"), "first")
    write(path.join(shared, "second.liquid"), "{% include 'part' %}")
    const pending = capturePromptContexts(roots(), {
      requests: [{ name: "main" }, { name: "second" }],
      evaluations: [{ name: "main", context: { which: "part" } }, { name: "second", context: {} }],
    })
    // The static pass already read `part`; the renders are still to come.
    fs.writeFileSync(path.join(shared, "part.liquid"), "changed mid-capture")
    fs.rmSync(path.join(shared, "second.liquid"))
    const captured = await pending
    expect(captured.evaluations.map((evaluation) => find(evaluation.lookups, "1:part.liquid")?.sha256)).toEqual([sha("first"), sha("first")])
    expect(await createPromptEngine(captured).renderText("main", { which: "part" })).toBe("first / first")
    expect(await createPromptEngine(captured).renderText("second", {})).toBe("first")
  })

  it("reads and lists the same with 0 or 300 unselected history versions", async () => {
    const measure = async (history: number) => {
      fs.rmSync(book, { recursive: true, force: true })
      write(path.join(shared, "part.liquid"), "part")
      for (let index = 0; index < history; index++) {
        saveVersion("main", `2024${String(index).padStart(4, "0")}T000000000Z`, `old ${index}`, false)
        saveVersion("picked", `2024${String(index).padStart(4, "0")}T000000000Z`, `old ${index}`, false)
      }
      saveVersion("picked", OLD, "picked body")
      saveVersion("main", SELECTED, "{% include which %} {% include other %}")
      const disk = observeDisk()
      const captured = await capturePromptContexts(roots(), {
        requests: [{ name: "main" }, { name: "picked" }], evaluations: [{ name: "main", context: { which: "part", other: "picked" } }],
      })
      vi.restoreAllMocks()
      return { counts: disk.counts, reads: disk.reads.map((file) => path.relative(root, file)), lists: disk.lists, captured }
    }
    const empty = await measure(0)
    const full = await measure(300)
    expect(fs.readdirSync(versionDir("main"))).toHaveLength(302)
    expect(full.counts).toEqual(empty.counts)
    expect(full.reads).toEqual(empty.reads)
    expect(full.lists).toEqual([])
    expect(full.captured.digest).toBe(empty.captured.digest)
    expect(full.captured.lookups).toEqual(empty.captured.lookups)
    // `picked` as a render-time name is the flat lookup, never the version directory of that prompt.
    expect(full.captured.evaluations[0]).toMatchObject({ outcome: "missing-target", missing: "picked" })
    expect(fileFacts(full.captured.lookups).filter((lookup) => lookup.present).map((lookup) => lookup.target).sort()).toEqual([
      "0:.versions/main/.current", `0:.versions/main/${SELECTED}.liquid`, "0:.versions/picked/.current", `0:.versions/picked/${OLD}.liquid`, "1:part.liquid",
    ])
  })

  it("refuses currentness after a first book Save creates an observed absent version directory", async () => {
    write(path.join(shared, "main.liquid"), "shared main")
    const captured = await capturePromptContexts(roots(), { requests: [{ name: "main" }], evaluations: [{ name: "main", context: {} }] })
    expect(captured.lookups.filter(lookup => lookup.kind === "directory")).toContainEqual({
      kind: "directory", target: "0:.versions/main", present: false, origin: null, sha256: null, bytes: null, entries: null,
    })
    expect(captured.lookups.some(lookup => lookup.kind === "file" && lookup.target.startsWith("0:.versions/main/"))).toBe(false)
    expect(() => assertPromptContextCaptureCurrent(captured)).not.toThrow()

    saveVersion("main", SELECTED, "book edit")

    expect(await createPromptEngine(roots()).renderText("main", {})).toBe("book edit")
    expect(await createContextBoundPromptEngine(captured).renderText("main", {})).toBe("shared main")
    expect(() => assertPromptContextCaptureCurrent(captured)).toThrow(expect.objectContaining({ code: "CONTEXT_INPUT_CHANGED" }))
  })

  it("refuses currentness when a newer history version changes the latest-file selection without a pointer", async () => {
    saveVersion("main", OLD, "old selected", false)
    const captured = await capturePromptContexts(roots(), { requests: [{ name: "main" }], evaluations: [{ name: "main", context: {} }] })
    expect(captured.lookups.filter(lookup => lookup.kind === "listing")).toEqual([
      { kind: "listing", target: "0:.versions/main", present: true, origin: null, sha256: null, bytes: null, entries: [`${OLD}.liquid`] },
    ])
    expect(() => assertPromptContextCaptureCurrent(captured)).not.toThrow()

    saveVersion("main", NEWEST, "new selected", false)

    expect(fs.existsSync(path.join(versionDir("main"), ".current"))).toBe(false)
    expect(await createPromptEngine(roots()).renderText("main", {})).toBe("new selected")
    expect(await createContextBoundPromptEngine(captured).renderText("main", {})).toBe("old selected")
    expect(() => assertPromptContextCaptureCurrent(captured)).toThrow(expect.objectContaining({ code: "CONTEXT_INPUT_CHANGED" }))
  })

  it("records the one latest-file listing the resolver makes without a usable pointer", async () => {
    saveVersion("main", OLD, "old", false)
    saveVersion("main", NEWEST, "newest: {% include which %}", false)
    write(path.join(shared, "part.liquid"), "part")
    const disk = observeDisk()
    const captured = await capturePromptContexts(roots(), { requests: [{ name: "main" }], evaluations: [{ name: "main", context: { which: "part" } }] })
    vi.restoreAllMocks()
    expect(disk.lists).toEqual([versionDir("main")])
    expect(captured.lookups.filter((lookup) => lookup.kind === "listing")).toEqual([
      { kind: "listing", target: "0:.versions/main", present: true, origin: null, sha256: null, bytes: null, entries: [`${NEWEST}.liquid`] },
    ])
    expect(find(captured.lookups, `0:.versions/main/${OLD}.liquid`)).toBeUndefined()
    saveVersion("main", "20280101T000000000Z", "even newer", false)
    expect(await createPromptEngine(captured).renderText("main", { which: "part" })).toBe("newest: part")
  })

  it("matches the disk engine for model variants and prospective overrides", async () => {
    write(path.join(shared, "main.liquid"), "base {% include which %}")
    write(path.join(shared, "part.liquid"), "base part")
    write(path.join(shared, MODEL_FOLDER, "main.liquid"), "variant {% include which %}")
    write(path.join(shared, MODEL_FOLDER, "part.liquid"), "variant part")
    write(path.join(shared, "legacy.liquid"), "legacy base")
    write(path.join(shared, `legacy__${MODEL_FOLDER}.liquid`), "legacy variant {% include which %}")
    saveVersion("versioned", SELECTED, "saved {% include which %}")
    const sourceOverrides = {
      [path.join(versionDir("versioned"), "__draft__.liquid")]: "draft {% include which %}",
      [path.join(shared, "part.liquid")]: "prospective part",
      [path.join(shared, "brand_new.liquid")]: "not installed",
      [path.join(shared, ".versions", "main", ".current")]: "ignored pointer",
    }
    const cases = [
      { name: "main" }, { name: "main", modelId: MODEL }, { name: "main", modelId: "CLAUDE-TEST" },
      { name: "legacy", modelId: MODEL }, { name: "versioned" }, { name: "versioned", modelId: MODEL },
    ]
    for (const basePromptModelId of [undefined, "openai:claude-test"]) {
      const disk = createPromptEngine(roots(), { sourceOverrides, basePromptModelId })
      const captured = await capturePromptContexts(roots(), {
        sourceOverrides, basePromptModelId, requests: [...cases, { name: "brand_new" }],
        evaluations: [...cases.map((entry) => ({ ...entry, context: { which: "part" } })), { name: "main", context: { which: "brand_new" } }],
      })
      const engine = createPromptEngine(captured)
      for (const { name, modelId } of cases) {
        expect(await engine.renderText(name, { which: "part" }, { modelId })).toBe(await disk.renderText(name, { which: "part" }, { modelId }))
        expect(engine.resolvePrompt(name, { modelId })).toEqual(disk.resolvePrompt(name, { modelId }))
        expect(resolvePromptDependencies(captured, name, { modelId })).toEqual(resolvePromptDependencies(roots(), name, { modelId, sourceOverrides, basePromptModelId }))
      }
      // A prospective flat file that is not installed is no prompt, but it is an include target.
      expect(() => disk.resolvePrompt("brand_new")).toThrow("Prompt template not found")
      expect(() => engine.resolvePrompt("brand_new")).toThrow("Prompt template not found")
      expect(await engine.renderText("main", { which: "brand_new" })).toBe(await disk.renderText("main", { which: "brand_new" }))
      expect(captured.basePromptModelId).toBe(basePromptModelId ?? DEFAULT_BASE_PROMPT_MODEL_ID)
      expect(find(captured.lookups, "1:part.liquid")).toMatchObject({ origin: "override", sha256: sha("prospective part") })
      // Skipped as a prompt root without reading it, then read as an include target.
      expect(captured.lookups.filter((lookup) => lookup.target === "1:brand_new.liquid").map(({ present, origin, sha256 }) => ({ present, origin, sha256 }))).toEqual([
        { present: false, origin: "uninstalled-override", sha256: null },
        { present: true, origin: "uninstalled-override", sha256: sha("not installed") },
      ])
      expect(find(captured.lookups, "0:.versions/versioned/__draft__.liquid")).toMatchObject({ origin: "uninstalled-override", sha256: sha("draft {% include which %}") })
      expect(() => createPromptEngine(captured, { sourceOverrides: {} })).toThrow("conflict")
      expect(() => createPromptEngine(captured, { basePromptModelId: "different" })).toThrow("conflict")
    }
    const plain = await capturePromptContexts(roots(), { requests: [{ name: "main" }], evaluations: [{ name: "main", modelId: MODEL, context: { which: "part" } }] })
    expect(plain.evaluations[0]).toMatchObject({ modelId: MODEL, resolved: `1:${MODEL_FOLDER}/main.liquid` })
    expect(find(plain.evaluations[0].lookups, `1:${MODEL_FOLDER}/part.liquid`)).toMatchObject({ sha256: sha("variant part") })
    expect(plain.requests.map((request) => [request.name, request.modelId])).toEqual([["main", null], ["main", MODEL]])
  })

  it("renders and digests the context as it was when the capture was called", async () => {
    write(path.join(shared, "main.liquid"), "{% include which %}{% for pair in fields %} {{ pair[0] }}={{ pair[1] }}{% endfor %}")
    write(path.join(shared, "alpha.liquid"), "ALPHA")
    write(path.join(shared, "beta.liquid"), "BETA")
    const context = { which: "alpha", fields: { a: 1, b: [true, null] as unknown[] } }
    const evaluations = [{ name: "main", context }, { name: "main", context }]
    const requests = [{ name: "main" }]
    const pending = capturePromptContexts(roots(), { requests, evaluations })
    context.which = "beta"; context.fields.b.push("late")
    evaluations[1].name = "elsewhere"; requests.push({ name: "elsewhere" })
    const captured = await pending
    const reference = await capturePromptContexts(roots(), { requests: [{ name: "main" }], evaluations: [{ name: "main", context: { which: "alpha", fields: { a: 1, b: [true, null] } } }] })
    expect(captured.evaluations.map((evaluation) => evaluation.digest)).toEqual([reference.evaluations[0].digest, reference.evaluations[0].digest])
    expect(captured.evaluations[0].contextDigest).toBe(reference.evaluations[0].contextDigest)
    expect(captured.requests.map((request) => request.name)).toEqual(["main"])
    expect(find(captured.lookups, "1:beta.liquid")).toBeUndefined()

    // Value types and key order reach a template, so they reach the digest.
    const digestOf = async (value: Record<string, unknown>) =>
      (await capturePromptContexts(roots(), { requests: [], evaluations: [{ name: "main", context: { which: "alpha", ...value } }] })).evaluations[0].contextDigest
    const digests = await Promise.all([
      digestOf({ fields: { a: 1, b: 2 } }), digestOf({ fields: { b: 2, a: 1 } }), digestOf({ fields: { a: "1", b: 2 } }),
      digestOf({ fields: { a: 1, b: 2 }, extra: undefined }), digestOf({ fields: { a: 1, b: 2 }, extra: null }), digestOf({ fields: { a: 1, b: 2 }, extra: new Date(0) }),
    ])
    expect(new Set(digests).size).toBe(digests.length)
    expect(await digestOf({ fields: { a: 1, b: 2 } })).toBe(digests[0])

    const cyclic: Record<string, unknown> = { which: "alpha" }; cyclic.self = cyclic
    for (const bad of [cyclic, { which: "alpha", fn: () => "x" }, { which: "alpha", map: new Map() }, { which: "alpha", drop: new (class Drop {})() }]) {
      await expect(capturePromptContexts(roots(), { requests: [], evaluations: [{ name: "main", context: bad }] })).rejects.toMatchObject({ code: "CONTEXT_NOT_CAPTURABLE" })
    }
    await expect(capturePromptContexts(roots(), { requests: [], evaluations: [{ name: "main", context: [] as unknown as Record<string, unknown> }] })).rejects.toMatchObject({ code: "CONTEXT_NOT_CAPTURABLE" })
  })

  it("stops on an abort signal, before and during the evaluations", async () => {
    write(path.join(shared, "main.liquid"), "{% include which %}")
    write(path.join(shared, "part.liquid"), "part")
    const options = { requests: [{ name: "main" }], evaluations: [{ name: "main", context: { which: "part" } }, { name: "main", context: { which: "part" } }] }
    const before = new AbortController(); before.abort(new Error("cancelled before"))
    const disk = observeDisk()
    await expect(capturePromptContexts(roots(), { ...options, signal: before.signal })).rejects.toThrow("cancelled before")
    expect(disk.counts).toEqual({ read: 0, list: 0, exists: 0, stat: 0 })
    vi.restoreAllMocks()
    const during = new AbortController()
    const pending = capturePromptContexts(roots(), { ...options, signal: during.signal })
    during.abort(new Error("cancelled during"))
    await expect(pending).rejects.toThrow("cancelled during")
  })

  it("issues a frozen handle that only this call can produce and no legacy API accepts", async () => {
    write(path.join(shared, "main.liquid"), "{% include which %}")
    write(path.join(shared, "part.liquid"), "part")
    const options = { requests: [{ name: "main" }], evaluations: [{ name: "main", context: { which: "part" } }] }
    const captured = await capturePromptContexts(roots(), options)
    expect(isCapturedPromptContexts(captured)).toBe(true)
    expect(isCapturedLiquidSources(captured)).toBe(false)
    expect(captured.kind).toBe("captured-prompt-contexts")
    expect(captured.roots).toEqual(roots())
    expect(() => capturedSourceEntries(captured as unknown as CapturedLiquidSources)).toThrow("factory-issued")
    expect(() => capturedLiquidFs(captured as unknown as CapturedLiquidSources)).toThrow("factory-issued")

    // A copy, an earlier capture or a source capture is not a way in.
    const copy = { ...captured }
    expect(isCapturedPromptContexts(copy)).toBe(false)
    expect(() => createPromptEngine(copy as CapturedPromptContexts)).toThrow("Expected prompt roots")
    await expect(capturePromptContexts(captured as unknown as string, options)).rejects.toThrow("always reads them itself")
    await expect(capturePromptContexts(capturePromptSources(roots()) as unknown as string, options)).rejects.toThrow("always reads them itself")
    expect(isCapturedPromptContexts(capturePromptSources(roots()))).toBe(false)

    expect(Object.isFrozen(captured)).toBe(true)
    const [evidence] = captured.evaluations
    expect(() => { (captured as { digest: string }).digest = "forged" }).toThrow(TypeError)
    expect(() => { (captured as { complete: boolean }).complete = true }).toThrow(TypeError)
    expect(() => (captured.evaluations as unknown[]).push(evidence)).toThrow(TypeError)
    expect(() => (captured.lookups as unknown[]).pop()).toThrow(TypeError)
    expect(() => (captured.staticLookups as unknown[]).pop()).toThrow(TypeError)
    expect(() => (captured.requests as unknown[]).push({})).toThrow(TypeError)
    expect(() => (captured.roots as string[]).push("/elsewhere")).toThrow(TypeError)
    expect(() => { (evidence as { contextDigest: string }).contextDigest = "forged" }).toThrow(TypeError)
    expect(() => (evidence.lookups as unknown[]).push({})).toThrow(TypeError)
    expect(() => { (evidence.lookups[0] as { present: boolean }).present = true }).toThrow(TypeError)
    expect(() => { (captured.requests[0] as { dynamic: boolean }).dynamic = false }).toThrow(TypeError)

    // Two calls are two captures of the same facts.
    const again = await capturePromptContexts(roots(), options)
    expect(again).not.toBe(captured)
    expect(again).toEqual(captured)
  })

  it("leaves the source capture and its digest as they were", async () => {
    write(path.join(shared, "main.liquid"), "main {% include 'part' %}")
    write(path.join(shared, "part.liquid"), "part")
    saveVersion("other", SELECTED, "book other")
    const before = capturePromptSources(roots(), { requests: [{ name: "main" }, { name: "other" }] })
    const contexts = await capturePromptContexts(roots(), { requests: [{ name: "main" }, { name: "other" }], evaluations: [{ name: "main", context: {} }] })
    const after = capturePromptSources(roots(), { requests: [{ name: "main" }, { name: "other" }] })
    expect(capturedSourceEntries(after)).toEqual(capturedSourceEntries(before))
    expect(after.requests).toEqual(before.requests)
    expect(after.digest).toBe(before.digest)
    expect(after).toMatchObject({ scope: "closure", complete: true })
    expect(contexts.digest).not.toBe(before.digest)
    expect(contexts.complete).toBe(true)
    // The context digest binds the bytes it consumed.
    fs.writeFileSync(path.join(shared, "part.liquid"), "part 2")
    const changed = await capturePromptContexts(roots(), { requests: [{ name: "main" }, { name: "other" }], evaluations: [{ name: "main", context: {} }] })
    expect(changed.digest).not.toBe(contexts.digest)
  })

})
