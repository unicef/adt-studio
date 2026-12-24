import { expect, it, vi } from "vitest"
import type { Storage } from "@adt/storage"
import { createStoryboardSourceObservations } from "../storyboard-source-observations.js"

it("shares first raw values and failures without reopening compacted current pages", () => {
  let text = "first"
  const failure = new Error("missing row")
  const read = vi.fn((node: string, id: string) => {
    if (id === "failed") throw failure
    return { version: 1, data: { text, node } }
  })
  const pages = vi.fn(() => [{ pageId: "p1" }])
  const source = { getLatestNodeData: read, getPageImages: pages } as unknown as Storage
  const holder = createStoryboardSourceObservations(source)
  const held = holder.storage(source)
  expect(read).not.toHaveBeenCalled()
  const first = held.getLatestNodeData("page-sectioning", "p1")!
  ;(first.data as { text: string }).text = "caller mutation"
  text = "later"
  expect(held.getLatestNodeData("page-sectioning", "p1")!.data).toMatchObject({ text: "first" })
  expect(read).toHaveBeenCalledTimes(1)
  expect(() => held.getLatestNodeData("page-sectioning", "failed")).toThrow(failure)
  expect(() => held.getLatestNodeData("page-sectioning", "failed")).toThrow(failure)
  expect(read).toHaveBeenCalledTimes(2)
  held.getPageImages("p1")
  holder.forgetPage("p1")
  expect(() => held.getLatestNodeData("page-sectioning", "p1")).toThrow("compacted")
  expect(() => held.getPageImages("p1")).toThrow("compacted")
  expect(read).toHaveBeenCalledTimes(2)
  expect(pages).toHaveBeenCalledTimes(1)
  expect(held.getLatestNodeData("page-sectioning", "p2")!.data).toMatchObject({ text: "later" })
  holder.dispose()
  expect(() => held.getLatestNodeData("metadata", "book")).toThrow("released")
})

it("closes temporary typography scan rows after the held shared context is resolved", () => {
  const read = vi.fn(() => ({ version: 1, data: { pageWidth: 2 } }))
  const source = { getLatestNodeData: read } as unknown as Storage
  const holder = createStoryboardSourceObservations(source)
  const held = holder.storage(source)
  held.getLatestNodeData("positioned-text", "p1")
  holder.finishTypographyScan()
  expect(() => held.getLatestNodeData("positioned-text", "p1")).toThrow("compacted")
  expect(() => held.getLatestNodeData("positioned-text", "p2")).toThrow("compacted")
  expect(read).toHaveBeenCalledTimes(1)
  holder.dispose()
})

it("holds page membership, image lists and dimensions as isolated first observations and releases all access", () => {
  const pages = [{ pageId: "p1", pageNumber: 1, text: "first" }]
  const images = [{ imageId: "i1", width: 11, height: 12 }]
  const dimensions = { width: 21, height: 22 }
  const getPages = vi.fn(() => pages), getPageImages = vi.fn(() => images), getImageDimensions = vi.fn(() => dimensions)
  const source = { getPages, getPageImages, getImageDimensions } as unknown as Storage
  const holder = createStoryboardSourceObservations(source), held = holder.storage(source)
  const returnedPages = held.getPages(), returnedImages = held.getPageImages("p1"), returnedDimensions = held.getImageDimensions("i1")!
  returnedPages[0].text = "caller"; returnedImages[0].width = 99; returnedDimensions.width = 99
  pages.push({ pageId: "p2", pageNumber: 2, text: "later" }); images[0].width = 88; dimensions.width = 88
  expect(held.getPages()).toEqual([{ pageId: "p1", pageNumber: 1, text: "first" }])
  expect(held.getPageImages("p1")).toMatchObject([{ imageId: "i1", width: 11 }])
  expect(held.getImageDimensions("i1")).toEqual({ width: 21, height: 22 })
  expect(getPages).toHaveBeenCalledOnce(); expect(getPageImages).toHaveBeenCalledOnce(); expect(getImageDimensions).toHaveBeenCalledOnce()
  holder.dispose(); holder.dispose()
  expect(() => held.getPages()).toThrow("released")
  expect(() => held.getPageImages("p1")).toThrow("released")
  expect(() => held.getImageDimensions("i1")).toThrow("released")
})
