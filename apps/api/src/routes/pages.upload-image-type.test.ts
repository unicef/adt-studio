import { describe, it, expect, beforeEach, afterEach } from "vitest"
import fs from "node:fs"
import path from "node:path"
import os from "node:os"
import { Hono } from "hono"
import { createBookStorage, openBookDb } from "@adt/storage"
import { errorHandler } from "../middleware/error-handler.js"
import { createPageRoutes } from "./pages.js"

const label = "upload-type-book"
const pageId = `${label}_p1`

// PNG header: 2×3.
const png = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x02,
  0x00, 0x00, 0x00, 0x03,
  0x08, 0x02, 0x00, 0x00, 0x00,
  0xfd, 0xd4, 0x9a, 0x73,
])

// JPEG: SOI, JFIF APP0, SOF0 declaring 5 wide × 4 high, EOI.
const jpeg = Buffer.from([
  0xff, 0xd8,
  0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00,
  0xff, 0xc0, 0x00, 0x11, 0x08, 0x00, 0x04, 0x00, 0x05, 0x03, 0x01, 0x22, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01,
  0xff, 0xd9,
])

// A frame header (SOFn) declaring 5 wide × 4 high.
const frameHeader = (marker: number) => [0xff, marker, 0x00, 0x11, 0x08, 0x00, 0x04, 0x00, 0x05, 0x03, 0x01, 0x22, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01]
// SOI, the given segments, EOI.
const jpegWith = (...segments: number[][]) => Buffer.from([0xff, 0xd8, ...segments.flat(), 0xff, 0xd9])

const gif = Buffer.from("GIF89a\x01\x00\x01\x00\x80\x00\x00\x00\x00\x00\xff\xff\xff;", "latin1")

// RIFF....WEBPVP8 header.
const webp = Buffer.concat([Buffer.from("RIFF"), Buffer.from([0x1a, 0, 0, 0]), Buffer.from("WEBPVP8 "), Buffer.alloc(16)])

describe("POST /books/:label/images/upload image type", () => {
  let tmpDir: string
  let app: Hono

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "pages-upload-type-"))
    const globalConfigPath = path.join(tmpDir, "global-config.yaml")
    fs.writeFileSync(globalConfigPath, "structure_types: {}\nrole_types: {}\n")
    const storage = createBookStorage(label, tmpDir)
    try {
      storage.putExtractedPage({
        pageId,
        pageNumber: 1,
        text: "",
        pageImage: { imageId: `${pageId}_page`, buffer: Buffer.from("page"), format: "png", hash: pageId, width: 800, height: 600 },
        images: [],
      })
    } finally {
      storage.close()
    }
    app = new Hono()
    app.onError(errorHandler)
    app.route("/api", createPageRoutes(tmpDir, tmpDir, tmpDir, globalConfigPath))
  })

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  function upload(bytes: Buffer, declaredType: string) {
    const form = new FormData()
    form.append("image", new Blob([bytes], { type: declaredType }), "upload")
    form.append("pageId", pageId)
    return app.request(`/api/books/${label}/images/upload`, { method: "POST", body: form })
  }

  function uploadedRows() {
    const db = openBookDb(path.join(tmpDir, label, `${label}.db`))
    try {
      return db.all("SELECT image_id, path, width, height FROM images WHERE source = 'upload'")
    } finally {
      db.close()
    }
  }

  function uploadedFiles() {
    const imagesDir = path.join(tmpDir, label, "images")
    if (!fs.existsSync(imagesDir)) return []
    return fs.readdirSync(imagesDir).filter((f) => f.includes("_upload"))
  }

  it.each([
    ["a GIF declared as image/gif", gif, "image/gif", "IMAGE_TYPE_UNSUPPORTED"],
    ["a WebP declared as image/webp", webp, "image/webp", "IMAGE_TYPE_UNSUPPORTED"],
    ["a GIF declared as image/png", gif, "image/png", "IMAGE_TYPE_UNSUPPORTED"],
    ["a GIF declared as image/jpeg", gif, "image/jpeg", "IMAGE_TYPE_UNSUPPORTED"],
    ["a file cut off inside the PNG signature", png.subarray(0, 4), "image/png", "IMAGE_TYPE_UNSUPPORTED"],
    ["a PNG with only its signature", png.subarray(0, 8), "image/png", "IMAGE_DIMENSIONS_UNREADABLE"],
    ["a JPEG with only its signature", jpeg.subarray(0, 3), "image/jpeg", "IMAGE_DIMENSIONS_UNREADABLE"],
    ["an empty file", Buffer.alloc(0), "image/png", "IMAGE_TYPE_UNSUPPORTED"],
    ["a PNG whose first chunk is not IHDR", Buffer.concat([png.subarray(0, 8), Buffer.alloc(16, 0x41)]), "image/png", "IMAGE_DIMENSIONS_UNREADABLE"],
    ["a JPEG without a frame header", jpegWith(), "image/jpeg", "IMAGE_DIMENSIONS_UNREADABLE"],
    ["a JPEG cut off inside its frame header", jpeg.subarray(0, 27), "image/jpeg", "IMAGE_DIMENSIONS_UNREADABLE"],
    ["a JPEG cut off inside a segment before the frame header", jpeg.subarray(0, 12), "image/jpeg", "IMAGE_DIMENSIONS_UNREADABLE"],
  ])("refuses %s with 400 and stores nothing", async (_name, bytes, declaredType, code) => {
    const res = await upload(bytes, declaredType)
    expect(res.status).toBe(400)
    expect((await res.json()).code).toBe(code)
    expect(uploadedRows()).toEqual([])
    expect(uploadedFiles()).toEqual([])
  })

  it("stores a PNG as .png with its dimensions", async () => {
    const res = await upload(png, "image/png")
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ imageId: `${pageId}_upload1`, width: 2, height: 3 })
    expect(uploadedFiles()).toEqual([`${pageId}_upload1.png`])
  })

  it("stores a JPEG as .jpg with its dimensions", async () => {
    const res = await upload(jpeg, "image/jpeg")
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ imageId: `${pageId}_upload1`, width: 5, height: 4 })
    expect(uploadedFiles()).toEqual([`${pageId}_upload1.jpg`])
  })

  it("reads a JPEG's size from its frame header, not from frame-like bytes in an earlier segment", async () => {
    // An APP1 segment (an EXIF thumbnail, say) holding FF C0 bytes that declare 2000 × 1000.
    const app1 = [0xff, 0xe1, 0x00, 0x0e, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x03, 0xe8, 0x07, 0xd0, 0x00, 0x00, 0x00]
    const res = await upload(jpegWith(app1, frameHeader(0xc0)), "image/jpeg")
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ imageId: `${pageId}_upload1`, width: 5, height: 4 })
  })

  it.each([
    ["SOF1", 0xc1], ["SOF2", 0xc2], ["SOF3", 0xc3], ["SOF5", 0xc5], ["SOF6", 0xc6], ["SOF7", 0xc7],
    ["SOF9", 0xc9], ["SOF10", 0xca], ["SOF11", 0xcb], ["SOF13", 0xcd], ["SOF14", 0xce], ["SOF15", 0xcf],
  ])("reads a JPEG's size from an %s frame header", async (_name, marker) => {
    const res = await upload(jpegWith(frameHeader(marker)), "image/jpeg")
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ imageId: `${pageId}_upload1`, width: 5, height: 4 })
  })

  it("skips table segments, standalone markers and fill bytes before the frame header", async () => {
    // DHT, DAC and DQT segments laid out like a frame header declaring 2000 × 1000.
    const table = (marker: number) => [0xff, marker, 0x00, 0x07, 0x08, 0x03, 0xe8, 0x07, 0xd0]
    const res = await upload(
      jpegWith(table(0xc4), table(0xcc), table(0xdb), [0xff, 0x01, 0xff, 0xd0, 0xff, 0xff], frameHeader(0xc0)),
      "image/jpeg",
    )
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ imageId: `${pageId}_upload1`, width: 5, height: 4 })
  })

  it("identifies the type from the bytes when the declared type is wrong", async () => {
    const res = await upload(png, "application/octet-stream")
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ imageId: `${pageId}_upload1`, width: 2, height: 3 })
    expect(uploadedFiles()).toEqual([`${pageId}_upload1.png`])
  })
})
