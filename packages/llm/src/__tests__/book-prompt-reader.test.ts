import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { execFileSync } from "node:child_process"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { createBookPromptReader } from "../book-prompt-reader.js"
let root: string
beforeEach(() => { root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "book-reader-"))) })
afterEach(() => { vi.restoreAllMocks(); fs.rmSync(root, { recursive: true, force: true }) })
it("pins first bytes and absences without repeat input reads", () => {
  const file = path.join(root, "old.liquid"), absent = path.join(root, "missing.liquid")
  fs.writeFileSync(file, "first")
  const reader = createBookPromptReader({ canonicalBookDir: root, assertActive() {} })
  expect(reader.file(file)).toBe("first"); expect(reader.file(absent)).toBeNull()
  fs.writeFileSync(file, "second"); fs.writeFileSync(absent, "new")
  const read = vi.spyOn(fs, "readFileSync")
  expect(reader.file(file)).toBe("first"); expect(reader.file(absent)).toBeNull(); expect(read).not.toHaveBeenCalled()
})
it("requires active original authority even for already held bytes", () => {
  let active = true
  const reader = createBookPromptReader({ canonicalBookDir: root, assertActive() { if (!active) throw new Error("expired") } })
  const file = path.join(root, "a"); fs.writeFileSync(file, "a"); reader.file(file)
  active = false; expect(() => reader.file(file)).toThrow("expired")
  reader.dispose(); expect(() => reader.file(file)).toThrow("disposed")
})
it("refuses outside roots, symlink escapes and unseen listings without enumerating", () => {
  const reader = createBookPromptReader({ canonicalBookDir: root, assertActive() {} })
  fs.symlinkSync(path.dirname(root), path.join(root, "escape"))
  const list = vi.spyOn(fs, "readdirSync")
  for (const target of [path.join(root, "..", "outside"), path.join(root, "escape", "missing")]) expect(() => reader.file(target)).toThrow(expect.objectContaining({ code: "CAPTURE_MISS" }))
  expect(() => reader.listVersions(root)).toThrow(expect.objectContaining({ code: "CAPTURE_MISS" }))
  expect(list).not.toHaveBeenCalled()
})
it("detects a changed file during reading and retains the failure", () => {
  const file = path.join(root, "a"); fs.writeFileSync(file, "a")
  const reader = createBookPromptReader({ canonicalBookDir: root, assertActive() {} })
  const real = fs.readFileSync
  vi.spyOn(fs, "readFileSync").mockImplementation(((...args: Parameters<typeof fs.readFileSync>) => {
    const value = Reflect.apply(real, fs, args); fs.writeFileSync(file, "changed-longer"); return value
  }) as typeof fs.readFileSync)
  expect(() => reader.file(file)).toThrow(expect.objectContaining({ code: "CONTEXT_INPUT_CHANGED" }))
  vi.restoreAllMocks()
  expect(() => reader.file(file)).toThrow(expect.objectContaining({ code: "CONTEXT_INPUT_CHANGED" }))
})
it("supports nested contained symlinks and holds missing directory facts", () => {
  fs.mkdirSync(path.join(root, "nested")); fs.writeFileSync(path.join(root, "nested", "a"), "nested")
  fs.symlinkSync(path.join(root, "nested"), path.join(root, "alias"))
  const reader = createBookPromptReader({ canonicalBookDir: root, assertActive() {} })
  expect(reader.file(path.join(root, "alias", "a"))).toBe("nested")
  const missing = path.join(root, "new"); expect(reader.directory(missing)).toBe(false)
  fs.mkdirSync(missing); expect(reader.directory(missing)).toBe(false)
})

it("rejects noncanonical roots and non-normalized targets before input access", () => {
  const scope = { canonicalBookDir: `${root}/`, assertActive() {} }
  expect(() => createBookPromptReader(scope)).toThrow(expect.objectContaining({ code: "CAPTURE_MISS" }))
  const reader = createBookPromptReader({ ...scope, canonicalBookDir: root })
  const target = `${root}/escape/../secret`
  const open = vi.spyOn(fs, "openSync")
  expect(() => reader.file(target)).toThrow(expect.objectContaining({ code: "CAPTURE_MISS" }))
  expect(() => reader.directory(target)).toThrow(expect.objectContaining({ code: "CAPTURE_MISS" }))
  expect(open).not.toHaveBeenCalled()
})
it.skipIf(process.platform === "win32")("refuses dangling symlinks and symlink roots", () => {
  const link = path.join(root, "dangling")
  fs.symlinkSync(path.join(path.dirname(root), "missing-outside-target"), link)
  const reader = createBookPromptReader({ canonicalBookDir: root, assertActive() {} })
  expect(() => reader.file(link)).toThrow(expect.objectContaining({ code: "CAPTURE_MISS" }))
  expect(() => reader.directory(link)).toThrow(expect.objectContaining({ code: "CAPTURE_MISS" }))
  const alias = path.join(root, "root-alias"); fs.symlinkSync(root, alias)
  expect(() => createBookPromptReader({ canonicalBookDir: alias, assertActive() {} })).toThrow(expect.objectContaining({ code: "CAPTURE_MISS" }))
})
it.skipIf(process.platform === "win32")("opens FIFO nonblocking and rejects nonregular input", () => {
  const fifo = path.join(root, "fifo"); execFileSync("mkfifo", [fifo])
  const real = fs.openSync
  vi.spyOn(fs, "openSync").mockImplementation(((target, flags, ...args) => {
    // Guard the regression itself against blocking the test process.
    expect(typeof flags === "number" && (flags & fs.constants.O_NONBLOCK) !== 0).toBe(true)
    return Reflect.apply(real, fs, [target, flags, ...args])
  }) as typeof fs.openSync)
  const reader = createBookPromptReader({ canonicalBookDir: root, assertActive() {} })
  expect(() => reader.file(fifo)).toThrow(expect.objectContaining({ code: "CAPTURE_MISS" }))
  expect(reader.directory(root)).toBe(true)
  expect(() => reader.file(root)).toThrow(expect.objectContaining({ code: "CAPTURE_MISS" }))
})
it("ignores unrelated directory entry metadata changes during a read", () => {
  const file = path.join(root, "a"); fs.writeFileSync(file, "held")
  const real = fs.readFileSync
  vi.spyOn(fs, "readFileSync").mockImplementation(((...args: Parameters<typeof fs.readFileSync>) => {
    const value = Reflect.apply(real, fs, args); fs.writeFileSync(path.join(root, "journal"), "new"); return value
  }) as typeof fs.readFileSync)
  expect(createBookPromptReader({ canonicalBookDir: root, assertActive() {} }).file(file)).toBe("held")
})
it("does not cache authority failure after I/O as an input fact", () => {
  const file = path.join(root, "a"); fs.writeFileSync(file, "first")
  let calls = 0, fail = true
  const reader = createBookPromptReader({ canonicalBookDir: root, assertActive() { if (++calls === 2 && fail) throw new Error("expired-after-read") } })
  calls = 0
  expect(() => reader.file(file)).toThrow("expired-after-read")
  fail = false; fs.writeFileSync(file, "second")
  expect(reader.file(file)).toBe("second")
})
it("keeps absent ancestor facts consistent across kinds and later descendants", () => {
  const dir = path.join(root, "later"), file = path.join(dir, "a")
  const reader = createBookPromptReader({ canonicalBookDir: root, assertActive() {} })
  expect(reader.directory(dir)).toBe(false)
  fs.mkdirSync(dir); fs.writeFileSync(file, "new")
  expect(reader.file(file)).toBeNull(); expect(reader.directory(dir)).toBe(false)
  const second = createBookPromptReader({ canonicalBookDir: root, assertActive() {} })
  expect(second.file(file)).toBe("new")
  expect(second.directory(file)).toBe(false)
})
it.skipIf(process.platform === "win32")("shares first canonical bytes through contained aliases", () => {
  const dir = path.join(root, "nested"); fs.mkdirSync(dir)
  const file = path.join(dir, "a"); fs.writeFileSync(file, "first")
  fs.symlinkSync(dir, path.join(root, "alias"))
  const reader = createBookPromptReader({ canonicalBookDir: root, assertActive() {} })
  expect(reader.file(path.join(root, "alias", "a"))).toBe("first")
  fs.writeFileSync(file, "second")
  expect(reader.file(file)).toBe("first")
})
it("refuses ancestor replacement after a held successful descendant", () => {
  const dir = path.join(root, "dir"); fs.mkdirSync(dir); fs.writeFileSync(path.join(dir, "a"), "a")
  const reader = createBookPromptReader({ canonicalBookDir: root, assertActive() {} })
  expect(reader.file(path.join(dir, "a"))).toBe("a")
  fs.renameSync(dir, path.join(root, "old")); fs.mkdirSync(dir); fs.writeFileSync(path.join(dir, "b"), "b")
  expect(() => reader.file(path.join(dir, "b"))).toThrow(expect.objectContaining({ code: "CONTEXT_INPUT_CHANGED" }))
})

it("does not read root metadata under expired authority", () => {
  const stat = vi.spyOn(fs, "statSync"), realpath = vi.spyOn(fs, "realpathSync")
  expect(() => createBookPromptReader({ canonicalBookDir: root, assertActive() { throw new Error("expired") } })).toThrow("expired")
  expect(stat).not.toHaveBeenCalled(); expect(realpath).not.toHaveBeenCalled()
})
it("refuses a changed file first observed through a directory check", () => {
  const file = path.join(root, "a"); fs.writeFileSync(file, "first")
  const reader = createBookPromptReader({ canonicalBookDir: root, assertActive() {} })
  expect(reader.directory(file)).toBe(false)
  fs.writeFileSync(file, "changed-longer")
  const read = vi.spyOn(fs, "readFileSync")
  expect(() => reader.file(file)).toThrow(expect.objectContaining({ code: "CONTEXT_INPUT_CHANGED" }))
  expect(read).not.toHaveBeenCalled()
})
it.skipIf(process.platform === "win32")("cannot revive an absent ancestor through a canonical spelling", () => {
  const dir = path.join(root, "nested"); fs.mkdirSync(dir); fs.symlinkSync(dir, path.join(root, "alias"))
  const reader = createBookPromptReader({ canonicalBookDir: root, assertActive() {} })
  expect(reader.directory(path.join(root, "alias", "missing"))).toBe(false)
  fs.mkdirSync(path.join(dir, "missing")); fs.writeFileSync(path.join(dir, "missing", "a"), "new")
  expect(reader.file(path.join(dir, "missing", "a"))).toBeNull()
})
