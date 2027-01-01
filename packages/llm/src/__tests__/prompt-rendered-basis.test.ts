/**
 * SPEC-0011 C (#1367): the content basis of what one render of a prompt reads,
 * from an operation's prepared context capture (no filesystem access) and from
 * the current roots (current logical resolution, synchronous).
 */
import { createHash } from "node:crypto"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { capturePromptContexts, capturePromptSources, createPromptEngine, renderedPromptContentBasis } from "../prompt.js"

const NAME = "image_translation"
const ENTRY = 'Translate. {% assign part = "image_partial" %}{% include part %}'
const sha = (sources: string[]) => createHash("sha256").update(JSON.stringify(sources)).digest("hex")
let root: string, book: string, shared: string
const write = (file: string, text: string) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text) }
const roots = () => [book, shared]
beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "rendered-basis-")))
  book = path.join(root, "book", "prompts"); shared = path.join(root, "prompts")
  fs.mkdirSync(book, { recursive: true })
  write(path.join(shared, `${NAME}.liquid`), ENTRY)
  write(path.join(shared, "image_partial.liquid"), "PARTIAL v1")
})
afterEach(() => { vi.restoreAllMocks(); fs.rmSync(root, { recursive: true, force: true }) })

const FS_OPS = ["existsSync", "statSync", "lstatSync", "readFileSync", "readdirSync", "realpathSync", "openSync", "readSync", "accessSync"] as const
function countFs<T>(run: () => T): { result: T | Error; ops: Record<string, number>; total: number } {
  const ops: Record<string, number> = {}
  const spies = FS_OPS.map(name => {
    const original = fs[name] as (...args: unknown[]) => unknown
    return vi.spyOn(fs, name).mockImplementation(((...args: unknown[]) => { ops[name] = (ops[name] ?? 0) + 1; return original(...args) }) as never)
  })
  let result: T | Error
  try { result = run() } catch (error) { result = error as Error } finally { for (const spy of spies) spy.mockRestore() }
  return { result, ops, total: Object.values(ops).reduce((a, b) => a + b, 0) }
}
const admit = (contexts: Record<string, unknown>[] = [{}]) =>
  capturePromptContexts(roots(), { requests: [{ name: NAME }], evaluations: contexts.map(context => ({ name: NAME, context })) })

it("hashes the contents the render reads, in first-read order, without paths", () => {
  expect(renderedPromptContentBasis(roots(), NAME, {})).toBe(sha([ENTRY, "PARTIAL v1"]))
})

it("admission: the prepared capture's basis needs no filesystem access and keeps the admitted bytes after disk edits", async () => {
  const captured = await admit()
  const admitted = renderedPromptContentBasis(captured, NAME, {})
  expect(admitted).toBe(renderedPromptContentBasis(roots(), NAME, {}))
  write(path.join(shared, "image_partial.liquid"), "PARTIAL v3")
  const held = countFs(() => renderedPromptContentBasis(captured, NAME, {}))
  expect(held.result).toBe(admitted)
  expect(held.total).toBe(0)
  expect(await createPromptEngine(captured).renderText(NAME, {})).toBe("Translate. PARTIAL v1")
  // Current logical resolution sees the edit.
  expect(renderedPromptContentBasis(roots(), NAME, {})).not.toBe(admitted)
})

it("same bytes through another version or root selection keep the basis; changed bytes or targets do not", () => {
  const admitted = renderedPromptContentBasis(roots(), NAME, {})
  // The same entry bytes saved as a selected version.
  write(path.join(shared, ".versions", NAME, "20261231T000000000Z.liquid"), ENTRY)
  write(path.join(shared, ".versions", NAME, ".current"), "20261231T000000000Z.liquid")
  expect(renderedPromptContentBasis(roots(), NAME, {})).toBe(admitted)
  // A book copy of the partial with the same bytes shadows the shared one.
  write(path.join(book, "image_partial.liquid"), "PARTIAL v1")
  expect(renderedPromptContentBasis(roots(), NAME, {})).toBe(admitted)
  // Different bytes in the logically effective include.
  write(path.join(book, "image_partial.liquid"), "BOOK PARTIAL")
  expect(renderedPromptContentBasis(roots(), NAME, {})).toBe(sha([ENTRY, "BOOK PARTIAL"]))
  // The entry now includes a different target.
  write(path.join(shared, "other_partial.liquid"), "PARTIAL v1")
  write(path.join(shared, ".versions", NAME, "20261231T000000001Z.liquid"), ENTRY.replace('"image_partial"', '"other_partial"'))
  write(path.join(shared, ".versions", NAME, ".current"), "20261231T000000001Z.liquid")
  expect(renderedPromptContentBasis(roots(), NAME, {})).toBe(sha([ENTRY.replace('"image_partial"', '"other_partial"'), "PARTIAL v1"]))
})

it("a repeated include contributes once; two names with the same bytes contribute twice (as the static fingerprint)", () => {
  write(path.join(shared, "twin.liquid"), "PARTIAL v1")
  write(path.join(shared, `${NAME}.liquid`), '{% assign a = "image_partial" %}{% include a %}{% include a %}{% assign b = "twin" %}{% include b %}')
  expect(renderedPromptContentBasis(roots(), NAME, {})).toBe(sha([fs.readFileSync(path.join(shared, `${NAME}.liquid`), "utf8"), "PARTIAL v1", "PARTIAL v1"]))
  write(path.join(shared, "static.liquid"), '{% include "image_partial" %}{% include "image_partial" %}{% include "twin" %}')
  expect(renderedPromptContentBasis(roots(), "static", {})).toBe(createPromptEngine(roots()).fingerprint("static"))
})

it("a capture source requires an exactly prepared context, even when its targets are held", async () => {
  write(path.join(shared, "a.liquid"), "A"); write(path.join(shared, "b.liquid"), "B")
  write(path.join(shared, `${NAME}.liquid`), "{% include part %}")
  const captured = await admit([{ part: "a" }, { part: "b" }])
  const reads = countFs(() => [renderedPromptContentBasis(captured, NAME, { part: "a" }), renderedPromptContentBasis(captured, NAME, { part: "b" })])
  expect(reads.result).toEqual([sha(["{% include part %}", "A"]), sha(["{% include part %}", "B"])])
  expect(reads.total).toBe(0)
  // "a" is held (another evaluation read it), but this context was never prepared.
  expect(() => renderedPromptContentBasis(captured, NAME, { part: "a", extra: 1 })).toThrow(expect.objectContaining({ code: "CONTEXT_NOT_PREPARED" }))
})

it("accepts only a factory-issued context capture or roots, with a consistent base prompt model", async () => {
  const captured = await admit()
  expect(() => renderedPromptContentBasis({ ...captured } as never, NAME, {})).toThrow(TypeError)
  expect(() => renderedPromptContentBasis(capturePromptSources(roots(), { requests: [{ name: NAME }] }) as never, NAME, {})).toThrow(TypeError)
  expect(() => renderedPromptContentBasis(captured, NAME, {}, { basePromptModelId: "openai:other" })).toThrow(TypeError)
  expect(renderedPromptContentBasis(captured, NAME, {}, { basePromptModelId: captured.basePromptModelId })).toBe(renderedPromptContentBasis(captured, NAME, {}))
})

it("renders like the asynchronous engine, including the existing containment guard", async () => {
  // A flat entry renders its own directory first; a selected version renders the book root first.
  write(path.join(book, "image_partial.liquid"), "BOOK PARTIAL")
  const flat = await createPromptEngine(roots()).renderText(NAME, {})
  expect(flat).toBe("Translate. PARTIAL v1")
  expect(renderedPromptContentBasis(roots(), NAME, {})).toBe(sha([ENTRY, "PARTIAL v1"]))
  write(path.join(shared, ".versions", NAME, "20261231T000000000Z.liquid"), ENTRY)
  write(path.join(shared, ".versions", NAME, ".current"), "20261231T000000000Z.liquid")
  const asyncText = await createPromptEngine(roots()).renderText(NAME, {})
  expect(asyncText).toBe("Translate. BOOK PARTIAL")
  expect(renderedPromptContentBasis(roots(), NAME, {})).toBe(sha([ENTRY, "BOOK PARTIAL"]))
  // A book include link that leaves the roots is skipped by the async render; so is it here.
  fs.rmSync(path.join(book, "image_partial.liquid"))
  write(path.join(root, "elsewhere.liquid"), "ELSEWHERE")
  fs.symlinkSync(path.join(root, "elsewhere.liquid"), path.join(book, "image_partial.liquid"))
  expect(await createPromptEngine(roots()).renderText(NAME, {})).toBe("Translate. PARTIAL v1")
  expect(renderedPromptContentBasis(roots(), NAME, {})).toBe(sha([ENTRY, "PARTIAL v1"]))
})

it("raises the render's own error for a target no root provides", () => {
  write(path.join(shared, `${NAME}.liquid`), '{% assign part = "absent_partial" %}{% include part %}')
  expect(() => renderedPromptContentBasis(roots(), NAME, {})).toThrow(/absent_partial/)
})

it("status read budget: complete file operations, old dynamic fallback vs basis, 0 and 300 inactive versions", () => {
  const select = () => {
    write(path.join(shared, ".versions", NAME, "20261231T000000000Z.liquid"), ENTRY)
    write(path.join(shared, ".versions", NAME, ".current"), "20261231T000000000Z.liquid")
  }
  select()
  const measure = () => ({
    old: countFs(() => createPromptEngine(roots()).fingerprint(NAME)),
    basis: countFs(() => renderedPromptContentBasis(roots(), NAME, {})),
  })
  const zero = measure()
  for (let i = 0; i < 300; i++) {
    write(path.join(shared, ".versions", NAME, `2026010${i % 10}T00000${String(i).padStart(4, "0")}Z.liquid`), `history ${i}`)
    write(path.join(shared, ".versions", "image_partial", `2026010${i % 10}T00000${String(i).padStart(4, "0")}Z.liquid`), `history ${i}`)
  }
  const many = measure()
  expect(zero.old.result).toBeInstanceOf(Error)
  expect(String(zero.old.result)).toContain("Dynamic prompt includes")
  expect(zero.basis.result).toBe(sha([ENTRY, "PARTIAL v1"]))
  expect(many.old.ops).toEqual(zero.old.ops)
  expect(many.basis.ops).toEqual(zero.basis.ops)
  expect(many.old.ops.readdirSync ?? 0).toBe(0)
  expect(many.basis.ops.readdirSync ?? 0).toBe(0)
  if (process.env.BASIS_COUNTS_OUT) fs.writeFileSync(process.env.BASIS_COUNTS_OUT, JSON.stringify({ zero: { old: zero.old.ops, basis: zero.basis.ops }, many: { old: many.old.ops, basis: many.basis.ops } }, null, 2))
  expect({ old: zero.old.ops, basis: zero.basis.ops }).toEqual(EXPECTED_COUNTS)
})

// Measured (deterministic for this fixture): see the verification note.
const EXPECTED_COUNTS = {
  // Today: resolver lookups and the entry read, then the dynamic-include refusal (the catalog's missingPrompt fallback).
  old: { existsSync: 5, readFileSync: 2 },
  // The basis: the same resolver lookups, the entry, each include candidate's containment and existence, and the include read.
  basis: { existsSync: 12, readFileSync: 3, realpathSync: 2 },
}
