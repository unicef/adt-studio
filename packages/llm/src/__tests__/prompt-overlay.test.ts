import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, expect, it } from "vitest"
import { createPromptEngine, promptNameForModel } from "../prompt.js"
const dirs: string[] = []
afterEach(() => { for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true }) })
it.each([
  [null, "global"], ["openai:gpt-6-luna", "global"],
  [null, "book"], ["openai:gpt-6-luna", "book"],
] as const)("prospective %s prompt with %s partial resolves and fingerprints exactly as its eventual immutable Save", async (modelId, partialScope) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "prompt-overlay-")); dirs.push(root)
  const global = path.join(root, "global"), book = path.join(root, "book")
  fs.mkdirSync(global); fs.mkdirSync(book)
  fs.writeFileSync(path.join(global, "render.liquid"), "old")
  fs.writeFileSync(path.join(global, "partial.liquid"), "global {{ value }}")
  const partialRoot = partialScope === "book" ? book : global
  if (partialScope === "book") fs.writeFileSync(path.join(book, "partial.liquid"), "book {{ value }}")
  const priorFiles = fs.readdirSync(book)
  const name = promptNameForModel("render", modelId)
  const draftFile = path.join(book, ".versions", name, "__draft__.liquid")
  const text = "new {% include 'partial' %}"
  const options = modelId ? { modelId } : undefined
  const prospective = createPromptEngine([book, global], { sourceOverrides: { [draftFile]: text } })
  const before = prospective.fingerprint("render", options)
  expect(await prospective.renderText("render", { value: "content" }, options)).toBe(`new ${partialScope} content`)
  expect(fs.readdirSync(book)).toEqual(priorFiles)
  expect(createPromptEngine([book, global]).fingerprint("render", options)).not.toBe(before)
  const version = path.join(book, ".versions", name)
  fs.mkdirSync(version, { recursive: true })
  fs.writeFileSync(path.join(version, "20261213T120000000Z-000.liquid"), text)
  fs.writeFileSync(path.join(version, ".current"), "20261213T120000000Z-000.liquid")
  const saved = createPromptEngine([book, global])
  expect(saved.fingerprint("render", options)).toBe(before)
  expect(await saved.renderText("render", { value: "content" }, options)).toBe(`new ${partialScope} content`)
  fs.writeFileSync(path.join(partialRoot, "partial.liquid"), "changed")
  expect(saved.fingerprint("render", options)).not.toBe(before)
})

it.each(["../outside", "escape"])("keeps async overlay includes inside roots: %s", async target => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "overlay-boundary-")); dirs.push(root)
  const prompts = path.join(root, "prompts"); fs.mkdirSync(prompts)
  fs.writeFileSync(path.join(root, "outside.liquid"), "outside")
  fs.symlinkSync(path.join(root, "outside.liquid"), path.join(prompts, "escape.liquid"))
  const main = path.join(prompts, "main.liquid")
  const source = `{% include '${target}' %}`
  fs.writeFileSync(main, source)
  await expect(createPromptEngine(prompts).renderText("main", {})).rejects.toThrow()
  await expect(createPromptEngine(prompts, { sourceOverrides: { [main]: source } }).renderText("main", {})).rejects.toThrow()
})
