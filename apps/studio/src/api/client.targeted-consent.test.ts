// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest"
vi.mock("@lingui/core/macro", () => ({ msg: (parts: TemplateStringsArray) => ({ id: parts.join("") }) }))
vi.mock("@lingui/core", () => ({ i18n: { _: (message: { id: string }) => message.id } }))
vi.mock("@/lib/utils", () => ({ isElectron: () => false }))
import { api } from "./client"
const page = { pageId: "p1", pageNumber: 1, exists: true, classification: "manual" as const, sourceVersion: 1, renderingVersion: 1, treeVersion: 0, activityVersion: 0, sectionIds: ["s0", "sx", "sy", "s1"], receipt: "a".repeat(64), contentReceipt: "b".repeat(64) }
const consent = { action: "section" as const, inputReceipt: "c".repeat(64), pages: [page], sectionIds: ["s1"] }
const origin = { kind: "section-rerender" as const, scope: "section" as const, userInstruction: "Keep this", automaticInstruction: "Preserve edits" }
function transport() {
  const fetch = vi.fn(async () => new Response(JSON.stringify({ providers: [], taskId: "accepted" }), { status: 200, headers: { "Content-Type": "application/json" } }))
  vi.stubGlobal("fetch", fetch)
  return fetch
}
afterEach(() => { vi.unstubAllGlobals(); window.localStorage.clear() })
it("keeps original target intent and receipt fields in the explicit preparation request", async () => {
  const fetch = transport()
  const intent = { kind: "targeted" as const, request: { pageId: "p1", origin, sectionIds: ["s1"] }, priorConsent: consent }
  const signal = new AbortController().signal
  await api.prepareStoryboardContext("book", intent, signal)
  expect(fetch).toHaveBeenCalledWith("/api/books/book/storyboard-protection", expect.objectContaining({ body: JSON.stringify({ intent }), signal }))
  await api.getStepStatus("book", signal, true)
  expect(fetch).toHaveBeenLastCalledWith("/api/books/book/step-status?storyboardProtection=true", expect.objectContaining({ signal }))
})
it("submits explicit stable owner and separate instructions without legacy prompt or request fields", async () => {
  const fetch = transport()
  await api.reRenderPage("book", "p1", "", 3, undefined, { origin, consent, targetSectionId: "s1" })
  const call = fetch.mock.calls.find(args => String(args[0]).includes("/pages/p1/re-render"))!
  expect(call[0]).toBe("/api/books/book/pages/p1/re-render?sectionIndex=3")
  expect(JSON.parse((call[1] as RequestInit).body as string)).toEqual({ origin, consent, targetSectionId: "s1" })
})
it("forwards merge consent and exact batch continuations without converting them to a shared origin", async () => {
  const fetch = transport()
  const mergeConsent = { ...consent, action: "merge" as const, sectionIds: ["s0", "sx"] }
  await api.mergeSection("book", "p1", 0, "next", true, 1, mergeConsent)
  const merge = fetch.mock.calls.find(args => String(args[0]).includes("/merge?"))!
  expect(JSON.parse((merge[1] as RequestInit).body as string)).toEqual({ baseVersion: 1, storyboardConsent: mergeConsent })
  const crossConsent = { ...mergeConsent, pages: [page, { ...page, pageId: "p2", sourceVersion: 2, sectionIds: ["s2"] }], sectionIds: ["s0", "s2"] }
  await api.mergeSectionCrossPage("book", "p1", 0, "next", 1, 2, crossConsent)
  const cross = fetch.mock.calls.find(args => String(args[0]).includes("/merge-cross-page?"))!
  expect(JSON.parse((cross[1] as RequestInit).body as string)).toEqual({ baseVersion: 1, targetBaseVersion: 2, storyboardConsent: crossConsent })
  const request = { pageId: "p1", origin: { kind: "merge-render" as const, scope: "page" as const }, sectionIds: [], consent: { ...consent, action: "merge-render" as const, operationId: "00000000-0000-4000-8000-000000000001", sectionIds: [] } }
  const other = { ...request, pageId: "p2", consent: { ...request.consent, pages: [{ ...page, pageId: "p2", sectionIds: ["s2"] }] } }
  await api.reRenderPages("book", ["p1", "p2"], "", { requests: [request, other] })
  const batch = fetch.mock.calls.find(args => String(args[0]).endsWith("/pages/re-render"))!
  expect(JSON.parse((batch[1] as RequestInit).body as string)).toEqual({ pageIds: ["p1", "p2"], requests: [request, other] })
})
