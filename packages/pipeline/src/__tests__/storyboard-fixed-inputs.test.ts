import { expect, it, vi } from "vitest"
import type { Storage } from "@adt/storage"
import { processFixedLayoutPages } from "../fixed-layout-rendering.js"
import { createStoryboardFixedInputs } from "../storyboard-fixed-inputs.js"

it("retains one reference width from the same held rows without repeat payload clones", () => {
  let width = 40
  const getLatestNodeData = vi.fn((_node: string, id: string) => ({ data: {
    drawItems: [], pageWidth: id === "p1" ? 20 : width, pageHeight: 10, renderWidth: 40, renderHeight: 20,
  } }))
  const storage = { getLatestNodeData } as unknown as Storage
  const holder = createStoryboardFixedInputs(storage, ["p1", "p2"])
  expect(getLatestNodeData).not.toHaveBeenCalled()
  expect(holder.referenceWidth()).toBe(40)
  width = 99
  const clone = vi.spyOn(globalThis, "structuredClone")
  try {
    expect(holder.referenceWidth()).toBe(40)
    expect(holder.referenceWidth()).toBe(40)
    expect(clone).not.toHaveBeenCalled()
  } finally { clone.mockRestore() }
  expect(holder.storage(storage).getLatestNodeData("positioned-text", "p2")?.data).toMatchObject({ pageWidth: 40 })
  expect(getLatestNodeData).toHaveBeenCalledTimes(2)
  holder.dispose()
  expect(() => holder.referenceWidth()).toThrow("released")
})

it("keeps a malformed neighbor observation without poisoning valid reference geometry", () => {
  const failure = new SyntaxError("malformed fixed row")
  let repaired = false
  const storage = { getLatestNodeData: (_node: string, id: string) => {
    if (id === "bad" && !repaired) throw failure
    return { data: { drawItems: [], pageWidth: id === "bad" ? 99 : 20, pageHeight: 10, renderWidth: 40, renderHeight: 20 } }
  } } as unknown as Storage
  const holder = createStoryboardFixedInputs(storage, ["bad", "good"])
  expect(holder.referenceWidth()).toBe(20)
  repaired = true
  expect(holder.referenceWidth()).toBe(20)
  expect(() => holder.storage(storage).getLatestNodeData("positioned-text", "bad")).toThrow(failure)
  expect(holder.storage(storage).getLatestNodeData("positioned-text", "good")?.data).toMatchObject({ pageWidth: 20 })
  holder.dispose()
})

it.each(["pageWidth", "pageHeight"])("excludes a non-finite %s from the held reference basis", dimension => {
  const storage = { getLatestNodeData: (_node: string, id: string) => ({ data: {
    drawItems: [], pageWidth: id === "bad" ? 99 : 20, pageHeight: 10, renderWidth: 40, renderHeight: 20,
    ...(id === "bad" ? { [dimension]: Infinity } : {}),
  } }) } as unknown as Storage
  const holder = createStoryboardFixedInputs(storage, ["bad", "good"])
  expect(holder.referenceWidth()).toBe(20)
  expect(holder.storage(storage).getLatestNodeData("positioned-text", "bad")?.data).toMatchObject({ [dimension]: Infinity })
  holder.dispose()
})

it("the actual fixed processor stamps the same finite rounded basis exposed to recipes", async () => {
  const widths = new Map([["infinite", Infinity], ["tiny", 0.49], ["good", 40.4]])
  const writes: Array<{ id: string; html: string }> = []
  const storage = {
    getPages: () => [...widths.keys()].map((pageId, i) => ({ pageId, pageNumber: i + 1 })),
    getLatestNodeData: (node: string, id: string) => ({ data: node === "image-filtering" ? { images: [] } : {
      drawItems: [], pageWidth: widths.get(id), pageHeight: 10, renderWidth: 80, renderHeight: 20,
    } }),
    getPageImages: () => [],
    transaction: (fn: () => void) => fn(),
    putNodeData: (node: string, id: string, value: { sections: Array<{ html: string }> }) => {
      if (node === "web-rendering") writes.push({ id, html: value.sections[0].html })
    },
  } as unknown as Storage
  const holder = createStoryboardFixedInputs(storage, [...widths.keys()])
  const reference = holder.referenceWidth()
  widths.set("good", 999)
  const unavailable: string[] = []
  await processFixedLayoutPages(holder.storage(storage), "/images", undefined, { onUnavailable: id => unavailable.push(id) })
  expect(reference).toBe(40)
  expect(unavailable).toEqual(["infinite", "tiny"])
  expect(writes).toHaveLength(1)
  expect(writes[0].id).toBe("good")
  expect(writes[0].html).toContain(`data-fl-reference-width="${reference}"`)
  holder.dispose()
})


it.each(["refuse", "skip"])("checks each page at its write attempt and preserves independent publication on %s", async mode => {
  const events: string[] = []
  const storage = {
    getPages: () => ["p1", "p2", "p3"].map((pageId, i) => ({ pageId, pageNumber: i + 1 })),
    getLatestNodeData: (node: string, id: string) => {
      events.push(`read:${id}:${node}`)
      return { data: node === "image-filtering" ? { images: [] } : {
        drawItems: [], pageWidth: 40, pageHeight: 10, renderWidth: 40, renderHeight: 10,
      } }
    },
    getPageImages: () => [],
    transaction: (fn: () => void) => fn(),
    putNodeData: (node: string, id: string) => events.push(`write:${id}:${node}`),
  } as unknown as Storage
  const refusal = new Error("later page changed")
  const run = processFixedLayoutPages(storage, "/images", undefined, {
    onPage: id => { events.push(`published:${id}`) },
    beforePage: id => {
      events.push(`check:${id}`)
      if (id === "p2") {
        if (mode === "refuse") throw refusal
        return false
      }
      return true
    },
  })
  if (mode === "refuse") await expect(run).rejects.toBe(refusal)
  else await run
  expect(events).toEqual([
    "read:p1:positioned-text", "read:p1:image-filtering",
    "read:p2:positioned-text", "read:p2:image-filtering",
    "read:p3:positioned-text", "read:p3:image-filtering",
    "check:p1", "write:p1:fixed-layout-sectioning", "write:p1:web-rendering", "published:p1", "check:p2",
    ...(mode === "skip" ? ["check:p3", "write:p3:fixed-layout-sectioning", "write:p3:web-rendering", "published:p3"] : []),
  ])
})
