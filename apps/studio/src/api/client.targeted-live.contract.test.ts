// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { z } from "zod"
import { createRequire } from "node:module"
import type { createTargetedContractBook, LlmPackage, StructuredRequest } from "../../../api/test-fixtures/storyboard-targeted-book.js"
import type { StoryboardConsent } from "@adt/types"
const backend = vi.hoisted(() => ({ calls: [] as string[], assertWriter: () => {} }))
vi.mock("@lingui/core/macro", () => ({ msg: (parts: TemplateStringsArray) => ({ id: parts.join("") }) }))
vi.mock("@lingui/core", () => ({ i18n: { _: (message: { id: string }) => message.id } }))
const apiRequire = createRequire(new URL("../../../api/package.json", import.meta.url))
vi.doMock(apiRequire.resolve("@adt/llm"), async original => {
  const real = await original<LlmPackage>()
  const registry = real.createProviderRegistry().register({ manifest: { id: "ollama", displayName: "contract transport", modalities: ["structured-text"], credentialFields: [], defaultModels: { "structured-text": "render" }, capabilities: { "structured-text": { strategies: ["native-schema"], recursiveSchemas: true, imageInput: true, temperature: false } } },
    credentialSchema: z.object({}), cacheFingerprint: () => ({ adapterVersion: "client-contract", configurableOrigin: true }),
    createStructuredTextBackend: () => ({ generateStructured: async <T>(request: StructuredRequest) => {
      backend.assertWriter()
      const text = (value: unknown): string => typeof value === "string" ? value : Array.isArray(value) ? value.map(part => (part as { text?: string }).text ?? "").join("") : ""
      const sent = [request.system ?? "", ...request.messages.map(message => text(message.content))].join("\n")
      backend.calls.push(sent)
      const target = /target=\[([^|\]]*)\|([^|\]]*)\|([^\]]*)\]/.exec(sent)
      if (!target) throw new Error("Actual prompt context missing")
      const leaves = target[3].split(";").filter(Boolean).map(leaf => leaf.split("~"))
      return { object: { reasoning: "generated", content: `<div id="content"><section data-section-type="${target[1]}" data-section-id="${target[2]}">${leaves.map(([id, value]) => `<p data-id="${id}">${value}</p>`).join("")}</section></div>` } as T, usage: { inputTokens: 1, outputTokens: 1 } }
    } }),
  }).freeze()
  return { ...real, createLLMModel: (options: Parameters<typeof real.createLLMModel>[0]) => real.createLLMModel({ ...options, registry }) }
})
import { api, ApiError } from "./client"

let book: ReturnType<typeof createTargetedContractBook>
let requests: Array<{ url: string; body?: unknown }>
beforeEach(async () => {
  const { createTargetedContractBook } = await import("../../../api/test-fixtures/storyboard-targeted-book.js")
  book = createTargetedContractBook(); requests = []; backend.calls = []; backend.assertWriter = book.assertWriter
  vi.stubGlobal("fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url
    const parsed = new URL(url, "http://localhost"), pathname = parsed.pathname
    requests.push({ url, body: init?.body ? JSON.parse(String(init.body)) : undefined })
    if (pathname === "/api/providers") return new Response(JSON.stringify({ providers: [] }), { status: 200, headers: { "Content-Type": "application/json" } })
    return book.app.request(pathname.replace(/^\/api/, "") + parsed.search, init)
  })
})
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); book.close() })
async function state() {
  const result = await api.getStepStatus(book.label, undefined, true)
  expect(result.storyboardProtection).toBeTruthy()
  return result.storyboardProtection!
}
const history = (pageId: string) => book.storage.getAllNodeVersions("web-rendering", pageId)

it("crosses actual preparation and single rendering with original stable owner and separated instructions", async () => {
  const snapshot = await state(), owner = "p1_sec001", before = history("p1")
  const origin = { kind: "section-rerender" as const, scope: "section" as const, userInstruction: "Keep facts", automaticInstruction: "Preserve layout" }
  const consent: StoryboardConsent = { action: "section", inputReceipt: snapshot.inputReceipt, pages: snapshot.pages.filter(page => page.pageId === "p1"), sectionIds: [owner] }
  const evidence = await api.prepareStoryboardContext(book.label, { kind: "targeted", request: { pageId: "p1", origin, sectionIds: [owner] }, priorConsent: consent })
  expect(evidence.inputReceipt).toBe(consent.inputReceipt)
  const original = { ...consent, contextClosures: evidence.contextClosures }
  await expect(api.reRenderPage(book.label, "p1", "", 0, undefined, { origin, targetSectionId: "p1_sec002", consent: original })).rejects.toMatchObject({ status: 409 })
  await expect(api.reRenderPage(book.label, "p1", "", 0, undefined, { origin, targetSectionId: owner })).rejects.toMatchObject({ status: 409 })
  expect(backend.calls).toEqual([]); expect(history("p1")).toEqual(before)
  const result = await api.reRenderPage(book.label, "p1", "", 0, undefined, { origin, targetSectionId: owner, consent: original })
  expect(result.version).toBe(2)
  expect(backend.calls[0]).toContain("Keep facts"); expect(backend.calls[0]).toContain("Preserve layout")
  const selected = book.storage.getLatestNodeData("web-rendering", "p1")!.data as { source: string; sections: unknown[] }
  expect(selected.source).toBe("manual")
  expect(selected.sections[1]).toEqual((before[0].data as { sections: unknown[] }).sections[1])
  expect(requests.filter(request => request.url.includes("/p1/re-render")).at(-1)?.body).toEqual({ origin, targetSectionId: owner, consent: original })
})

it("consumes the actual same-page continuation through the strict single client without inferred fields", async () => {
  const snapshot = await state()
  const consent: StoryboardConsent = { action: "merge", inputReceipt: snapshot.inputReceipt, pages: snapshot.pages.filter(page => page.pageId === "p1"), sectionIds: ["p1_sec001", "p1_sec002"] }
  const merged = await api.mergeSection(book.label, "p1", 0, "next", true, 1, consent)
  expect(merged.continuations).toHaveLength(1)
  const request = merged.continuations[0]
  expect(request.sectionIds).toEqual(["p1_sec001"])
  const before = history("p1")
  await expect(api.reRenderPage(book.label, request.pageId, "", merged.mergedSectionIndex, undefined, { origin: request.origin, targetSectionId: request.sectionIds[0] })).rejects.toBeInstanceOf(ApiError)
  expect(backend.calls).toEqual([]); expect(history("p1")).toEqual(before)
  const result = await api.reRenderPage(book.label, request.pageId, "", merged.mergedSectionIndex, undefined, { origin: request.origin, consent: request.consent, targetSectionId: request.sectionIds[0] })
  expect(result.version).toBe(before.length + 1)
  expect(backend.calls).toHaveLength(1)
  const body = requests.filter(request => request.url.includes("/p1/re-render")).at(-1)?.body
  expect(body).toEqual({ origin: request.origin, consent: request.consent, targetSectionId: request.sectionIds[0] })
})

it("forwards both actual cross-page continuations unchanged to the real batch and refuses missing continuation consent", async () => {
  const snapshot = await state(), originals = [history("p1"), history("p2")]
  const consent: StoryboardConsent = { action: "merge", inputReceipt: snapshot.inputReceipt, pages: snapshot.pages, sectionIds: ["p1_sec002", "p2_sec001"] }
  const merged = await api.mergeSectionCrossPage(book.label, "p1", 1, "next", 1, 1, consent)
  expect(merged.continuations.map(request => request.pageId)).toEqual(["p1", "p2"])
  expect(new Set(merged.continuations.map(request => request.consent?.operationId)).size).toBe(1)
  const pageIds = merged.continuations.map(request => request.pageId), committed = pageIds.map(history)
  const withoutConsent = merged.continuations.map(({ consent: _original, ...request }) => request)
  await expect(api.reRenderPages(book.label, pageIds, "", { requests: withoutConsent })).rejects.toMatchObject({ status: 409 })
  expect(backend.calls).toEqual([]); expect(pageIds.map(history)).toEqual(committed)
  await api.reRenderPages(book.label, pageIds, "", { requests: merged.continuations })
  expect(requests.filter(request => request.url.endsWith("/pages/re-render")).at(-1)?.body).toEqual({ pageIds, requests: merged.continuations })
  expect(backend.calls).toHaveLength(3) // One retained source section and two target sections after the actual merge.
  for (const [index, id] of pageIds.entries()) {
    expect(history(id)[0]).toEqual(originals[index][0])
    const source = book.storage.getLatestNodeData("page-sectioning", id)!.data as { sections: Array<{ sectionId: string }> }
    const selected = book.storage.getLatestNodeData("web-rendering", id)!.data as { source: string; sections: Array<{ sectionId: string }> }
    expect(selected.source).toBe("ai")
    expect(selected.sections.map(section => section.sectionId)).toEqual(source.sections.map(section => section.sectionId))
  }
})
