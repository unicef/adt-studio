import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterAll, describe, expect, it } from "vitest"
import { ExtractionAdmissionError, createBookStorage, readExtractionManifest, withBookWriter, type Storage } from "@adt/storage"
import { SourceAssessment, type ProgressEvent } from "@adt/types"
import { extractPDF } from "../pdf-extraction.js"
import { assertSourcePdfNotLocked, prepareExtractionAdmission } from "../extraction-admission.js"
import { pageInputFromStorage, producerFamilyOf } from "../source-assessment.js"
import { assessSourceFromStorage } from "../source-reassess.js"
import { runFullPipeline } from "../pipeline-dag.js"
// The PDFs are built by the fixture of `@adt/pdf`'s own tests: a locked or layered PDF
// cannot be told from its bytes, so none is committed.
import {
  createContainerPdf,
  createEncryptedPdf,
  createLayeredPdf,
  createPlainPdf,
  createStampedPdf,
  STAMPED_PAGES,
} from "../../../pdf/src/__tests__/source-document-pdf.fixture.js"

/**
 * SPEC-0021 PR 3c: what Extract reads from the document itself (permissions,
 * structure, producer), and the refusal of a PDF that needs a password.
 */
const dirs: string[] = []
const open: Storage[] = []
afterAll(() => {
  for (const storage of open) storage.close()
  for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true })
})

const LOCKED = () => createEncryptedPdf({ userPassword: "secret", allow: ["print", "copy", "accessibility"] })

/** A folder with `pdf` in it, and a new empty book beside it. */
function book(pdf: Buffer) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "adt-source-document-"))
  dirs.push(root)
  const pdfPath = path.join(root, "source.pdf")
  fs.writeFileSync(pdfPath, pdf)
  const storage = createBookStorage("book", root)
  open.push(storage)
  const events: ProgressEvent[] = []
  return {
    root, pdfPath, storage, events, dir: path.join(root, "book"),
    extract: (options: { removeWatermarks?: boolean } = {}) =>
      extractPDF({ pdfPath, ...options }, storage, { emit: (event) => { events.push(event) } }),
  }
}
type Book = ReturnType<typeof book>

const node = (b: Book) => SourceAssessment.parse(b.storage.getLatestNodeData("source-assessment", "book")?.data)
const finding = (b: Book, kind: string) => node(b).findings.find((entry) => entry.kind === kind)
const notEvaluated = (b: Book) => node(b).summary.incomplete.map((entry) => entry.kind)
const DOCUMENT_KINDS = ["pdf-encrypted", "optional-content", "pdf-container"]

/** Every file of the book directory with its bytes, less the writer's own files. */
function filesOf(dir: string): Record<string, string> {
  const result: Record<string, string> = {}
  const walk = (current: string) => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      if (entry.name.startsWith(".book-writer") || entry.name.endsWith(".lock")) continue
      const file = path.join(current, entry.name)
      if (entry.isDirectory()) walk(file)
      else result[path.relative(dir, file)] = fs.readFileSync(file).toString("base64")
    }
  }
  if (fs.existsSync(dir)) walk(dir)
  return result
}

describe("what Extract reads from the document", { timeout: 120_000 }, () => {
  it("a plain PDF has its document kinds evaluated, with no finding", async () => {
    const b = book(createPlainPdf())
    expect(await b.extract()).toBe("extracted")
    expect(node(b).source).toMatchObject({
      permissions: { copy: true, accessibility: true, print: true },
      structure: { layers: 0, layersOffByDefault: 0, xfa: false, needsRendering: false, portfolio: false, embeddedFiles: 0, tagged: false, repaired: false, layerNames: [] },
      encryption: null,
    })
    expect(notEvaluated(b).filter((kind) => DOCUMENT_KINDS.includes(kind))).toEqual([])
    for (const kind of DOCUMENT_KINDS) expect(finding(b, kind), kind).toBeUndefined()
  })

  it("AC-10: a PDF with an owner password and restricted permissions extracts normally and reports them", async () => {
    const b = book(createEncryptedPdf({ allow: ["print"] }))
    expect(await b.extract()).toBe("extracted")
    expect(readExtractionManifest(b.dir)?.status).toBe("complete")
    expect(b.storage.getPages()).toHaveLength(2)
    expect(finding(b, "pdf-encrypted")).toMatchObject({ severity: "info", params: { copy: false, accessibility: false, print: true } })
    expect(node(b).source.encryption).toMatch(/AES/)
  })

  it("AC-21: reports the layers of a PDF with optional content", async () => {
    const b = book(createLayeredPdf())
    expect(await b.extract()).toBe("extracted")
    const layers = finding(b, "optional-content")
    expect(layers).toMatchObject({ severity: "warning", params: { layers: 2, off: 1 } })
    expect([...(layers!.params.names as string[])].sort()).toEqual(["English", "Print only"])
  })

  it("AC-21: a portfolio and a form that needs rendering are critical, a static form a warning, attachments alone info", async () => {
    const cases: Array<[Parameters<typeof createContainerPdf>[0], string, Record<string, unknown>]> = [
      [{ portfolio: true }, "critical", { form: "none", portfolio: true, attachments: 0 }],
      [{ xfa: true, needsRendering: true }, "critical", { form: "dynamic", portfolio: false, attachments: 0 }],
      [{ xfa: true }, "warning", { form: "static", portfolio: false, attachments: 0 }],
      [{ attachments: 2 }, "info", { form: "none", portfolio: false, attachments: 2 }],
    ]
    for (const [options, severity, params] of cases) {
      const b = book(createContainerPdf(options))
      expect(await b.extract()).toBe("extracted")
      expect(finding(b, "pdf-container"), JSON.stringify(options)).toMatchObject({ severity, params })
    }
  })
})

/** A Reassess of the book, from storage alone. */
function reassess(b: Book) {
  const { editingLanguage, segmentationEnabled } = node(b).settings
  return assessSourceFromStorage(b.storage, b.dir, {
    trigger: "reassess",
    settings: { editingLanguage, segmentationEnabled },
    extractionSettings: () => { throw new Error("the version records them") },
    pdf: () => { throw new Error("the version records it") },
  })
}

describe("AC-44: a text-layer stamp is reported with watermark removal off", { timeout: 120_000 }, () => {
  const STAMPED_IDS = STAMPED_PAGES.map((page) => `pg${String(page).padStart(3, "0")}`)

  it("the stamped pages carry the count, and the finding recommends removal", async () => {
    const b = book(createStampedPdf())
    expect(await b.extract()).toBe("extracted")
    const assessment = node(b)
    expect(finding(b, "watermark-detected")).toMatchObject({
      severity: "warning",
      pageIds: STAMPED_IDS,
      params: { pages: 4 },
      recommendation: { type: "setting", key: "remove_watermarks", value: true },
    })
    expect(notEvaluated(b)).not.toContain("watermark-detected")
    expect(assessment.summary.coverage).toBe("complete")
  })

  it("a Reassess reads the stored count: the finding stays", async () => {
    const b = book(createStampedPdf())
    expect(await b.extract()).toBe("extracted")
    // Without opening the PDF: the version names what it was assessed from.
    fs.rmSync(b.pdfPath)
    const written = reassess(b)
    expect(written.assessment.pages.map((page) => page.signals?.textWatermarkSignatures))
      .toEqual(node(b).pages.map((page) => page.signals?.textWatermarkSignatures))
    expect(written.assessment.findings.find((entry) => entry.kind === "watermark-detected"))
      .toMatchObject({ severity: "warning", pageIds: STAMPED_IDS, params: { pages: 4 } })
    expect(written.assessment.summary.incomplete.map((entry) => entry.kind)).not.toContain("watermark-detected")
  })

  it("signals written before the count existed leave the kind not evaluated for the page", async () => {
    const b = book(createStampedPdf())
    expect(await b.extract()).toBe("extracted")
    const page = node(b).pages.find((entry) => entry.pageId === "pg001")!
    const { textWatermarkSignatures: _count, ...older } = page.signals!
    expect(pageInputFromStorage(b.storage, "pg001", page.signals, { removeWatermarks: false }).watermark)
      .toEqual({ textSignatures: 1, cleanedImages: 0 })
    expect(pageInputFromStorage(b.storage, "pg001", older, { removeWatermarks: false }).watermark).toBeNull()
    expect(pageInputFromStorage(b.storage, "pg001", null, { removeWatermarks: false }).watermark).toBeNull()

    // A version written before PR 3c: every page's signals without the count.
    const stored = node(b)
    const before = SourceAssessment.parse({
      ...stored,
      pages: stored.pages.map((entry) => {
        const { textWatermarkSignatures: _drop, ...signals } = entry.signals!
        return { ...entry, signals }
      }),
    })
    b.storage.putNodeData("source-assessment", "book", before)
    const written = reassess(b)
    expect(written.assessment.summary.incomplete).toContainEqual({ kind: "watermark-detected", reason: "no-signals", pageIds: before.pages.map((entry) => entry.pageId) })
    expect(written.assessment.findings.find((entry) => entry.kind === "watermark-detected")).toBeUndefined()
  })

  it("with removal on, the finding says what was removed and the signals carry no count", async () => {
    const b = book(createStampedPdf())
    expect(await b.extract({ removeWatermarks: true })).toBe("extracted")
    // As before PR 3c (#1360): the removal-on record is the debug record, which holds the
    // book's signatures on every page, so all six pages are counted, not only the
    // four stamped ones. A known limit of the removal-on report, left as it was.
    expect(finding(b, "watermark-detected")).toMatchObject({
      severity: "info", params: { removedText: 6, removedImage: 0 },
    })
    for (const page of node(b).pages) expect(page.signals, page.pageId).not.toHaveProperty("textWatermarkSignatures")
  })
})

describe("producerFamilyOf", () => {
  it.each([
    ["Adobe PDF Library 17.0", "Adobe InDesign 19.5 (Macintosh)", "indesign"],
    ["Adobe PDF library 15.00", "Adobe Illustrator 27.0 (Windows)", "illustrator"],
    ["Microsoft® Word for Microsoft 365", "Microsoft® Word for Microsoft 365", "office"],
    ["LibreOffice 7.4", "Writer", "office"],
    ["macOS Version 13.4 Quartz PDFContext", "PowerPoint", "office"],
    ["Canva", "Canva", "web-design"],
    ["Skia/PDF m120", "Figma", "web-design"],
    ["ABBYY FineReader PDF 15", null, "scanner"],
    ["Adobe Acrobat Pro (64-bit) 23 Paper Capture Plug-in", "Canon iR-ADV C5535", "scanner"],
    [null, "HP Scan", "scanner"],
    ["OCRmyPDF 14.0.1", "ocrmypdf 14.0.1 / Tesseract OCR-PDF 5.3.0", "scanner"],
    ["Acrobat Distiller 9.0", "InPage Urdu Professional", "inpage"],
    ["Skia/PDF m120", null, "other"],
    // A name that only contains a family's name is not that family.
    ["Findesign Studio 2", null, "other"],
    ["Adobe PDF Library 17.0", null, "other"],
    [null, null, "other"],
    ["", "  ", "other"],
  ] as const)("producer %j, creator %j: %s", (producer, creator, family) => {
    expect(producerFamilyOf(producer, creator)).toBe(family)
  })

  it("reads the creator first: the application the book was made in, not the library that wrote the file", () => {
    // Scanned pages placed in InDesign and exported from there.
    expect(producerFamilyOf("ABBYY FineReader", "Adobe InDesign 18.0")).toBe("indesign")
    // A word that only contains a family's name is not that family.
    expect(producerFamilyOf("Scandinavian PDF Tools", null)).toBe("other")
    expect(producerFamilyOf("Canvas Draw 6", null)).toBe("other")
  })

  it("an Extract records the family with the producer and the creator", async () => {
    const b = book(createPlainPdf({ creator: "Adobe InDesign 19.0 (Windows)" }))
    await b.extract()
    expect(node(b).source).toMatchObject({ creator: "Adobe InDesign 19.0 (Windows)", producerFamily: "indesign" })
  })
})

describe("AC-10: a PDF that needs a password", { timeout: 120_000 }, () => {
  it("is refused by admission with its own code, before anything is written", () => {
    const b = book(LOCKED())
    const before = filesOf(b.dir)
    let thrown: unknown
    try {
      withBookWriter(b.dir, () => prepareExtractionAdmission(b.dir, { pdfPath: b.pdfPath }))
    } catch (error) {
      thrown = error
    }
    expect(thrown).toBeInstanceOf(ExtractionAdmissionError)
    expect(thrown).toMatchObject({ code: "EXTRACTION_PASSWORD_REQUIRED" })
    expect(String((thrown as Error).message)).not.toContain(b.pdfPath)
    expect(filesOf(b.dir)).toEqual(before)
  })

  it("is refused by a direct extractPDF call: no manifest, no extract step, no page and no node", async () => {
    const b = book(LOCKED())
    await expect(b.extract()).rejects.toMatchObject({ code: "EXTRACTION_PASSWORD_REQUIRED" })
    expect(readExtractionManifest(b.dir)).toBeNull()
    expect(b.events).toEqual([])
    expect(b.storage.getPages()).toEqual([])
    expect(b.storage.getLatestNodeData("source-assessment", "book")).toBeNull()
    expect(b.storage.getLatestNodeData("metadata", "book")).toBeNull()
    expect(fs.existsSync(path.join(b.dir, "book.pdf"))).toBe(false)
  })

  it("(iv) in place of the PDF a complete extraction recorded, it is refused as a changed source and the book is untouched", async () => {
    const b = book(createPlainPdf())
    expect(await b.extract()).toBe("extracted")
    const before = filesOf(b.dir)
    fs.writeFileSync(b.pdfPath, LOCKED())
    await expect(b.extract()).rejects.toMatchObject({ code: "EXTRACTION_SOURCE_CHANGED" })
    expect(filesOf(b.dir)).toEqual(before)
  })

  it("is refused by the CLI's check before a new book is reserved", async () => {
    const b = book(LOCKED())
    await expect(runFullPipeline({ label: "new-book", booksRoot: b.root, pdfPath: b.pdfPath } as Parameters<typeof runFullPipeline>[0]))
      .rejects.toMatchObject({ code: "EXTRACTION_PASSWORD_REQUIRED" })
    expect(fs.existsSync(path.join(b.root, "new-book"))).toBe(false)
  })

  describe("assertSourcePdfNotLocked", () => {
    it("throws the admission error for a PDF that needs a password", () => {
      const b = book(LOCKED())
      expect(() => assertSourcePdfNotLocked(b.pdfPath)).toThrow(ExtractionAdmissionError)
      expect(() => assertSourcePdfNotLocked(b.pdfPath)).toThrow("EXTRACTION_PASSWORD_REQUIRED")
    })

    it("reports nothing else: every other unreadable input stays with admission", () => {
      const b = book(createPlainPdf())
      expect(() => assertSourcePdfNotLocked(b.pdfPath)).not.toThrow()
      fs.writeFileSync(b.pdfPath, createEncryptedPdf({ allow: [] }))
      expect(() => assertSourcePdfNotLocked(b.pdfPath)).not.toThrow()
      fs.writeFileSync(b.pdfPath, "this is not a PDF")
      expect(() => assertSourcePdfNotLocked(b.pdfPath)).not.toThrow()
      fs.writeFileSync(b.pdfPath, "")
      expect(() => assertSourcePdfNotLocked(b.pdfPath)).not.toThrow()
      expect(() => assertSourcePdfNotLocked(path.join(b.root, "missing.pdf"))).not.toThrow()
    })
  })
})
