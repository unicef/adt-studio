import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { createBookStorage, writeSectioningLifecycle } from "@adt/storage"
import { prepareStoryboardPublication } from "../storyboard-protected-publication.js"
import { PageSectioningOutput, WebRenderingOutput } from "@adt/types"
import { prepareStoryboardContextEvidence, preparedStoryboardPageInput } from "../storyboard-context-preparation.js"
import { createStoryboardPromptEngine } from "../storyboard-captured-inputs.js"
import { buildRenderStrategyResolver } from "../web-rendering.js"
import { createStoryboardRenderSession } from "../storyboard-render-session.js"

const sources = { resolveStyleguide: () => undefined }
let root: string, configPath: string, versionDir: string
let storage: ReturnType<typeof createBookStorage>
const old = "20260101T000000000Z", selected = "20261221T000000000Z"
const writePrompt = (text: string) => fs.writeFileSync(path.join(versionDir, `${selected}.liquid`), text)
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "storyboard-context-preparation-"))
  configPath = path.join(root, "global.yaml")
  fs.writeFileSync(configPath, "structure_types: {}\nrole_types: {}\n")
  storage = createBookStorage("book", root)
  storage.putExtractedPage({ pageId: "p1", pageNumber: 1, text: "Words", positionedText: { drawItems: [], pageWidth: 1, pageHeight: 1, renderWidth: 1, renderHeight: 1 }, images: [],
    pageImage: { pageId: "p1", imageId: "p1_page", buffer: Buffer.from("page pixels"), hash: "fixture", width: 1, height: 1, format: "png" } })
  storage.putNodeData("page-sectioning", "p1", { reasoning: "", sections: [{ sectionId: "p1_sec001", sectionType: "text", pageNumber: 1,
    isPruned: false, backgroundColor: "white", textColor: "black", nodes: [{ nodeId: "p1_text", role: "text", text: "Words", isPruned: false }] }] })
  writeSectioningLifecycle(path.join(root, "book"), "page", true)
  versionDir = path.join(root, "book", "prompts", ".versions", "web_generation_html")
  fs.mkdirSync(versionDir, { recursive: true })
  fs.writeFileSync(path.join(versionDir, ".current"), `${selected}.liquid`)
  fs.writeFileSync(path.join(versionDir, `${old}.liquid`), "HISTORICAL HELD BODY")
  writePrompt(`{% assign target = "${old}" %}{% include target %} {{ section_id }}`)
  PageSectioningOutput.parse(storage.getLatestNodeData("page-sectioning", "p1")!.data)
})
afterEach(() => { vi.restoreAllMocks(); storage.close(); fs.rmSync(root, { recursive: true, force: true }) })

it("holds prepared bytes before return without granting execution, then checks every attempt", async () => {
  let session: ReturnType<typeof createStoryboardRenderSession> | undefined
  const acquire = vi.fn(() => { throw new Error("dynamic input must be adopted") })
  const publication = await prepareStoryboardPublication(storage, "book", root, configPath, { promptsDir: sources,
    onPrepared(admission) {
      session = createStoryboardRenderSession(admission, acquire)
      const input = session.sources.holdPageInput("p1")
      expect(input.pageImageBase64).toBeDefined()
      input.sectioning.sections.length = 0
      expect(() => session!.preparePage("p1")).toThrow("before admission completed")
    },
  })
  session!.open(publication)
  expect(session!.preparePage("p1").sectioning.sections).toHaveLength(1)
  expect(session!.preparePage("p1").sectioning.sections).toHaveLength(1)
  expect(acquire).not.toHaveBeenCalled()
  storage.putNodeData("page-sectioning", "p1", { sections: [] })
  expect(() => session!.preparePage("p1")).toThrow()
  session!.dispose()
  expect(preparedStoryboardPageInput(publication.admission, "p1")).toBeUndefined()
  expect(() => session!.sources.holdPageInput("p1")).toThrow("released")
  expect(() => session!.preparePage("p1")).toThrow("released")
  session!.dispose()
})

it("retains a first static failure across retries without affecting another operation", async () => {
  writePrompt("Static prompt")
  const publication = await prepareStoryboardPublication(storage, "book", root, configPath, { promptsDir: sources })
  const failure = new Error("first read failed")
  const acquire = vi.fn(() => { throw failure })
  const session = createStoryboardRenderSession(publication.admission, acquire)
  session.open(publication)
  expect(() => session.preparePage("p1")).toThrow(failure)
  expect(() => session.preparePage("p1")).toThrow(failure)
  expect(acquire).toHaveBeenCalledTimes(1)
  session.dispose()
  const fresh = await prepareStoryboardPublication(storage, "book", root, configPath, { promptsDir: sources })
  const next = createStoryboardRenderSession(fresh.admission, acquire)
  next.open(fresh)
  expect(() => next.preparePage("p1")).toThrow(failure)
  expect(acquire).toHaveBeenCalledTimes(2)
  next.dispose()
})

it("does no acquisition at construction and refuses revival of a compacted current page", async () => {
  writePrompt("Static prompt")
  const publication = await prepareStoryboardPublication(storage, "book", root, configPath, { promptsDir: sources })
  const acquire = vi.fn(() => { throw new Error("unexpected read") })
  const session = createStoryboardRenderSession(publication.admission, acquire)
  expect(acquire).not.toHaveBeenCalled()
  session.forgetDecodedCurrent("p1")
  expect(() => session.sources.holdPageInput("p1")).toThrow("cannot be reacquired")
  session.open(publication)
  expect(() => session.preparePage("p1")).toThrow("cannot be reacquired")
  expect(acquire).not.toHaveBeenCalled()
  session.dispose()
})

it("keeps the first successful static payload from binding through execution", async () => {
  const dynamic = await prepareStoryboardPublication(storage, "book", root, configPath, { promptsDir: sources })
  const original = preparedStoryboardPageInput(dynamic.admission, "p1")!
  writePrompt("Static prompt")
  const acquire = vi.fn(() => original)
  let session: ReturnType<typeof createStoryboardRenderSession> | undefined
  const publication = await prepareStoryboardPublication(storage, "book", root, configPath, { promptsDir: sources,
    onPrepared(admission) {
      session = createStoryboardRenderSession(admission, acquire)
      expect(session.sources.holdPageInput("p1").pageImageBase64).toBe(original.pageImageBase64)
    },
  })
  const firstBytes = original.pageImageBase64
  original.pageImageBase64 = "mutated caller payload"
  original.sectioning.sections.length = 0
  session!.open(publication)
  const first = session!.preparePage("p1")
  expect(first.pageImageBase64).toBe(firstBytes)
  expect(first.sectioning.sections).toHaveLength(1)
  first.pageImageBase64 = "mutated returned view"
  first.images.set("renderer_added", { base64: "mutation" })
  expect(session!.preparePage("p1").images.has("renderer_added")).toBe(false)
  expect(session!.preparePage("p1").pageImageBase64).toBe(firstBytes)
  expect(acquire).toHaveBeenCalledTimes(1)
  storage.putNodeData("page-sectioning", "p1", { sections: [] })
  expect(() => session!.preparePage("p1")).toThrow()
  expect(acquire).toHaveBeenCalledTimes(1)
  session!.dispose()
})

it.each(["native", "custom"])("rejects and remembers %s asynchronous acquisition", async kind => {
  writePrompt("Static prompt")
  const publication = await prepareStoryboardPublication(storage, "book", root, configPath, { promptsDir: sources })
  const acquire = vi.fn(() => kind === "native" ? Promise.reject(new Error("invalid async input"))
    : { then(_resolve: unknown, reject: (error: Error) => void) { reject(new Error("invalid async input")) } })
  const session = createStoryboardRenderSession(publication.admission,
    acquire as unknown as Parameters<typeof createStoryboardRenderSession>[1])
  session.open(publication)
  expect(() => session.preparePage("p1")).toThrow("must be synchronous")
  await Promise.resolve()
  expect(() => session.preparePage("p1")).toThrow("must be synchronous")
  expect(acquire).toHaveBeenCalledTimes(1)
  session.dispose()
})

it("rejects another publication pair and out-of-intended-scope acquisition", async () => {
  writePrompt("Static prompt")
  const first = await prepareStoryboardPublication(storage, "book", root, configPath, { promptsDir: sources })
  const second = await prepareStoryboardPublication(storage, "book", root, configPath, { promptsDir: sources })
  const acquire = vi.fn(() => { throw new Error("must not acquire") })
  const session = createStoryboardRenderSession(first.admission, acquire)
  expect(() => session.open(second)).toThrow("original publication")
  expect(() => session.sources.holdPageInput("outside")).toThrow("outside the prepared operation")
  expect(() => session.forgetDecodedCurrent("outside")).toThrow("outside the prepared operation")
  session.open(first)
  expect(() => session.open({ ...first })).toThrow("original publication")
  expect(() => session.forgetUnexecutedCurrent("outside")).toThrow("outside the prepared operation")
  expect(() => session.preparePage("outside")).toThrow()
  expect(acquire).not.toHaveBeenCalled()
  session.dispose()
})

it("never substitutes static input for a failed dynamic preparation", async () => {
  writePrompt('{% assign target = "missing-target" %}{% include target %}')
  const publication = await prepareStoryboardPublication(storage, "book", root, configPath, { promptsDir: sources })
  expect(preparedStoryboardPageInput(publication.admission, "p1")).toBeUndefined()
  const acquire = vi.fn(() => { throw new Error("must not fall back") })
  const session = createStoryboardRenderSession(publication.admission, acquire)
  expect(() => session.sources.holdPageInput("p1")).toThrow("could not be prepared")
  session.open(publication)
  expect(() => session.preparePage("p1")).toThrow("could not be prepared")
  expect(acquire).not.toHaveBeenCalled()
  session.dispose()
})

it("compacts an explicitly excluded failed page without acquiring or manufacturing work", async () => {
  writePrompt('{% assign target = "missing-target" %}{% include target %}')
  storage.putNodeData("web-rendering", "p1", { source: "ai", sections: [{ sectionId: "p1_sec001", sectionIndex: 0, sectionType: "text", html: '<section data-section-id="p1_sec001">Words</section>', reasoning: "" }] })
  const acquire = vi.fn(() => { throw new Error("must not acquire excluded work") })
  let session: ReturnType<typeof createStoryboardRenderSession> | undefined
  const eligible = vi.fn(() => false)
  const publication = await prepareStoryboardPublication(storage, "book", root, configPath, { promptsDir: sources,
    onPrepared(admission) { session = createStoryboardRenderSession(admission, acquire) },
    eligibleAi: eligible,
  })
  expect(eligible).toHaveBeenCalledTimes(1)
  expect(publication.work).toEqual([])
  expect(() => session!.forgetDecodedCurrent("p1")).not.toThrow()
  expect(acquire).not.toHaveBeenCalled()
  session!.open(publication)
  expect(() => session!.preparePage("p1")).toThrow()
  session!.dispose()
})

it("the captured engine continues using the admitted dynamic prompt bytes", async () => {
  const publication = await prepareStoryboardPublication(storage, "book", root, configPath, { promptsDir: sources })
  const dependencies = { promptEngine: createStoryboardPromptEngine(publication.captured), resolveRenderConfig: buildRenderStrategyResolver(publication.captured.config) }
  const input = preparedStoryboardPageInput(publication.admission, "p1")!
  const { buildRenderSectionInputs } = await import("../web-rendering.js")
  const { buildLlmRenderPromptContext } = await import("../llm-render-context.js")
  const [section] = [...buildRenderSectionInputs(input, dependencies.resolveRenderConfig)]
  fs.writeFileSync(path.join(versionDir, `${old}.liquid`), "later mutable prompt")
  expect(await dependencies.promptEngine.renderText("web_generation_html",
    buildLlmRenderPromptContext(section.sectionInput, section.config).promptContext,
    { modelId: section.config.modelId })).toContain("HISTORICAL HELD BODY")
})


async function staticPair() {
  const dynamic = await prepareStoryboardPublication(storage, "book", root, configPath, { promptsDir: sources })
  const input = preparedStoryboardPageInput(dynamic.admission, "p1")!
  writePrompt("Static prompt")
  return { input, publication: await prepareStoryboardPublication(storage, "book", root, configPath, { promptsDir: sources }) }
}

it.each(["undefined", "object", "wrong-page"])("pins the first static acquisition failure %s even after its source is repaired", async kind => {
  const { input, publication } = await staticPair(), reason = kind === "undefined" ? undefined : { failure: "first object" }
  const acquire = vi.fn(() => { if (kind !== "wrong-page") throw reason; return { ...input, pageId: "outside" } })
  const session = createStoryboardRenderSession(publication.admission, acquire)
  session.open(publication)
  let first: unknown, didThrow = false
  try { session.preparePage("p1") } catch (error) { first = error; didThrow = true }
  expect(didThrow).toBe(true)
  if (kind !== "wrong-page") expect(first).toBe(reason)
  else expect(first).toMatchObject({ message: "Storyboard input page does not match its admitted scope" })
  acquire.mockImplementation(() => input)
  let repeated: unknown, repeatedThrow = false
  try { session.preparePage("p1") } catch (error) { repeated = error; repeatedThrow = true }
  expect(repeatedThrow).toBe(true)
  expect(repeated).toBe(first)
  expect(acquire).toHaveBeenCalledOnce()
  session.dispose()
})

it("rejects preview scope and permits only unexecuted post-open current compaction", async () => {
  const { input, publication } = await staticPair(), acquire = vi.fn(() => input)
  const preview = await prepareStoryboardContextEvidence(storage, "book", root, configPath, sources, { intent: { kind: "stage" } })
  const unauthorized = createStoryboardRenderSession(preview, acquire)
  expect(() => unauthorized.sources.holdPageInput("p1")).toThrow("outside the prepared operation")
  expect(acquire).not.toHaveBeenCalled()
  const session = createStoryboardRenderSession(publication.admission, acquire)
  session.sources.holdPageInput("p1")
  session.open(publication)
  session.open(publication)
  expect(() => session.forgetDecodedCurrent("p1")).toThrow("already sealed")
  session.forgetUnexecutedCurrent("p1")
  expect(() => session.preparePage("p1")).toThrow("cannot be reacquired")
  expect(acquire).toHaveBeenCalledOnce()
  const other = await prepareStoryboardPublication(storage, "book", root, configPath, { promptsDir: sources })
  const executed = createStoryboardRenderSession(other.admission, () => input)
  executed.open(other)
  executed.preparePage("p1")
  expect(() => executed.forgetUnexecutedCurrent("p1")).toThrow("already prepared for execution")
  session.dispose()
  for (const run of [() => session.open(publication), () => session.preparePage("p1"), () => session.sources.holdPageInput("p1"),
    () => session.forgetDecodedCurrent("p1"), () => session.forgetUnexecutedCurrent("p1")]) expect(run).toThrow("released")
  expect(() => executed.preparePage("p1")).not.toThrow()
  executed.dispose()
  unauthorized.dispose()
})

