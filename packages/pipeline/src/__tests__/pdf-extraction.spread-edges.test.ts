import { describe, it, expect, afterEach, vi } from "vitest"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import type { ExtractedPage } from "@adt/pdf"
import { createBookStorage } from "@adt/storage"
import { extractPDF } from "../pdf-extraction.js"
import { detectSpreads } from "../spread-detection.js"

// Lets a test replace the pixel signals the extractor hands the pipeline, and
// counts how often the pipeline falls back to decoding the page PNG.
const pdf = vi.hoisted(() => ({
  transform: (page: unknown): unknown => page,
  pngDecodes: 0,
  pngEdges: [] as Array<{ leftEdge: number[]; rightEdge: number[] }>,
}))
vi.mock("@adt/pdf", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@adt/pdf")>()
  return {
    ...actual,
    samplePageEdges: (...args: Parameters<typeof actual.samplePageEdges>) => {
      pdf.pngDecodes++
      const edges = actual.samplePageEdges(...args)
      pdf.pngEdges.push(edges)
      return edges
    },
    extractPdfStream: (...args: Parameters<typeof actual.extractPdfStream>) => {
      const result = actual.extractPdfStream(...args)
      return {
        ...result,
        pages: (async function* () {
          for await (const page of result.pages) yield pdf.transform(page) as ExtractedPage
        })(),
      }
    },
  }
})

const RAVEN_PDF = path.resolve(import.meta.dirname, "../../../../tests/fixtures/raven.pdf")
/** A textured strip: identical on both sides of every seam, so every pair reads as a spread. */
const TEXTURED = Array.from({ length: 48 }, (_, i) => (i % 2 ? 30 : 220))

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true })
  dirs.length = 0
  pdf.transform = (page) => page
  pdf.pngDecodes = 0
  pdf.pngEdges = []
})

async function extractRaven(): Promise<{ suggestions: unknown; pages: ExtractedPage[] }> {
  const booksRoot = fs.mkdtempSync(path.join(os.tmpdir(), "adt-pipeline-edges-"))
  dirs.push(booksRoot)
  const pages: ExtractedPage[] = []
  const transform = pdf.transform
  pdf.transform = (page) => {
    const seen = transform(page) as ExtractedPage
    pages.push(seen)
    return seen
  }
  const storage = createBookStorage("edges", booksRoot)
  try {
    await extractPDF({ pdfPath: RAVEN_PDF }, storage, { emit() {} })
    return { suggestions: storage.getLatestNodeData("spread-suggestions", "book")?.data, pages }
  } finally {
    storage.close()
  }
}

describe("extractPDF spread suggestions", () => {
  it("AC-18: takes the edge samples from the pixmap pass, without decoding a page PNG", { timeout: 120_000 }, async () => {
    const { pages } = await extractRaven()
    expect(pages).toHaveLength(12)
    expect(pages.every((page) => page.pagePixels)).toBe(true)
    expect(pdf.pngDecodes).toBe(0)
  })

  it("AC-18: suggestions follow the extractor's edge samples", { timeout: 120_000 }, async () => {
    pdf.transform = (page) => {
      const real = page as ExtractedPage
      return { ...real, pagePixels: real.pagePixels && { ...real.pagePixels, leftEdge: TEXTURED, rightEdge: TEXTURED } }
    }
    const { suggestions, pages } = await extractRaven()
    const expected = detectSpreads(pages.map((page) => ({
      pageNumber: page.pageNumber, leftEdge: TEXTURED, rightEdge: TEXTURED, textLength: page.text?.length ?? 0,
    })))
    expect(expected.length).toBeGreaterThan(0)
    expect(suggestions).toEqual({ suggestions: expected })
    expect(pdf.pngDecodes).toBe(0)
  })

  it("falls back to decoding the page PNG when a page has no pixel signals", { timeout: 120_000 }, async () => {
    pdf.transform = (page) => ({ ...(page as ExtractedPage), pagePixels: null })
    const { suggestions, pages } = await extractRaven()
    expect(pdf.pngDecodes).toBe(12)
    const expected = detectSpreads(pages.map((page, index) => ({
      pageNumber: page.pageNumber, ...pdf.pngEdges[index], textLength: page.text?.length ?? 0,
    })))
    expect(suggestions).toEqual({ suggestions: expected })
  })
})
