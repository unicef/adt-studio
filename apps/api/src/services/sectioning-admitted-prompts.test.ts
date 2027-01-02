import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { createServer, type Server } from "node:http"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { Hono } from "hono"
import { createBookStorage, writeSectioningLifecycle, type Storage } from "@adt/storage"
import { PIPELINE } from "@adt/types"
import { createStageRoutes } from "../routes/stages.js"
import { createStageRunner } from "./stage-runner.js"
import { createStageService } from "./stage-service.js"
import { createBookEventBus } from "./book-event-bus.js"
import { createPageErrorDecisions } from "./page-error-decisions.js"
import { errorHandler } from "../middleware/error-handler.js"

// Real routes, stage service/runner, Liquid prompts, LLM client and SQLite; the
// provider is an offline HTTP endpoint. A prompt edit lands while the run is in
// flight (after admission), exactly where a concurrent Save could interleave.
const label = "book"
let root: string, promptsDir: string, configPath: string, server: Server, baseUrl: string, app: Hono
let service: ReturnType<typeof createStageService>
let requests: Array<{ kind: string; text: string }>, onRequest: (kind: string) => void
const errors: string[] = []
const refinement = () => path.join(promptsDir, "page_sectioning_refinement.liquid")
const review = (marker: string) => `{% chat role: "user" %}refinement fixture review=${marker}{% endchat %}`
const read = <T>(fn: (storage: Storage) => T) => { const s = createBookStorage(label, root); try { return fn(s) } finally { s.close() } }
const post = (route: string, body: unknown) => app.request(`/books/${label}/${route}`, { method: "POST",
  headers: { "Content-Type": "application/json", "X-Custom-Base-URL": baseUrl }, body: JSON.stringify(body) })
const settled = () => vi.waitFor(() => expect(["running", "cancelling", "queued"]).not.toContain(service.getStatus(label).active?.status ?? "settled"), { timeout: 15_000 })
const reply = (response: import("node:http").ServerResponse, content: unknown) => {
  response.writeHead(200, { "Content-Type": "application/json" })
  response.end(JSON.stringify({ id: "fixture", object: "chat.completion", created: 0, model: "fixture",
    choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: JSON.stringify(content) } }],
    usage: { prompt_tokens: 5, completion_tokens: 8, total_tokens: 13 } }))
}

beforeEach(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "sectioning-admitted-"))
  promptsDir = path.join(root, "prompts"); fs.mkdirSync(promptsDir)
  configPath = path.join(root, "config.yaml")
  fs.writeFileSync(configPath, "role_types:\n  text: Text\nstructure_types:\n  group: Group\nsection_types:\n  text: Text section\n"
    + "default_model: custom:fixture\nconcurrency: 1\npage_sectioning:\n  mode: page\n  prompt: sectioning\n  max_retries: 0\n  max_refinements: 1\n")
  fs.writeFileSync(path.join(promptsDir, "sectioning.liquid"), '{% chat role: "user" %}sectioning fixture page=[{{ page.pageNumber }}|{{ page.text }}]{% endchat %}')
  fs.writeFileSync(refinement(), review("A"))
  read(s => {
    s.putExtractedPage({ pageId: "p1", pageNumber: 1, text: "Text p1", images: [], positionedText: { drawItems: [], pageWidth: 100, pageHeight: 100, renderWidth: 100, renderHeight: 100 },
      pageImage: { pageId: "p1", imageId: "p1_page", buffer: Buffer.from("px-p1"), hash: "px-p1", width: 100, height: 100, format: "png" } })
    s.putNodeData("image-filtering", "p1", { images: [] })
    s.putNodeData("book-outline", "book", { reasoning: "", entries: [], styleClusters: [] })
    for (const step of PIPELINE.find(stage => stage.name === "extract")!.steps) s.markStepCompleted(step.name)
  })
  writeSectioningLifecycle(path.join(root, label), "page", true)
  requests = []; onRequest = () => {}; errors.length = 0
  server = createServer(async (request, response) => {
    const chunks: Buffer[] = []
    for await (const chunk of request) chunks.push(Buffer.from(chunk))
    const body = JSON.parse(Buffer.concat(chunks).toString()) as { messages: Array<{ content: unknown }> }
    const text = body.messages.map(message => typeof message.content === "string" ? message.content : JSON.stringify(message.content)).join("\n")
    const page = /sectioning fixture page=\[(\d+)\|([^\]]*)\]/.exec(text)
    const kind = page ? "sectioning" : /refinement fixture/.test(text) ? "refinement" : "other"
    requests.push({ kind, text })
    onRequest(kind)
    if (page) return reply(response, { reasoning: "sectioned", sections: [{ section_type: "text", background_color: "#ffffff", text_color: "#000000",
      page_number: Number(page[1]), nodes: [{ role: "text", text: page[2] }] }] })
    reply(response, { approved: true, reasoning: "approved", nodes_and_sections: null })
  })
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve))
  const address = server.address()
  if (!address || typeof address === "string") throw new Error("Missing HTTP listener")
  baseUrl = `http://127.0.0.1:${address.port}/v1`
  const bus = createBookEventBus()
  const decisions = createPageErrorDecisions(bus)
  service = createStageService(createStageRunner(), bus, decisions)
  bus.addGlobalListener((_label, event) => { if (event.type === "stage-run-error") errors.push(event.error) })
  app = new Hono().onError(errorHandler).route("/", createStageRoutes(service, bus, decisions, root, promptsDir, "", configPath))
})
afterEach(async () => {
  await new Promise<void>(resolve => server.close(() => resolve()))
  fs.rmSync(root, { recursive: true, force: true })
})

const runSectioning = async () => {
  const response = await post("stages/run", { fromStage: "sectioning", toStage: "sectioning", pageErrorPolicy: "stop" })
  expect(response.status, await response.clone().text()).toBe(200)
  await settled()
}

it("sends the prompt bytes admitted with the run, even when a transient edit is restored before publication", async () => {
  // A concurrent edit to B during the run, restored to A before publication:
  // the live receipt recheck sees A again, so only admission capture keeps B out.
  onRequest = kind => {
    if (kind === "sectioning") fs.writeFileSync(refinement(), review("B"))
    if (kind === "refinement") fs.writeFileSync(refinement(), review("A"))
  }
  await runSectioning()
  expect(errors).toEqual([])
  expect(requests.map(request => request.kind)).toEqual(["sectioning", "refinement"])
  expect(requests[1].text).toContain("review=A")
  expect(requests[1].text).not.toContain("review=B")
  expect(read(s => s.getSelectedNodeVersion("page-sectioning", "p1"))).toBe(1)
})

it("keeps the admitted bytes for the provider and still refuses publication when the edit persists", async () => {
  onRequest = kind => { if (kind === "sectioning") fs.writeFileSync(refinement(), review("B")) }
  await runSectioning()
  expect(requests.map(request => request.kind)).toEqual(["sectioning", "refinement"])
  expect(requests[1].text).toContain("review=A")
  expect(errors.join("\n")).toContain("STORYBOARD_INPUT_CHANGED")
  expect(read(s => s.getSelectedNodeVersion("page-sectioning", "p1"))).toBeNull()
})

it("a missing Sectioning prompt still fails only its page at render time, after the earlier call", async () => {
  fs.rmSync(refinement())
  await runSectioning()
  expect(requests.map(request => request.kind)).toEqual(["sectioning"])
  expect(errors).toEqual(["PIPELINE_PAGES_FAILED: p1; total=1; causes="])
  expect(read(s => s.getSelectedNodeVersion("page-sectioning", "p1"))).toBeNull()
})

it("captures a render-time include at admission too: a transient edit of the included partial is not sent", async () => {
  // `mode` is a variable include (the refinement context's mode is "page").
  fs.writeFileSync(refinement(), '{% chat role: "user" %}refinement fixture {% include mode %}{% endchat %}')
  fs.writeFileSync(path.join(promptsDir, "page.liquid"), "review=A")
  onRequest = kind => {
    if (kind === "sectioning") fs.writeFileSync(path.join(promptsDir, "page.liquid"), "review=B")
    if (kind === "refinement") fs.writeFileSync(path.join(promptsDir, "page.liquid"), "review=A")
  }
  await runSectioning()
  expect(errors).toEqual([])
  expect(requests.map(request => request.kind)).toEqual(["sectioning", "refinement"])
  expect(requests[1].text).toContain("review=A")
  expect(read(s => s.getSelectedNodeVersion("page-sectioning", "p1"))).toBe(1)
})
