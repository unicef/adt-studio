import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterAll, describe, expect, it, vi } from "vitest"

vi.mock("../source-assessment.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../source-assessment.js")>()
  return { ...actual, pageInputFromExtractedPage: vi.fn(actual.pageInputFromExtractedPage) }
})

import { createBookStorage, type Storage } from "@adt/storage"
import { CLIPPED_SPREAD, createClippedSpreadPdf } from "../../../pdf/src/__tests__/clipped-spread-pdf.fixture.js"
import { extractPDF } from "../pdf-extraction.js"
import { pageInputFromExtractedPage, pageInputFromStorage } from "../source-assessment.js"

/**
 * SPEC-0021: `raster-overlay-split` reads each raster's clip box. On a merged spread the
 * right-hand page's rasters are moved by the left page's width, and their clip boxes must
 * move with them. A real Extract of a real PDF, in spread mode.
 */
const SPREAD = "pg002003"
const collect = vi.mocked(pageInputFromExtractedPage)
const dirs: string[] = []
const open: Storage[] = []
afterAll(() => {
  for (const storage of open) storage.close()
  for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true })
})

describe("clip boxes on a merged spread", { timeout: 120_000 }, () => {
  it("places the right-hand page's clip box in the spread's coordinates, the same from memory and from storage", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "adt-source-assessment-spread-"))
    dirs.push(root)
    const pdfPath = path.join(root, "clipped-spread.pdf")
    fs.writeFileSync(pdfPath, createClippedSpreadPdf())
    const storage = createBookStorage("spread", root)
    open.push(storage)

    await extractPDF({ pdfPath, startPage: 1, endPage: 3, spreadMode: true }, storage, { emit: () => {} })
    expect(storage.getPages().map((page) => page.pageId)).toEqual(["pg001", SPREAD])

    const { pageWidth, pageHeight, placement, leftClip, rightClip } = CLIPPED_SPREAD
    // The signals are the extractor's own and are in no table: storage is handed them.
    const inMemory = collect.mock.results.map((result) => result.value as ReturnType<typeof pageInputFromExtractedPage>)
    expect(inMemory.map((page) => page.pageId)).toEqual(["pg001", SPREAD])
    const assessed = inMemory.find((page) => page.pageId === SPREAD)
    const stored = pageInputFromStorage(storage, SPREAD, assessed?.signals ?? null, { removeWatermarks: false })
    expect(stored).toMatchObject({ pageWidth: pageWidth * 2, pageHeight })

    const clipped = stored.images.filter((image) => image.renderMethod === "raster" && image.clipped)
      .sort((a, b) => (a.bounds?.x ?? 0) - (b.bounds?.x ?? 0))
    expect(clipped).toHaveLength(2)
    const [left, right] = clipped
    const near = (box: { x: number; y: number; width: number; height: number }) => ({
      x: expect.closeTo(box.x, 1), y: expect.closeTo(box.y, 1), width: expect.closeTo(box.width, 1), height: expect.closeTo(box.height, 1),
    })
    // The left-hand page keeps its own coordinates.
    expect(left?.bounds).toEqual(near(placement))
    expect(left?.clipBounds).toEqual(near(leftClip))
    // The right-hand page's raster and its clip box are both one page width further right.
    expect(right?.bounds).toEqual(near({ ...placement, x: placement.x + pageWidth }))
    expect(right?.clipBounds).toEqual(near({ ...rightClip, x: rightClip.x + pageWidth }))

    // What Extract assessed in memory is what a Reassess builds from storage.
    expect(assessed).toEqual(stored)
  })
})
