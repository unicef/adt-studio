import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { capturePromptContexts, createContextBoundPromptEngine } from "../prompt.js"
let root: string
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "context-bound-engine-"))
  fs.writeFileSync(path.join(root, "main.liquid"), "{% chat role: \"system\" %}{% include selected %} {{ instruction }}{% endchat %}")
  fs.writeFileSync(path.join(root, "part.liquid"), "Held content")
})
afterEach(() => { vi.restoreAllMocks(); fs.rmSync(root, { recursive: true, force: true }) })
const prepare = () => capturePromptContexts(root, {
  requests: [{ name: "main" }],
  evaluations: [{ name: "main", context: { selected: "part", instruction: "original" } }],
})
it("requires the exact prepared context even when all selected paths were captured", async () => {
  const engine = createContextBoundPromptEngine(await prepare())
  await expect(engine.renderPrompt("main", { selected: "part", instruction: "changed" })).rejects.toMatchObject({ code: "CONTEXT_NOT_PREPARED" })
  expect(await engine.renderPrompt("main", { selected: "part", instruction: "original" })).toEqual([{ role: "system", content: "Held content original" }])
})
it("snapshots the verified execution context before async Liquid rendering", async () => {
  const engine = createContextBoundPromptEngine(await prepare())
  const context = { selected: "part", instruction: "original" }
  const result = engine.renderPrompt("main", context)
  context.instruction = "changed after invocation"
  expect(await result).toEqual([{ role: "system", content: "Held content original" }])
})
it("keeps source bytes frozen after preparation", async () => {
  const engine = createContextBoundPromptEngine(await prepare())
  fs.writeFileSync(path.join(root, "part.liquid"), "Late edit")
  expect(await engine.renderText("main", { selected: "part", instruction: "original" })).toContain("Held content original")
})
it("permits later provider-produced context values only for a statically closed prompt", async () => {
  fs.writeFileSync(path.join(root, "answer.liquid"), "{% chat role: \"system\" %}{{ activity_html }}{% endchat %}")
  const capture = await capturePromptContexts(root, { requests: [{ name: "answer" }], evaluations: [] })
  const engine = createContextBoundPromptEngine(capture)
  expect(await engine.renderPrompt("answer", { activity_html: "provider output" })).toEqual([{ role: "system", content: "provider output" }])
})
it("rejects missing prepared input and forged handles", async () => {
  const capture = await capturePromptContexts(root, { requests: [{ name: "main" }], evaluations: [{ name: "main", context: { selected: "absent", instruction: "original" } }] })
  expect(capture.evaluations[0].outcome).toBe("missing-target")
  await expect(createContextBoundPromptEngine(capture).renderPrompt("main", { selected: "absent", instruction: "original" })).rejects.toMatchObject({ code: "CONTEXT_NOT_PREPARED" })
  expect(() => createContextBoundPromptEngine({ ...capture })).toThrow("factory-issued")
})

it("propagates unreadable version-directory metadata instead of falling through", async () => {
  const dir = path.join(root, ".versions", "main")
  fs.mkdirSync(dir, { recursive: true })
  const stat = fs.statSync
  vi.spyOn(fs, "statSync").mockImplementation(((file: fs.PathLike, ...args: unknown[]) => {
    if (String(file) === dir) throw Object.assign(new Error("unreadable version directory"), { code: "EACCES" })
    return (stat as (...args: unknown[]) => unknown)(file, ...args)
  }) as typeof stat)
  await expect(prepare()).rejects.toMatchObject({ code: "EACCES" })
})
it("propagates unreadable override presence instead of calling it uninstalled", async () => {
  const file = path.join(root, "main.liquid"), stat = fs.statSync
  vi.spyOn(fs, "statSync").mockImplementation(((target: fs.PathLike, ...args: unknown[]) => {
    if (String(target) === file) throw Object.assign(new Error("unreadable override"), { code: "EACCES" })
    return (stat as (...args: unknown[]) => unknown)(target, ...args)
  }) as typeof stat)
  await expect(capturePromptContexts(root, { requests: [{ name: "main" }], evaluations: [], sourceOverrides: { [file]: "prospective" } })).rejects.toMatchObject({ code: "EACCES" })
})
it("rejects non-enumerable and extra array properties that Liquid could observe", async () => {
  const hidden = Object.defineProperty({ selected: "part", instruction: "original" }, "secret", { value: "visible to Liquid", enumerable: false })
  const extraArray = { selected: "part", instruction: "original", items: Object.assign(["one"], { note: "visible to Liquid" }) }
  for (const context of [hidden, extraArray]) {
    await expect(capturePromptContexts(root, { requests: [{ name: "main" }], evaluations: [{ name: "main", context }] })).rejects.toMatchObject({ code: "CONTEXT_NOT_CAPTURABLE" })
  }
  const engine = createContextBoundPromptEngine(await prepare())
  await expect(engine.renderPrompt("main", hidden)).rejects.toMatchObject({ code: "CONTEXT_NOT_CAPTURABLE" })
})
it("does not invoke accessor properties while copying context", async () => {
  const get = vi.fn(() => "part")
  const context = Object.defineProperty({ instruction: "original" }, "selected", { get, enumerable: true })
  await expect(capturePromptContexts(root, { requests: [{ name: "main" }], evaluations: [{ name: "main", context }] })).rejects.toMatchObject({ code: "CONTEXT_NOT_CAPTURABLE" })
  expect(get).not.toHaveBeenCalled()
})
