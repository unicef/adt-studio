import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { createBookStorage } from "@adt/storage"
import { onlySkippedPagesMissing, readSkippedPageIds, restoreRunPlan, writeSkippedPageIds } from "./page-skips.js"

let tmpDir = ""

afterEach(() => {
  if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true })
  tmpDir = ""
})

function bookWithPages(pageCount: number) {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "page-skips-"))
  const storage = createBookStorage("book", tmpDir)
  for (let pageNumber = 1; pageNumber <= pageCount; pageNumber++) {
    const pageId = `pg${String(pageNumber).padStart(3, "0")}`
    storage.putExtractedPage({
      pageId,
      pageNumber,
      text: "Page text",
      pageImage: { imageId: `${pageId}_page`, buffer: Buffer.from(pageId), format: "png", hash: `hash-${pageId}`, width: 800, height: 600 },
      images: [],
    })
  }
  return storage
}

describe("page skips", () => {
  it("saves the skipped pages as a new version only when the list changes", () => {
    const storage = bookWithPages(1)
    try {
      expect(readSkippedPageIds(storage)).toEqual([])
      writeSkippedPageIds(storage, ["pg002", "pg001", "pg002"])
      expect(readSkippedPageIds(storage)).toEqual(["pg001", "pg002"])
      const version = storage.getSelectedNodeVersion("page-skips", "book")
      writeSkippedPageIds(storage, ["pg001", "pg002"])
      expect(storage.getSelectedNodeVersion("page-skips", "book")).toBe(version)
      writeSkippedPageIds(storage, ["pg002"])
      expect(readSkippedPageIds(storage)).toEqual(["pg002"])
      expect(storage.getSelectedNodeVersion("page-skips", "book")).toBe((version ?? 0) + 1)
    } finally {
      storage.close()
    }
  })

  it("tells whether only skipped pages are missing Storyboard output", () => {
    const coverage = { complete: false, included: 3, rendered: 1, missingPages: ["pg002"], missingSections: [{ pageId: "pg003", sectionId: "pg003_sec001" }] }
    expect(onlySkippedPagesMissing(coverage, ["pg002", "pg003"])).toBe(true)
    expect(onlySkippedPagesMissing(coverage, ["pg002"])).toBe(false)
    expect(onlySkippedPagesMissing({ ...coverage, missingPages: [], missingSections: [] }, [])).toBe(true)
  })

  it("plans a restore from Sectioning when a page has no sectioning, catching up only the later stages the book ran, without changing the book", () => {
    const storage = bookWithPages(2)
    try {
      storage.putNodeData("page-sectioning", "pg001", { reasoning: "", sections: [] })
      storage.markStepStarted("image-captioning")
      storage.markStepCompleted("image-captioning")
      expect(restoreRunPlan(storage, ["pg001"])).toEqual({ fromStage: "storyboard", toStage: "captions", stages: ["storyboard", "captions"] })
      expect(storage.getStepRuns().find((run) => run.step === "image-captioning")?.status).toBe("done")
      expect(restoreRunPlan(storage, ["pg001", "pg002"])).toEqual({ fromStage: "sectioning", toStage: "captions", stages: ["sectioning", "storyboard", "captions"] })
    } finally {
      storage.close()
    }
  })
})
