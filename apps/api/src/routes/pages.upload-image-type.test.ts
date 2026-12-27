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

  it("identifies the type from the bytes when the declared type is wrong", async () => {
    const res = await upload(png, "application/octet-stream")
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ imageId: `${pageId}_upload1`, width: 2, height: 3 })
    expect(uploadedFiles()).toEqual([`${pageId}_upload1.png`])
  })
})
