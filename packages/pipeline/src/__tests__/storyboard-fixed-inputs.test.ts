import { expect, it, vi } from "vitest"
import { createBookStorage, type Storage } from "@adt/storage"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { PNG } from "pngjs"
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
  const widths = new Map([["infinite", Infinity], ["tiny", 0.49], ["short", 999], ["good", 40.4]])
  let classification = { images: [] as Array<{ imageId: string; isPruned: boolean }> }
  const writes: Array<{ id: string; html: string }> = []
  const storage = {
    getPages: () => [...widths.keys()].map((pageId, i) => ({ pageId, pageNumber: i + 1 })),
    getLatestNodeData: (node: string, id: string) => ({ data: node === "image-filtering" ? classification : {
      drawItems: [], pageWidth: widths.get(id), pageHeight: id === "short" ? 0.4 : 10, renderWidth: 80, renderHeight: 20,
    } }),
    getPageImages: () => [],
    transaction: (fn: () => void) => fn(),
    putNodeData: (node: string, id: string, value: { sections: Array<{ html: string }> }) => {
      if (node === "web-rendering") writes.push({ id, html: value.sections[0].html })
    },
  } as unknown as Storage
  const holder = createStoryboardFixedInputs(storage, [...widths.keys()])
  const reference = holder.referenceWidth()
  const heldStorage = holder.storage(storage)
  const returned = heldStorage.getLatestNodeData("positioned-text", "good")!
  const returnedGeometry = returned.data as { pageWidth: number }
  returnedGeometry.pageWidth = 777
  expect(heldStorage.getLatestNodeData("positioned-text", "good")?.data).toMatchObject({ pageWidth: 40.4 })
  expect(heldStorage.getLatestNodeData("image-filtering", "good")?.data).toEqual({ images: [] })
  classification = { images: [{ imageId: "later", isPruned: false }] }
  expect(heldStorage.getLatestNodeData("image-filtering", "good")?.data).toEqual({ images: [] })
  widths.set("good", 999)
  const unavailable: string[] = []
  await processFixedLayoutPages(holder.storage(storage), "/images", undefined, { onUnavailable: id => unavailable.push(id) })
  expect(reference).toBe(40)
  expect(unavailable).toEqual(["infinite", "tiny", "short"])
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

it("limits a real book storage to its held two-page window and processor geometry", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "adt-held-fixed-real-"))
  const storage = createBookStorage("book", root)
  const holder = createStoryboardFixedInputs(storage, ["p1", "p2"])
  try {
    const buffer = PNG.sync.write(new PNG({ width: 2, height: 2 }))
    for (const [index, id] of ["p1", "p2", "p3"].entries()) {
      storage.putExtractedPage({ pageId: id, pageNumber: index + 1, text: "", images: [],
        pageImage: { imageId: `${id}_page`, pageId: id, buffer, format: "png", width: 2, height: 2,
          hash: "", renderMethod: "raster" } })
      storage.putNodeData("positioned-text", id, { drawItems: [], pageWidth: id === "p1" ? 20 : id === "p2" ? 40 : 999,
        pageHeight: 10, renderWidth: 80, renderHeight: 20 })
      storage.putNodeData("image-filtering", id, { images: [] })
    }
    const held = holder.storage(storage)
    expect(held.getPages().map(page => page.pageId)).toEqual(["p1", "p2"])
    expect(() => held.getLatestNodeData("positioned-text", "p3")).toThrow("outside the admitted window")
    expect(() => held.getLatestNodeData("image-filtering", "p3")).toThrow("outside the admitted window")
    expect(holder.referenceWidth()).toBe(40)
    storage.putNodeData("positioned-text", "p2", { drawItems: [], pageWidth: 999, pageHeight: 10, renderWidth: 80, renderHeight: 20 })
    await processFixedLayoutPages(held, path.join(root, "book", "images"))
    for (const id of ["p1", "p2"]) {
      const row = storage.getLatestNodeData("web-rendering", id)
      expect(row?.data).toMatchObject({ sections: [{ html: expect.stringContaining('data-fl-reference-width="40"') }] })
    }
    expect(storage.getLatestNodeData("web-rendering", "p3")).toBeNull()
  } finally {
    holder.dispose()
    storage.close()
    fs.rmSync(root, { recursive: true, force: true })
  }
})
