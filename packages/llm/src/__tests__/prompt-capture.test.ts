import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { capturePromptSources, isCapturedLiquidSources, capturedSourceEntries, createPromptEngine, renderLiquidTemplate, resolvePromptDependencies } from "../prompt.js"

let root: string, book: string, shared: string
const write = (file: string, content: string) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, content) }
/** Save one book-level version the way the prompt routes do. */
function saveVersion(name: string, version: string, content: string, select = true) {
  const dir = path.join(book, ".versions", name)
  write(path.join(dir, `${version}.liquid`), content)
  if (select) fs.writeFileSync(path.join(dir, ".current"), `${version}.liquid`)
}
const MODEL = "anthropic:claude-test"
const MODEL_FOLDER = "anthropic_claude_test"

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "prompt-capture-"))
  book = path.join(root, "book", "prompts"); shared = path.join(root, "prompts")
  fs.mkdirSync(shared, { recursive: true })
})
afterEach(() => { vi.restoreAllMocks(); fs.rmSync(root, { recursive: true, force: true }) })

/** Count every disk operation the resolver can make, and the paths it touched. */
function observeDisk() {
  const touched: string[] = []
  const reads: string[] = [], lists: string[] = []
  const counts = { read: 0, list: 0, exists: 0, stat: 0 }
  const record = (kind: keyof typeof counts) => (file: unknown) => { counts[kind]++; touched.push(String(file)); if (kind === "read") reads.push(String(file)); if (kind === "list") lists.push(String(file)) }
  const read = fs.readFileSync, list = fs.readdirSync, exists = fs.existsSync, stat = fs.statSync
  vi.spyOn(fs, "readFileSync").mockImplementation(((...args: Parameters<typeof read>) => { record("read")(args[0]); return read(...args) }) as typeof read)
  vi.spyOn(fs, "readdirSync").mockImplementation(((...args: Parameters<typeof list>) => { record("list")(args[0]); return list(...args) }) as typeof list)
  vi.spyOn(fs, "existsSync").mockImplementation(((...args: Parameters<typeof exists>) => { record("exists")(args[0]); return exists(...args) }) as typeof exists)
  vi.spyOn(fs, "statSync").mockImplementation(((...args: Parameters<typeof stat>) => { record("stat")(args[0]); return stat(...args) }) as typeof stat)
  return { counts, touched, reads, lists, total: () => counts.read + counts.list + counts.exists + counts.stat }
}

describe("capturePromptSources", () => {
  it("renders exactly what the disk engine renders, for flat, versioned and model-variant prompts", async () => {
    write(path.join(shared, "main.liquid"), "shared main {% include 'part' %}")
    write(path.join(shared, "part.liquid"), "shared part")
    write(path.join(shared, "other.liquid"), "shared other")
    write(path.join(shared, MODEL_FOLDER, "main.liquid"), "variant main {% include 'part' %}")
    write(path.join(shared, MODEL_FOLDER, "part.liquid"), "variant part")
    saveVersion("other", "20260101T000000000Z", "book other")
    const disk = createPromptEngine([book, shared])
    const captured = createPromptEngine(capturePromptSources([book, shared]))
    for (const [name, options] of [["main", undefined], ["main", { modelId: MODEL }], ["other", undefined], ["other", { modelId: MODEL }]] as const) {
      expect(await captured.renderText(name, {}, options)).toBe(await disk.renderText(name, {}, options))
      expect(captured.resolvePrompt(name, options)).toEqual(disk.resolvePrompt(name, options))
      expect(captured.fingerprint(name, options)).toBe(disk.fingerprint(name, options))
    }
    expect(await captured.renderText("main", {}, { modelId: MODEL })).toBe("variant main variant part")
    expect(await captured.renderText("other", {})).toBe("book other")
  })

  it("resolves dynamic includes across namespaces and nesting, from the capture alone", async () => {
    // A book version picks its partial at render time; that partial lives in the
    // shared root and itself includes another one, statically and dynamically.
    saveVersion("main", "20260101T000000000Z", "book[{% include which %}]")
    write(path.join(shared, "main.liquid"), "shared[{% include which %}]")
    write(path.join(shared, "outer.liquid"), "outer({% include 'inner' %}|{% include nested %})")
    write(path.join(shared, "inner.liquid"), "inner")
    write(path.join(shared, "leaf.liquid"), "leaf")
    // A model variant reaches its own namespace first, then the shared one.
    write(path.join(shared, MODEL_FOLDER, "main.liquid"), "variant[{% include which %}]")
    write(path.join(shared, MODEL_FOLDER, "outer.liquid"), "variant-outer({% include 'inner' %}|{% include nested %})")
    const context = { which: "outer", nested: "leaf" }
    const disk = createPromptEngine([book, shared])
    const expected = await disk.renderText("main", context)
    const expectedVariant = await disk.renderText("main", context, { modelId: MODEL })
    expect(expected).toBe("book[outer(inner|leaf)]")
    expect(expectedVariant).toBe("variant[variant-outer(inner|leaf)]")

    const sources = capturePromptSources([book, shared])
    const captured = createPromptEngine(sources)
    // Every later edit, addition and deletion is invisible to the capture.
    saveVersion("main", "20270101T000000000Z", "edited book[{% include which %}]")
    fs.writeFileSync(path.join(shared, "outer.liquid"), "edited outer")
    fs.writeFileSync(path.join(shared, MODEL_FOLDER, "outer.liquid"), "edited variant outer")
    fs.rmSync(path.join(shared, "inner.liquid"))
    fs.rmSync(path.join(shared, "leaf.liquid"))
    const disk2 = observeDisk()
    expect(await captured.renderText("main", context)).toBe(expected)
    expect(await captured.renderText("main", context, { modelId: MODEL })).toBe(expectedVariant)
    expect(disk2.total()).toBe(0)
    vi.restoreAllMocks()
    expect(await createPromptEngine([book, shared]).renderText("main", context)).toBe("edited book[edited outer]")
  })

  it("does not fall through to a file created after the capture", async () => {
    write(path.join(shared, "main.liquid"), "main {% include which %}")
    const sources = capturePromptSources([book, shared])
    write(path.join(shared, "late.liquid"), "late")
    saveVersion("brand_new", "20260101T000000000Z", "new")
    const captured = createPromptEngine(sources)
    await expect(captured.renderText("main", { which: "late" })).rejects.toThrow()
    expect(() => captured.resolvePrompt("brand_new")).toThrow("Prompt template not found")
    expect(await createPromptEngine([book, shared]).renderText("main", { which: "late" })).toBe("main late")
  })

  it("keeps a literal sibling include of a selected version, without listing its directory", async () => {
    saveVersion("main", "20260101T000000000Z", "old", false)
    saveVersion("main", "20260201T000000000Z", "selected {% include '20260101T000000000Z' %}")
    const disk = observeDisk()
    const sources = capturePromptSources([book, shared])
    expect(disk.lists).not.toContain(path.join(book, ".versions", "main"))
    // The book root, its `.versions` index and the shared root: nothing else.
    expect(disk.counts.list).toBe(3)
    vi.restoreAllMocks()
    expect(await createPromptEngine(sources).renderText("main", {})).toBe("selected old")
  })

  it.each([0, 300])("makes the same disk operations with %i inactive versions, and reads none of them", inactive => {
    write(path.join(shared, "web_generation_html.liquid"), "shared render")
    write(path.join(shared, "image_captioning.liquid"), "shared captions")
    for (const name of ["web_generation_html", "image_captioning"]) {
      for (let n = 0; n < inactive; n++) saveVersion(name, `2025${String(n).padStart(4, "0")}T000000000Z`, `inactive ${name} ${n}`, false)
      saveVersion(name, "20260101T000000000Z", `selected ${name}`)
    }
    const disk = observeDisk()
    const sources = capturePromptSources([book, shared])
    const engine = createPromptEngine(sources)
    expect(engine.resolvePrompt("web_generation_html").filePath).toBe(path.join(book, ".versions", "web_generation_html", "20260101T000000000Z.liquid"))
    // The budget is fixed by the number of prompts, never by their history:
    // per root an existence probe, a listing and a `.versions` probe; one
    // `.versions` listing; two shared files; and per versioned prompt a
    // pointer probe, a pointer read, a target probe and a target read.
    expect(disk.counts).toMatchObject({ read: 2 + 2 * 2, list: 3 })
    expect(disk.touched.filter(file => /2025\d{4}T/.test(file))).toEqual([])
    expect(disk.lists.filter(file => path.dirname(file) === path.join(book, ".versions") && !file.endsWith(".versions"))).toEqual([])
    expect([...sources.files.values()].some(source => source.startsWith("inactive"))).toBe(false)
    expect(capturedSourceEntries(sources)).toEqual([
      ["0:.versions/image_captioning", "selected image_captioning"],
      ["0:.versions/web_generation_html", "selected web_generation_html"],
      ["1:image_captioning.liquid", "shared captions"],
      ["1:web_generation_html.liquid", "shared render"],
    ])
  })

  it("has one identity for a selected version whatever its file is called, and ignores inactive history", () => {
    write(path.join(shared, "main.liquid"), "shared")
    saveVersion("main", "20260101T000000000Z", "selected")
    const first = capturePromptSources([book, shared]).digest
    saveVersion("main", "20250101T000000000Z", "never selected", false)
    expect(capturePromptSources([book, shared]).digest).toBe(first)
    saveVersion("main", "20270101T000000000Z", "selected")
    expect(capturePromptSources([book, shared]).digest).toBe(first)
    const draft = { [path.join(book, ".versions", "main", "__draft__.liquid")]: "selected" }
    expect(capturePromptSources([book, shared], { sourceOverrides: draft }).digest).toBe(first)
    saveVersion("main", "20280101T000000000Z", "changed")
    expect(capturePromptSources([book, shared]).digest).not.toBe(first)
  })

  it("falls back to the latest file only when the pointer is unusable, as the disk engine does", async () => {
    saveVersion("main", "20260101T000000000Z", "older", false)
    saveVersion("main", "20260201T000000000Z", "latest", false)
    fs.writeFileSync(path.join(book, ".versions", "main", ".current"), "../escape.liquid")
    const disk = createPromptEngine([book, shared])
    const captured = createPromptEngine(capturePromptSources([book, shared]))
    expect(await captured.renderText("main", {})).toBe("latest")
    expect(captured.resolvePrompt("main")).toEqual(disk.resolvePrompt("main"))
  })

  it("reports static dependencies and flags a dynamic include instead of throwing", () => {
    write(path.join(shared, "main.liquid"), "main {% include 'part' %}")
    write(path.join(shared, "part.liquid"), "part {% include chosen %}")
    write(path.join(shared, "plain.liquid"), "plain {% include 'absent' %}")
    const sources = capturePromptSources([book, shared])
    expect(resolvePromptDependencies(sources, "main")).toMatchObject({ sources: ["main {% include 'part' %}", "part {% include chosen %}"], dynamic: true, missing: [] })
    expect(resolvePromptDependencies(sources, "plain")).toMatchObject({ dynamic: false, missing: ["absent"] })
    expect(resolvePromptDependencies(sources, "nowhere")).toEqual({ resolution: null, sources: [], files: [], dynamic: false, missing: ["nowhere"] })
    expect(() => createPromptEngine(sources).fingerprint("main")).toThrow("Dynamic prompt includes")
  })
})

describe("capturePromptSources with requests", () => {
  const render = (name: string, modelId?: string) => ({ name, modelId })

  it("reads and binds only what the requested prompts resolve to", async () => {
    write(path.join(shared, "web_generation_html.liquid"), "render {% include '_rules' %}")
    write(path.join(shared, "_rules.liquid"), "rules {% render '_leaf' %}")
    write(path.join(shared, "_leaf.liquid"), "leaf")
    write(path.join(shared, "image_captioning.liquid"), "captions {% include which %}")
    write(path.join(shared, "unused.liquid"), "unused")
    saveVersion("image_captioning", "20260101T000000000Z", "book captions")
    const disk = observeDisk()
    const sources = capturePromptSources([book, shared], { requests: [render("web_generation_html")] })
    // No directory is listed at all, and nothing outside the closure is read.
    expect(disk.counts.list).toBe(0)
    expect(disk.touched.filter(file => /image_captioning|unused/.test(file))).toEqual([])
    vi.restoreAllMocks()
    expect(sources).toMatchObject({ scope: "closure", complete: true })
    expect(sources.requests).toEqual([{ name: "web_generation_html", modelId: null, resolved: "1:web_generation_html.liquid", dynamic: false, missing: [] }])
    expect(capturedSourceEntries(sources)).toEqual([
      ["1:_leaf.liquid", "leaf"], ["1:_rules.liquid", "rules {% render '_leaf' %}"], ["1:web_generation_html.liquid", "render {% include '_rules' %}"],
    ])
    // Another stage's prompt, shared or book-level, is not part of the identity.
    fs.writeFileSync(path.join(shared, "image_captioning.liquid"), "captions v2")
    saveVersion("image_captioning", "20270101T000000000Z", "book captions v2")
    write(path.join(shared, "added.liquid"), "added")
    expect(capturePromptSources([book, shared], { requests: [render("web_generation_html")] }).digest).toBe(sources.digest)
    // A dependency at any depth is.
    fs.writeFileSync(path.join(shared, "_leaf.liquid"), "leaf v2")
    expect(capturePromptSources([book, shared], { requests: [render("web_generation_html")] }).digest).not.toBe(sources.digest)
    // The admitted capture keeps its bytes, and has nothing else to offer.
    const engine = createPromptEngine(sources)
    expect(await engine.renderText("web_generation_html", {})).toBe("render rules leaf")
    expect(() => engine.resolvePrompt("image_captioning")).toThrow("lookup was not captured")
  })

  it("follows a layout and targets with their own extension, as the disk engine renders them", async () => {
    write(path.join(shared, "main.liquid"), "{% layout 'frame' %}{% block body %}body {% include 'legal.txt' %} {% include './beside' %}{% endblock %}")
    write(path.join(shared, "frame.liquid"), "frame[{% block body %}{% endblock %}] {% render 'footer.html' %}")
    write(path.join(shared, "legal.txt"), "legal")
    write(path.join(shared, "beside.liquid"), "beside")
    write(path.join(shared, "footer.html"), "footer")
    write(path.join(shared, "plain.liquid"), "{% layout none %}plain {%- liquid\n  assign x = 1\n  include 'legal.txt'\n-%}")
    const expected = await createPromptEngine([book, shared]).renderText("main", {})
    expect(expected).toBe("frame[body legal beside] footer")
    const sources = capturePromptSources([book, shared], { requests: [render("main"), render("plain")] })
    expect(sources).toMatchObject({ scope: "closure", complete: true })
    expect(capturedSourceEntries(sources).map(([name]) => name)).toEqual(["1:beside.liquid", "1:footer.html", "1:frame.liquid", "1:legal.txt", "1:main.liquid", "1:plain.liquid"])
    const before = sources.digest
    for (const file of ["frame.liquid", "legal.txt", "footer.html", "beside.liquid"]) fs.writeFileSync(path.join(shared, file), "edited")
    const disk = observeDisk()
    const engine = createPromptEngine(sources)
    expect(await engine.renderText("main", {})).toBe(expected)
    expect(await engine.renderText("plain", {})).toBe("plainlegal")
    expect(disk.total()).toBe(0)
    vi.restoreAllMocks()
    expect(() => engine.fingerprint("main")).toThrow("lookup was not captured")
    expect(() => createPromptEngine([book, shared]).fingerprint("main")).toThrow("Prompt partial not found: legal.txt")
    expect(capturePromptSources([book, shared], { requests: [render("main"), render("plain")] }).digest).not.toBe(before)
  })

  it.each([
    ["an unquoted target", "main {% include which %}"],
    ["a quoted target with output in it", "main {% include 'part_{{ suffix }}' %}"],
    ["a computed layout", "{% layout chosen %}main"],
    ["a target chosen inside a liquid block", "main {% liquid\n  render which\n%}"],
  ])("keeps %s renderable from the whole namespace, and does not call the capture complete", async (_name, source) => {
    write(path.join(shared, "main.liquid"), source)
    write(path.join(shared, "part_a.liquid"), "part a")
    write(path.join(shared, "frame.liquid"), "frame {% block content %}{% endblock %}")
    write(path.join(shared, "static.liquid"), "static")
    const context = { which: "part_a", suffix: "a", chosen: "frame" }
    const expected = await createPromptEngine([book, shared]).renderText("main", context)
    const sources = capturePromptSources([book, shared], { requests: [render("main"), render("static")] })
    expect(sources).toMatchObject({ scope: "namespace", complete: false })
    expect(sources.requests.map(request => [request.name, request.dynamic])).toEqual([["main", true], ["static", false]])
    fs.rmSync(path.join(shared, "part_a.liquid"))
    fs.rmSync(path.join(shared, "frame.liquid"))
    expect(await createPromptEngine(sources).renderText("main", context)).toBe(expected)
    // The conservative basis: any selected source in the namespace moves it.
    write(path.join(shared, "part_a.liquid"), "part a"); write(path.join(shared, "frame.liquid"), "frame {% block content %}{% endblock %}")
    expect(capturePromptSources([book, shared], { requests: [render("main"), render("static")] }).digest).toBe(sources.digest)
    fs.writeFileSync(path.join(shared, "part_a.liquid"), "part a v2")
    expect(capturePromptSources([book, shared], { requests: [render("main"), render("static")] }).digest).not.toBe(sources.digest)
  })

  it("resolves model variants, book versions and drafts exactly as the disk engine does", async () => {
    write(path.join(shared, "main.liquid"), "shared main {% include 'part' %}")
    write(path.join(shared, "part.liquid"), "shared part")
    write(path.join(shared, MODEL_FOLDER, "main.liquid"), "variant main {% include 'part' %}")
    write(path.join(shared, MODEL_FOLDER, "part.liquid"), "variant part")
    write(path.join(shared, "review.liquid"), "shared review")
    saveVersion("review", "20260101T000000000Z", "book review {% include 'part' %}")
    const requests = [render("main"), render("main", MODEL), render("review", MODEL), render("absent")]
    const disk = createPromptEngine([book, shared])
    const sources = capturePromptSources([book, shared], { requests })
    const captured = createPromptEngine(sources)
    for (const request of requests.slice(0, 3)) {
      const options = { modelId: request.modelId }
      expect(await captured.renderText(request.name, {}, options)).toBe(await disk.renderText(request.name, {}, options))
      expect(captured.resolvePrompt(request.name, options)).toEqual(disk.resolvePrompt(request.name, options))
      expect(captured.fingerprint(request.name, options)).toBe(disk.fingerprint(request.name, options))
    }
    expect(sources.requests.map(request => [request.name, request.modelId, request.resolved])).toEqual([
      ["main", null, "1:main.liquid"], ["main", MODEL, `1:${MODEL_FOLDER}/main.liquid`], ["review", MODEL, "0:.versions/review"], ["absent", null, null],
    ])
    expect(sources.requests.at(-1)).toMatchObject({ missing: ["absent"] })
    expect(sources.complete).toBe(true)
    // A draft, the version its Save writes, and a re-selected identical version: one identity.
    const draftFile = path.join(book, ".versions", "review", "__draft__.liquid")
    const draft = capturePromptSources([book, shared], { requests, sourceOverrides: { [draftFile]: "book review v2" } })
    expect(draft.overrides).toEqual([draftFile])
    expect(await createPromptEngine(draft).renderText("review", {})).toBe("book review v2")
    saveVersion("review", "20270101T000000000Z", "book review v2")
    expect(capturePromptSources([book, shared], { requests }).digest).toBe(draft.digest)
    // A draft of a prompt outside the requests is not part of the capture.
    const unrelated = capturePromptSources([book, shared], { requests, sourceOverrides: { [path.join(book, ".versions", "image_captioning", "__draft__.liquid")]: "draft" } })
    expect(unrelated.digest).toBe(draft.digest)
    expect(unrelated.overrides).toEqual([])
  })

  it.each([0, 300])("makes the same disk operations with %i inactive versions: no listing, no inactive read", inactive => {
    write(path.join(shared, "web_generation_html.liquid"), "shared render")
    write(path.join(shared, "image_captioning.liquid"), "shared captions")
    for (const name of ["web_generation_html", "image_captioning"]) {
      for (let n = 0; n < inactive; n++) saveVersion(name, `2025${String(n).padStart(4, "0")}T000000000Z`, `inactive ${name} ${n}`, false)
      saveVersion(name, "20260101T000000000Z", `selected ${name} {% include '_part' %}`)
    }
    write(path.join(shared, "_part.liquid"), "part")
    const disk = observeDisk()
    const sources = capturePromptSources([book, shared], { requests: [render("web_generation_html")] })
    const versionDir = path.join(book, ".versions", "web_generation_html")
    // Fixed by the request, never by its history: one probe of the version
    // directory; the pointer and its target; the partial, looked for beside
    // the version, in the book root, then found in the shared root.
    expect(disk.counts).toMatchObject({ read: 3, list: 0 })
    expect(disk.reads).toEqual([
      path.join(versionDir, ".current"), path.join(versionDir, "20260101T000000000Z.liquid"),
      path.join(shared, "_part.liquid"),
    ])
    vi.restoreAllMocks()
    expect(capturedSourceEntries(sources)).toEqual([
      ["0:.versions/web_generation_html", "selected web_generation_html {% include '_part' %}"], ["1:_part.liquid", "part"],
    ])
    expect(sources.versionListings.size).toBe(0)
  })

  it("lists a version directory only when its pointer is unusable, and then reads only the latest file", async () => {
    saveVersion("main", "20260101T000000000Z", "older", false)
    saveVersion("main", "20260201T000000000Z", "latest", false)
    fs.writeFileSync(path.join(book, ".versions", "main", ".current"), "../escape.liquid")
    const disk = observeDisk()
    const sources = capturePromptSources([book, shared], { requests: [render("main")] })
    expect(disk.counts.list).toBe(1)
    expect(disk.touched.some(file => file.endsWith("20260101T000000000Z.liquid"))).toBe(false)
    vi.restoreAllMocks()
    expect(createPromptEngine(sources).resolvePrompt("main")).toEqual(createPromptEngine([book, shared]).resolvePrompt("main"))
    expect(await createPromptEngine(sources).renderText("main", {})).toBe("latest")
  })

  it("is sealed: a caller cannot add to, change or empty a capture", async () => {
    write(path.join(shared, "main.liquid"), "main")
    const file = path.join(shared, "main.liquid")
    for (const sources of [capturePromptSources([book, shared], { requests: [render("main")] }), capturePromptSources([book, shared])]) {
      const files = sources.files as unknown as Map<string, string>
      expect(() => files.set(file, "tampered")).toThrow(TypeError)
      expect(() => files.delete(file)).toThrow(TypeError)
      expect(() => files.clear()).toThrow(TypeError)
      expect(() => Map.prototype.set.call(files, file, "tampered")).toThrow(TypeError)
      expect(() => { (files as unknown as { get: unknown }).get = () => "tampered" }).toThrow(TypeError)
      expect(() => (sources.roots as string[]).push("/elsewhere")).toThrow(TypeError)
      expect(() => (sources.overrides as string[]).push(file)).toThrow(TypeError)
      expect(() => (sources.requests as unknown[]).push({})).toThrow(TypeError)
      expect(() => { (sources as { digest: string }).digest = "forged" }).toThrow(TypeError)
      expect(Object.isFrozen(sources)).toBe(true)
      expect([...sources.files]).toEqual([[file, "main"]])
      expect(await createPromptEngine(sources).renderText("main", {})).toBe("main")
    }
  })
})

describe("capture filesystem boundaries", () => {
  it("includes hidden dynamic targets", async () => {
    write(path.join(shared, "main.liquid"), "{% include target %}")
    write(path.join(shared, ".hidden", "part.liquid"), "hidden")
    const captured = capturePromptSources(shared, { requests: [{ name: "main" }] })
    expect(captured.complete).toBe(false)
    expect(await createPromptEngine(captured).renderText("main", { target: ".hidden/part" })).toBe("hidden")
  })

  it("refuses namespace directory cycles", () => {
    fs.symlinkSync(shared, path.join(shared, "cycle"), "dir")
    expect(() => capturePromptSources(shared)).toThrow("directory cycle")
  })

  it("refuses escaping file links in both capture modes", () => {
    write(path.join(root, "outside.liquid"), "outside")
    fs.symlinkSync(path.join(root, "outside.liquid"), path.join(shared, "main.liquid"))
    expect(() => capturePromptSources(shared)).toThrow("outside roots")
    expect(() => capturePromptSources(shared, { requests: [{ name: "main" }] })).toThrow("outside roots")
  })

  it("propagates read permission errors instead of recording missing prompts", () => {
    const main = path.join(shared, "main.liquid")
    write(main, "content")
    const read = fs.readFileSync
    vi.spyOn(fs, "readFileSync").mockImplementation(((...args: Parameters<typeof read>) => {
      if (String(args[0]) === main) throw Object.assign(new Error("denied"), { code: "EACCES" })
      return read(...args)
    }) as typeof read)
    expect(() => capturePromptSources(shared, { requests: [{ name: "main" }] })).toThrow("denied")
  })

  it("records an unrelated dangling or not-a-directory entry as absent and reads nothing outside the roots", async () => {
    write(path.join(shared, "main.liquid"), "{% include target %}")
    write(path.join(shared, "part.liquid"), "part")
    write(path.join(shared, "plain.txt"), "plain")
    const outside = path.join(root, "nowhere.liquid")
    const dangling = path.join(shared, "junk.liquid"), notDirectory = path.join(shared, "nested.liquid")
    fs.symlinkSync(outside, dangling)
    fs.symlinkSync(path.join(shared, "plain.txt", "x"), notDirectory)
    const read = fs.readFileSync
    const reads: string[] = []
    vi.spyOn(fs, "readFileSync").mockImplementation(((...args: Parameters<typeof read>) => { reads.push(String(args[0])); return read(...args) }) as typeof read)
    const captured = capturePromptSources(shared, { requests: [{ name: "main" }] })
    expect(captured).toMatchObject({ scope: "namespace", complete: false })
    expect(captured.absentFiles).toEqual(expect.arrayContaining([dangling, notDirectory]))
    expect(captured.files.has(dangling)).toBe(false)
    expect(reads.filter((file) => !file.startsWith(shared))).toEqual([])
    // The capture serves the absence it recorded, even once the link resolves.
    write(outside, "appeared later")
    const engine = createPromptEngine(captured)
    expect(await engine.renderText("main", { target: "part" })).toBe("part")
    await expect(engine.renderText("main", { target: "junk" })).rejects.toThrow()
  })

  it("keeps a selected prompt that is only a dangling entry missing, and propagates other errors on that entry", async () => {
    write(path.join(shared, "dyn.liquid"), "{% include target %}")
    fs.symlinkSync(path.join(root, "nowhere.liquid"), path.join(shared, "main.liquid"))
    const captured = capturePromptSources(shared, { requests: [{ name: "dyn" }, { name: "main" }] })
    expect(captured.scope).toBe("namespace")
    expect(captured.requests.find((request) => request.name === "main")?.resolved).toBeNull()
    await expect(createPromptEngine(captured).renderText("main", {})).rejects.toThrow()

    const dangling = path.join(shared, "main.liquid"), stat = fs.statSync
    vi.spyOn(fs, "statSync").mockImplementation(((...args: Parameters<typeof stat>) => {
      if (String(args[0]) === dangling) throw Object.assign(new Error("denied entry"), { code: "EACCES" })
      return stat(...args)
    }) as typeof stat)
    expect(() => capturePromptSources(shared, { requests: [{ name: "dyn" }] })).toThrow("denied entry")
  })
})

it("retains the legacy fingerprint treatment of layout and extension-bearing includes", () => {
  write(path.join(shared, "main.liquid"), "{% layout 'shell' %}body")
  write(path.join(shared, "shell.liquid"), "first")
  const engine = createPromptEngine(shared)
  const before = engine.fingerprint("main")
  write(path.join(shared, "shell.liquid"), "second")
  expect(engine.fingerprint("main")).toBe(before)
  write(path.join(shared, "main.liquid"), "{% include 'part.html' %}")
  write(path.join(shared, "part.html"), "html")
  expect(() => engine.fingerprint("main")).toThrow("Prompt partial not found: part.html")
})

it("refuses non-regular sources before reading them", () => {
  const main = path.join(shared, "main.liquid")
  write(main, "content")
  const stat = fs.statSync
  vi.spyOn(fs, "statSync").mockImplementation(((...args: Parameters<typeof stat>) => {
    if (String(args[0]) === main) return { isFile: () => false }
    return stat(...args)
  }) as typeof stat)
  const read = vi.spyOn(fs, "readFileSync")
  expect(() => capturePromptSources(shared, { requests: [{ name: "main" }] })).toThrow("not a regular file")
  expect(read).not.toHaveBeenCalledWith(main, "utf-8")
})

it.each(["{%include'part'%}", "{% liquid\ninclude'part'\n%}"])("captures compact tag syntax %s", async source => {
  write(path.join(shared, "main.liquid"), source)
  write(path.join(shared, "part.liquid"), "part")
  const captured = capturePromptSources(shared, { requests: [{ name: "main" }] })
  expect(await createPromptEngine(captured).renderText("main", {})).toBe(await createPromptEngine(shared).renderText("main", {}))
  expect(captured.files.has(path.join(shared, "part.liquid"))).toBe(true)
})

it("matches resolved prompt-directory precedence for relative entry includes", async () => {
  write(path.join(shared, "main.liquid"), "{% include './part' %}")
  write(path.join(shared, "part.liquid"), "shared")
  write(path.join(book, "part.liquid"), "book")
  const captured = capturePromptSources([book, shared], { requests: [{ name: "main" }] })
  expect(await createPromptEngine([book, shared]).renderText("main", {})).toBe("shared")
  expect(await createPromptEngine(captured).renderText("main", {})).toBe("shared")
})

it.each([true, false])("ignores uninstalled flat overrides for entry resolution (closure=%s)", async closure => {
  write(path.join(shared, "main.liquid"), "shared")
  fs.mkdirSync(book, { recursive: true })
  const sourceOverrides = { [path.join(book, "main.liquid")]: "prospective" }
  const captured = capturePromptSources([book, shared], { sourceOverrides, ...(closure ? { requests: [{ name: "main" }] } : {}) })
  expect(await createPromptEngine([book, shared], { sourceOverrides }).renderText("main", {})).toBe("shared")
  expect(await createPromptEngine(captured).renderText("main", {})).toBe("shared")
})

it("keeps current-version pointer overrides out of disk and capture selection", async () => {
  saveVersion("main", "one", "one")
  saveVersion("main", "two", "two", false)
  const sourceOverrides = { [path.join(book, ".versions", "main", ".current")]: "two.liquid" }
  const captured = capturePromptSources(book, { sourceOverrides, requests: [{ name: "main" }] })
  expect(await createPromptEngine(book, { sourceOverrides }).renderText("main", {})).toBe("one")
  expect(await createPromptEngine(captured).renderText("main", {})).toBe("one")
})

it("ignores extensionless metadata in namespace digests", () => {
  write(path.join(shared, "main.liquid"), "main")
  const before = capturePromptSources(shared).digest
  write(path.join(shared, ".DS_Store"), "metadata")
  expect(capturePromptSources(shared).digest).toBe(before)
})

it("fails closed for dynamic inactive-version targets without reading history", async () => {
  saveVersion("main", "old", "history", false)
  saveVersion("main", "new", "{% include target %}")
  const captured = capturePromptSources(book, { requests: [{ name: "main" }] })
  expect(captured.complete).toBe(false)
  expect(captured.files.has(path.join(book, ".versions", "main", "old.liquid"))).toBe(false)
  await expect(createPromptEngine(captured).renderText("main", { target: "old" })).rejects.toThrow()
})


it("accepts only factory-issued capture handles", () => {
  const capture = capturePromptSources(shared)
  expect(isCapturedLiquidSources(capture)).toBe(true)
  expect(isCapturedLiquidSources({ ...capture })).toBe(false)
})

it("refuses directory cycles reached through literal closure references", () => {
  write(path.join(shared, "main.liquid"), "{% include './cycle/main' %}")
  fs.symlinkSync(shared, path.join(shared, "cycle"), "dir")
  expect(() => capturePromptSources(shared, { requests: [{ name: "main" }] })).toThrow("directory cycle")
})

it("captures a known namespace target from its earlier version sibling", async () => {
  saveVersion("main", "old", "history", false)
  saveVersion("main", "new", "{% include target %}")
  write(path.join(shared, "old.liquid"), "wrong shared target")
  const sources = capturePromptSources([book, shared], { requests: [{ name: "main" }] })
  expect(await createPromptEngine([book, shared]).renderText("main", { target: "old" })).toBe("history")
  expect(await createPromptEngine(sources).renderText("main", { target: "old" })).toBe("history")
})

it("refuses an unobserved model instead of falling back to captured base", async () => {
  write(path.join(shared, "main.liquid"), "base")
  write(path.join(shared, MODEL_FOLDER, "main.liquid"), "variant")
  const sources = capturePromptSources(shared, { requests: [{ name: "main" }] })
  await expect(createPromptEngine(sources).renderText("main", {}, { modelId: MODEL })).rejects.toThrow("lookup was not captured")
})

it("retains a selected pointer observed before it is removed during capture", async () => {
  saveVersion("main", "one", "selected")
  const dir = path.join(book, ".versions", "main")
  const pointer = path.join(dir, ".current")
  const read = fs.readFileSync
  vi.spyOn(fs, "readFileSync").mockImplementation(((...args: Parameters<typeof read>) => {
    const value = read(...args)
    if (String(args[0]) === pointer) fs.unlinkSync(pointer)
    return value
  }) as typeof read)
  const sources = capturePromptSources(book, { requests: [{ name: "main" }] })
  expect(sources.selectedVersions.get(dir)).toBe(path.join(dir, "one.liquid"))
  expect(await createPromptEngine(sources).renderText("main", {})).toBe("selected")
})

it("uses captured base-model semantics and rejects conflicting options", async () => {
  write(path.join(shared, "main.liquid"), "base")
  write(path.join(shared, MODEL_FOLDER, "main.liquid"), "variant")
  const sources = capturePromptSources(shared, { basePromptModelId: MODEL, requests: [{ name: "main", modelId: MODEL }] })
  expect(await createPromptEngine(sources).renderText("main", {}, { modelId: MODEL })).toBe("base")
  expect(() => createPromptEngine(sources, { basePromptModelId: "different" })).toThrow("conflict")
  expect(() => createPromptEngine(sources, { sourceOverrides: {} })).toThrow("conflict")
})

it.each([false, true])("keeps uninstalled overrides usable by includes regardless of request order (%s)", async includeFirst => {
  write(path.join(shared, "main.liquid"), "shared")
  write(path.join(book, "caller.liquid"), "{% include 'main' %}")
  const sourceOverrides = { [path.join(book, "main.liquid")]: "override" }
  const requests = [{ name: "main" }, { name: "caller" }]
  if (includeFirst) requests.reverse()
  const sources = capturePromptSources([book, shared], { sourceOverrides, requests })
  const captured = createPromptEngine(sources)
  expect(await captured.renderText("main", {})).toBe("shared")
  expect(await captured.renderText("caller", {})).toBe(await createPromptEngine([book, shared], { sourceOverrides }).renderText("caller", {}))
  expect(await captured.renderText("caller", {})).toBe("override")
})

describe("capture path errors versus absence", () => {
  it.each(["EACCES", "EPERM", "EIO"])("propagates %s on a version directory instead of selecting a shared shadow", code => {
    saveVersion("main", "one", "book-selected")
    write(path.join(shared, "main.liquid"), "shared-shadow")
    const dir = path.join(book, ".versions", "main")
    const stat = fs.statSync
    const error = Object.assign(new Error(`directory failure: ${code}`), { code })
    vi.spyOn(fs, "statSync").mockImplementation(((...args: Parameters<typeof stat>) => {
      if (String(args[0]) === dir) throw error
      return stat(...args)
    }) as typeof stat)
    const read = vi.spyOn(fs, "readFileSync")
    expect(() => capturePromptSources([book, shared], { requests: [{ name: "main" }] })).toThrow(error)
    expect(read).not.toHaveBeenCalledWith(path.join(shared, "main.liquid"), "utf-8")
  })

  it.each(["ENOENT", "ENOTDIR"])("allows genuine %s absence to select the shared prompt", async code => {
    fs.mkdirSync(book, { recursive: true })
    if (code === "ENOTDIR") write(path.join(book, ".versions"), "not a directory")
    write(path.join(shared, "main.liquid"), "shared")
    const dir = path.join(book, ".versions", "main")
    expect(() => fs.statSync(dir)).toThrow(expect.objectContaining({ code }))
    const captured = capturePromptSources([book, shared], { requests: [{ name: "main" }] })
    expect(captured.absentDirectories).toContain(dir)
    expect(await createPromptEngine(captured).renderText("main", {})).toBe("shared")
  })

  it.each(["root", "pointer", "selected", "finite-target"])("propagates namespace errors at the %s probe", target => {
    saveVersion("main", "one", "book")
    write(path.join(shared, "main.liquid"), "shared")
    write(path.join(shared, "part.liquid"), "shared-part")
    const dir = path.join(book, ".versions", "main")
    const file = target === "root" ? book : path.join(dir, target === "pointer" ? ".current" : target === "selected" ? "one.liquid" : "part.liquid")
    const stat = fs.statSync
    const error = Object.assign(new Error("unreadable namespace candidate"), { code: "EACCES" })
    vi.spyOn(fs, "statSync").mockImplementation(((...args: Parameters<typeof stat>) => {
      if (String(args[0]) === file) throw error
      return stat(...args)
    }) as typeof stat)
    expect(() => capturePromptSources([book, shared])).toThrow(error)
  })

  it("reuses a recorded directory observation after its first selected source read", async () => {
    saveVersion("main", "one", "selected")
    const dir = path.join(book, ".versions", "main")
    const selected = path.join(dir, "one.liquid")
    const stat = fs.statSync, read = fs.readFileSync
    let denyDirectory = false
    vi.spyOn(fs, "statSync").mockImplementation(((...args: Parameters<typeof stat>) => {
      if (denyDirectory && String(args[0]) === dir) throw Object.assign(new Error("later denial"), { code: "EACCES" })
      return stat(...args)
    }) as typeof stat)
    vi.spyOn(fs, "readFileSync").mockImplementation(((...args: Parameters<typeof read>) => {
      const result = read(...args)
      if (String(args[0]) === selected) denyDirectory = true
      return result
    }) as typeof read)
    const captured = capturePromptSources([book, shared], { requests: [{ name: "main" }, { name: "main", modelId: MODEL }] })
    expect(await createPromptEngine(captured).renderText("main", {}, { modelId: MODEL })).toBe("selected")
  })
})

// Root can bypass POSIX permissions, and chmod does not model Windows ACLs.
it.skipIf(process.platform === "win32" || process.getuid?.() === 0)("propagates real permission denial instead of capturing the shared shadow", () => {
  saveVersion("main", "one", "book-selected")
  write(path.join(shared, "main.liquid"), "shared-shadow")
  const versions = path.join(book, ".versions")
  fs.chmodSync(versions, 0)
  try {
    expect(() => fs.statSync(path.join(versions, "main"))).toThrow(expect.objectContaining({ code: "EACCES" }))
    expect(() => capturePromptSources([book, shared], { requests: [{ name: "main" }] })).toThrow(expect.objectContaining({ code: "EACCES" }))
  } finally { fs.chmodSync(versions, 0o700) }
})

it("reuses an observed directory absence instead of probing it again", async () => {
  fs.mkdirSync(book, { recursive: true })
  const sharedFile = path.join(shared, "main.liquid")
  write(sharedFile, "shared")
  const dir = path.join(book, ".versions", "main")
  const stat = fs.statSync, read = fs.readFileSync
  let denyDirectory = false
  vi.spyOn(fs, "statSync").mockImplementation(((...args: Parameters<typeof stat>) => {
    if (denyDirectory && String(args[0]) === dir) throw Object.assign(new Error("later denial"), { code: "EACCES" })
    return stat(...args)
  }) as typeof stat)
  vi.spyOn(fs, "readFileSync").mockImplementation(((...args: Parameters<typeof read>) => {
    const result = read(...args)
    if (String(args[0]) === sharedFile) denyDirectory = true
    return result
  }) as typeof read)
  const captured = capturePromptSources([book, shared], { requests: [{ name: "main" }, { name: "main", modelId: MODEL }] })
  expect(captured.absentDirectories).toContain(dir)
  expect(await createPromptEngine(captured).renderText("main", {}, { modelId: MODEL })).toBe("shared")
})

it("captures relative includes beside a nested model partial", async () => {
  write(path.join(shared, MODEL_FOLDER, "main.liquid"), "{% include 'nested/outer' %}")
  write(path.join(shared, MODEL_FOLDER, "nested/outer.liquid"), "{% include './partial' %}")
  write(path.join(shared, MODEL_FOLDER, "nested/partial.liquid"), "beside")
  write(path.join(shared, MODEL_FOLDER, "partial.liquid"), "wrong-root")
  const options = { modelId: MODEL }
  const capture = capturePromptSources(shared, { requests: [{ name: "main", ...options }] })
  expect(await createPromptEngine(shared).renderText("main", {}, options)).toBe("beside")
  expect(capture.files.get(path.join(shared, MODEL_FOLDER, "nested/partial.liquid"))).toBe("beside")
  expect(await createPromptEngine(capture).renderText("main", {}, options)).toBe("beside")
})

it("records a missing pointer target before namespace latest-file fallback", async () => {
  saveVersion("main", "one", "latest")
  write(path.join(book, ".versions/main/.current"), "missing.liquid")
  const capture = capturePromptSources(book)
  expect(capture.absentFiles).toContain(path.join(book, ".versions/main/missing.liquid"))
  expect(await createPromptEngine(capture).renderText("main", {})).toBe("latest")
  expect(await createPromptEngine(capture).renderText("main", {})).toBe(await createPromptEngine(book).renderText("main", {}))
})

it("binds requested identities even when namespace source bytes are identical", () => {
  write(path.join(shared, "one.liquid"), "{% include target %}")
  write(path.join(shared, "two.liquid"), "{% include target %}")
  const one = capturePromptSources(shared, { requests: [{ name: "one" }] })
  const two = capturePromptSources(shared, { requests: [{ name: "two" }] })
  expect(capturedSourceEntries(one)).toEqual(capturedSourceEntries(two))
  expect(one.digest).not.toBe(two.digest)
})

it("binds flat override installation when namespace bytes stay equal", () => {
  fs.mkdirSync(book, { recursive: true })
  write(path.join(shared, "main.liquid"), "shared")
  const file = path.join(book, "main.liquid")
  const sourceOverrides = { [file]: "override" }
  const absent = capturePromptSources([book, shared], { sourceOverrides })
  write(file, "override")
  const installed = capturePromptSources([book, shared], { sourceOverrides })
  expect(capturedSourceEntries(absent)).toEqual(capturedSourceEntries(installed))
  expect(absent.requests).toEqual(installed.requests)
  expect(absent.digest).not.toBe(installed.digest)
  expect(createPromptEngine(absent).resolvePrompt("main").filePath).toBe(path.join(shared, "main.liquid"))
  expect(createPromptEngine(installed).resolvePrompt("main").filePath).toBe(file)
})

it("reports an existing outside-root literal include as missing without reading it", () => {
  const prompts = path.join(root, "nested", "prompts")
  const outside = path.join(root, "outside.liquid")
  write(path.join(prompts, "main.liquid"), "{% include '../../outside' %}")
  write(outside, "outside-sentinel")
  const read = vi.spyOn(fs, "readFileSync")
  const capture = capturePromptSources(prompts, { requests: [{ name: "main" }] })
  expect(capture.requests[0].missing).toEqual(["../../outside"])
  expect(capturedSourceEntries(capture)).toEqual([["0:main.liquid", "{% include '../../outside' %}"]])
  expect(capture.absentFiles).not.toContain(outside)
  expect(read.mock.calls.some(([file]) => String(file) === path.join(prompts, "main.liquid"))).toBe(true)
  expect(read.mock.calls.some(([file]) => String(file) === outside)).toBe(false)
})

describe("renderText trimSource", () => {
  const roots = () => [book, shared]
  it("trims only the selected source before parsing; the default render, included files and the capture are unchanged", async () => {
    write(path.join(shared, "part.liquid"), "  P  \n")
    saveVersion("lead", "v1", '\n  A {% include "part" %} {{ v }}  \n')
    const captured = capturePromptSources(roots(), { requests: [{ name: "lead" }] })
    const before = { digest: captured.digest, entries: capturedSourceEntries(captured) }
    const engine = createPromptEngine(captured)
    const disk = createPromptEngine(roots())
    // Default: unchanged, and identical to the disk engine.
    expect(await engine.renderText("lead", { v: "x" })).toBe("\n  A   P  \n x  \n")
    expect(await engine.renderText("lead", { v: "x" })).toBe(await disk.renderText("lead", { v: "x" }))
    expect(await engine.renderText("lead", { v: "x" }, { trimSource: false })).toBe("\n  A   P  \n x  \n")
    // trimSource: only the selected file's own edges; the include and variables keep their whitespace.
    expect(await engine.renderText("lead", { v: "  x  " }, { trimSource: true })).toBe("A   P  \n   x  ")
    expect({ digest: captured.digest, entries: capturedSourceEntries(captured) }).toEqual(before)
    // An edit after capture does not reach the admitted engine, trimmed or not.
    saveVersion("lead", "v2", "EDITED {{ v }}")
    write(path.join(shared, "part.liquid"), "EDITED PART")
    expect(await engine.renderText("lead", { v: "x" }, { trimSource: true })).toBe("A   P  \n x")
    expect(await disk.renderText("lead", { v: "x" }, { trimSource: true })).toBe("EDITED x")
  })

  it.each([
    ["a BOM before a leading whitespace-control tag", "﻿  {%- if s %}S={{ s }}{% endif %} {{ v }}\n"],
    ["literal -%} text at the end", "Draw {{ v }} -%}\n"],
    ["literal -}} text at the end", "Draw {{ v }} -}}\n"],
  ])("renders trim-then-parse exactly: %s", async (_case, source) => {
    write(path.join(shared, "edge.liquid"), source)
    const engine = createPromptEngine(capturePromptSources(roots(), { requests: [{ name: "edge", modelId: MODEL }] }))
    const context = { v: " a kite ", s: "ink" }
    expect(await engine.renderText("edge", context, { modelId: MODEL, trimSource: true })).toBe(await renderLiquidTemplate(source.trim(), context))
  })
})
