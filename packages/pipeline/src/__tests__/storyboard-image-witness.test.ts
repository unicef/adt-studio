import { describe, expect, it, vi } from "vitest"
import type { Storage } from "@adt/storage"
import { assertStoryboardImageWitness, createStoryboardImageWitness, createStoryboardImageWitnesses } from "../storyboard-image-witness.js"

function fixture() {
  const images = new Map([["selected", "image bytes"], ["unused", "unused bytes"]])
  const pages = new Map([["source", "page bytes"]])
  const get = (map: Map<string, string>, id: string) => {
    if (!map.has(id)) throw new Error("missing asset")
    return map.get(id)!
  }
  const storage = { getImageBase64: (id: string) => get(images, id), getPageImageBase64: (id: string) => get(pages, id) } as Storage
  return { storage, images, pages }
}

describe("operation-owned physical image witness", () => {
  it("accepts unchanged consumed bytes and ignores unrelated assets", () => {
    const { storage, images } = fixture(), capture = createStoryboardImageWitness(storage)
    expect(capture.image("selected")).toBe("image bytes")
    const witness = capture.snapshot()
    images.set("unused", "changed unrelated bytes")
    expect(() => assertStoryboardImageWitness(storage, witness)).not.toThrow()
    expect(Object.isFrozen(witness)).toBe(true)
    expect(Object.isFrozen(witness[0])).toBe(true)
  })
  it.each(["change", "delete"])("rejects a physical image %s without needing a node-version change", action => {
    const { storage, images } = fixture(), capture = createStoryboardImageWitness(storage)
    capture.image("selected")
    const witness = capture.snapshot()
    if (action === "delete") images.delete("selected"); else images.set("selected", "replacement bytes")
    expect(() => assertStoryboardImageWitness(storage, witness)).toThrow("Image inputs changed")
  })
  it("returns the same captured bytes when input collection requests an asset twice", () => {
    const { storage, images } = fixture(), capture = createStoryboardImageWitness(storage)
    expect(capture.image("selected")).toBe("image bytes")
    images.set("selected", "new bytes")
    expect(capture.image("selected")).toBe("image bytes")
    expect(() => assertStoryboardImageWitness(storage, capture.snapshot())).toThrow("Image inputs changed")
  })
  it("guards source page pixels independently of extracted image ids", () => {
    const { storage, pages } = fixture(), capture = createStoryboardImageWitness(storage)
    capture.page("source")
    const witness = capture.snapshot()
    pages.set("source", "replacement source pixels")
    expect(() => assertStoryboardImageWitness(storage, witness)).toThrow("Image inputs changed")
  })
  it("guards a missing reference becoming readable after capture", () => {
    const { storage, images } = fixture(), capture = createStoryboardImageWitness(storage)
    expect(() => capture.image("missing")).toThrow("missing asset")
    const witness = capture.snapshot()
    expect(() => assertStoryboardImageWitness(storage, witness)).not.toThrow()
    images.set("missing", "new bytes")
    expect(() => assertStoryboardImageWitness(storage, witness)).toThrow("Image inputs changed")
  })
})


describe("page-scoped witnesses sharing an operation's held bytes", () => {
  it("does not attach a failed page's missing-image evidence to another page", () => {
    const { storage, images } = fixture()
    const operation = createStoryboardImageWitnesses(storage)
    const failed = operation.forPage("p1"), accepted = operation.forPage("p2")
    expect(() => failed.storage.getImageBase64("missing")).toThrow("missing asset")
    accepted.storage.getImageBase64("selected")
    images.set("missing", "now available")
    expect(() => assertStoryboardImageWitness(storage, failed.snapshot())).toThrow("Image inputs changed")
    expect(() => assertStoryboardImageWitness(storage, accepted.snapshot())).not.toThrow()
    expect(accepted.snapshot().map(entry => entry.id)).toEqual(["selected"])
  })
  it("shares first bytes but records consumption separately for every page", () => {
    const { storage, images } = fixture()
    const read = vi.spyOn(storage, "getImageBase64")
    const operation = createStoryboardImageWitnesses(storage)
    const p1 = operation.forPage("p1"), p2 = operation.forPage("p2")
    expect(read).not.toHaveBeenCalled()
    expect(operation.forPage("p1")).toBe(p1)
    expect(p1.storage.getImageBase64("selected")).toBe("image bytes")
    images.set("selected", "changed after first consumption")
    expect(p2.storage.getImageBase64("selected")).toBe("image bytes")
    expect(read).toHaveBeenCalledTimes(1)
    expect(p1.snapshot()).toEqual(p2.snapshot())
    for (const page of [p1, p2]) expect(() => assertStoryboardImageWitness(storage, page.snapshot())).toThrow("Image inputs changed")
  })
  it("holds a shared failure and keeps unused pages free of evidence", () => {
    const { storage, images } = fixture()
    const read = vi.spyOn(storage, "getImageBase64")
    const operation = createStoryboardImageWitnesses(storage)
    expect(() => operation.forPage("p1").storage.getImageBase64("missing")).toThrow("missing asset")
    images.set("missing", "later bytes")
    expect(() => operation.forPage("p2").storage.getImageBase64("missing")).toThrow("missing asset")
    expect(read).toHaveBeenCalledTimes(1)
    expect(operation.forPage("unused").snapshot()).toEqual([])
    expect(operation.forPage("p2").snapshot()).toEqual([{ kind: "image", id: "missing", digest: null }])
  })
  it("keeps image and source-page keys distinct and snapshots stable", () => {
    const { storage, images, pages } = fixture()
    images.set("same", "image"); pages.set("same", "page")
    const page = createStoryboardImageWitnesses(storage).forPage("p1")
    expect(page.storage.getImageBase64("same")).toBe("image")
    const before = page.snapshot()
    expect(page.storage.getPageImageBase64("same")).toBe("page")
    expect(before).toHaveLength(1)
    expect(page.snapshot()).toHaveLength(2)
    expect(Object.isFrozen(before)).toBe(true)
  })
})

it("releases operation bytes terminally without reviving retained page facades", () => {
  const { storage } = fixture()
  const read = vi.spyOn(storage, "getImageBase64")
  const operation = createStoryboardImageWitnesses(storage)
  const page = operation.forPage("p1")
  expect(page.image("selected")).toBe("image bytes")
  const compact = page.snapshot()
  operation.dispose()
  operation.dispose()
  expect(() => operation.forPage("p1")).toThrow("released")
  expect(() => page.image("selected")).toThrow("released")
  expect(read).toHaveBeenCalledTimes(1)
  expect(() => assertStoryboardImageWitness(storage, compact)).not.toThrow()
})


it("shares fixed first digests across pages without permitting later byte acquisition", () => {
  const { storage, images } = fixture()
  const read = vi.spyOn(storage, "getImageBase64")
  const operation = createStoryboardImageWitnesses(storage)
  const p1 = operation.forPage("p1"), p2 = operation.forPage("p2")
  const expected = createStoryboardImageWitness(storage)
  expected.image("selected")
  read.mockClear()
  const digest = p1.digestImage("selected")
  expect(digest).toBe(expected.snapshot()[0].digest)
  expect(() => assertStoryboardImageWitness(storage, p1.snapshot())).not.toThrow()
  read.mockClear()
  images.set("selected", "changed after first digest")
  expect(p2.digestImage("selected")).toBe(digest)
  expect(p2.snapshot()).toEqual(p1.snapshot())
  expect(operation.forPage("unused").snapshot()).toEqual([])
  expect(() => p2.image("selected")).toThrow("cannot be reacquired")
  expect(read).not.toHaveBeenCalled()
  expect(() => assertStoryboardImageWitness(storage, p2.snapshot())).toThrow("Image inputs changed")
  operation.dispose()
  expect(() => p1.digestImage("selected")).toThrow("released")
})

it("keeps a compact first failure after repair and isolates its page witness", () => {
  const { storage, images } = fixture()
  const read = vi.spyOn(storage, "getImageBase64")
  const operation = createStoryboardImageWitnesses(storage)
  const p1 = operation.forPage("p1"), p2 = operation.forPage("p2")
  expect(() => p1.digestImage("missing")).toThrow("missing asset")
  images.set("missing", "repaired")
  expect(() => p1.digestImage("missing")).toThrow("missing asset")
  expect(() => p1.image("missing")).toThrow("missing asset")
  expect(read).toHaveBeenCalledTimes(1)
  p2.digestImage("selected")
  expect(() => assertStoryboardImageWitness(storage, p2.snapshot())).not.toThrow()
  expect(() => assertStoryboardImageWitness(storage, p1.snapshot())).toThrow("Image inputs changed")
})

it("does not compact bytes already needed by a reflowable page", () => {
  const { storage, images } = fixture()
  const read = vi.spyOn(storage, "getImageBase64")
  const page = createStoryboardImageWitnesses(storage).forPage("p1")
  expect(page.image("selected")).toBe("image bytes")
  const digest = page.digestImage("selected")
  images.set("selected", "changed")
  expect(page.digestImage("selected")).toBe(digest)
  expect(page.image("selected")).toBe("image bytes")
  expect(read).toHaveBeenCalledTimes(1)
})
