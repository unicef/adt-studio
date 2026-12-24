import { describe, it, expect, vi, afterEach } from "vitest";
import mupdf from "mupdf";
import { countPdfPages, extractPages, extractPdf, extractPdfStream, renderPdfCover } from "../extract.js";
import { PdfPasswordRequiredError, readSourceDocument } from "../source-document.js";
import {
  createContainerPdf,
  createDamagedPdf,
  createEncryptedPdf,
  createLayeredPdf,
  createPlainPdf,
} from "./source-document-pdf.fixture.js";

const NOTHING_SPECIAL = {
  layers: 0, layersOffByDefault: 0, xfa: false, needsRendering: false, portfolio: false,
  embeddedFiles: 0, tagged: false, repaired: false, layerNames: [],
};
const EVERYTHING_ALLOWED = { copy: true, accessibility: true, print: true };

function read(pdf: Buffer) {
  const doc = mupdf.Document.openDocument(pdf, "application/pdf");
  try {
    return readSourceDocument(doc);
  } finally {
    doc.destroy();
  }
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("readSourceDocument", () => {
  it("reads a plain PDF as one with nothing special, that allows everything", () => {
    expect(read(createPlainPdf())).toEqual({ permissions: EVERYTHING_ALLOWED, structure: NOTHING_SPECIAL });
  });

  it("AC-21: counts the layers, those off by default, and names them", () => {
    const { structure } = read(createLayeredPdf());
    expect(structure).toMatchObject({ layers: 2, layersOffByDefault: 1 });
    expect([...structure!.layerNames].sort()).toEqual(["English", "Print only"]);
    // Layers that are all shown.
    expect(read(createLayeredPdf(["A", "B", "C"], [])).structure).toMatchObject({ layers: 3, layersOffByDefault: 0 });
    // All hidden.
    expect(read(createLayeredPdf(["A", "B"], ["A", "B"])).structure).toMatchObject({ layers: 2, layersOffByDefault: 2 });
    // The default view also hides a group the document does not list: never more hidden than there are layers.
    expect(read(createLayeredPdf(["A"], ["A", "Unlisted", "Other"])).structure).toMatchObject({ layers: 1, layersOffByDefault: 1 });
  });

  it.each([0, 1])("counts hidden layers with BaseState OFF and %i explicitly enabled", (enabled) => {
    const doc = new mupdf.PDFDocument(createLayeredPdf(["A", "B"], []));
    try {
      const properties = doc.getTrailer().get("Root", "OCProperties");
      const defaults = properties.get("D");
      defaults.put("BaseState", doc.newName("OFF"));
      if (enabled) {
        const on = doc.newArray();
        on.push(properties.get("OCGs", 0));
        defaults.put("ON", on);
      }
      const pdf = Buffer.from(doc.saveToBuffer().asUint8Array());
      expect(read(pdf).structure?.layersOffByDefault).toBe(2 - enabled);
    } finally {
      doc.destroy();
    }
  });

  it("keeps at most 20 layer names, and still counts every layer", () => {
    const names = Array.from({ length: 25 }, (_unused, index) => `Layer ${String(index + 1).padStart(2, "0")}`);
    const { structure } = read(createLayeredPdf(names, names.slice(0, 22)));
    expect(structure).toMatchObject({ layers: 25, layersOffByDefault: 22 });
    expect(structure!.layerNames).toHaveLength(20);
    expect(names).toEqual(expect.arrayContaining(structure!.layerNames));
  });

  it("AC-21: reads a portfolio, an XFA form, a form that needs rendering, and attachments", () => {
    expect(read(createContainerPdf({ portfolio: true })).structure).toEqual({ ...NOTHING_SPECIAL, portfolio: true });
    expect(read(createContainerPdf({ xfa: true })).structure).toEqual({ ...NOTHING_SPECIAL, xfa: true });
    expect(read(createContainerPdf({ xfa: true, needsRendering: true })).structure)
      .toEqual({ ...NOTHING_SPECIAL, xfa: true, needsRendering: true });
    // Written as false, the form needs no rendering.
    expect(read(createContainerPdf({ xfa: true, needsRendering: false })).structure).toEqual({ ...NOTHING_SPECIAL, xfa: true });
    expect(read(createContainerPdf({ attachments: 3 })).structure).toEqual({ ...NOTHING_SPECIAL, embeddedFiles: 3 });
  });

  it("reads whether the PDF is tagged and whether mupdf had to repair it", () => {
    expect(read(createContainerPdf({ tagged: true })).structure).toEqual({ ...NOTHING_SPECIAL, tagged: true });
    expect(read(createDamagedPdf()).structure).toEqual({ ...NOTHING_SPECIAL, repaired: true });
  });

  it("AC-10: reads what an owner password still allows", () => {
    expect(read(createEncryptedPdf({ allow: ["print"] })).permissions).toEqual({ copy: false, accessibility: false, print: true });
    expect(read(createEncryptedPdf({ allow: ["copy"] })).permissions).toEqual({ copy: true, accessibility: false, print: false });
    expect(read(createEncryptedPdf({ allow: ["accessibility"] })).permissions).toEqual({ copy: false, accessibility: true, print: false });
    expect(read(createEncryptedPdf({ allow: ["print", "copy", "accessibility"] })).permissions).toEqual(EVERYTHING_ALLOWED);
    // Encryption does not hide the structure.
    expect(read(createEncryptedPdf({ allow: ["print"] })).structure).toEqual(NOTHING_SPECIAL);
  });

  it("AC-38: a read that throws gives null for its part and leaves the other", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const doc = mupdf.Document.openDocument(createLayeredPdf(), "application/pdf");
    try {
      const noPermissions = Object.create(doc, { hasPermission: { value: () => { throw new Error("no permissions"); } } });
      expect(readSourceDocument(noPermissions)).toMatchObject({ permissions: null, structure: { layers: 2 } });
      const noLayers = Object.create(doc, { countLayers: { value: () => { throw new Error("no layers"); } } });
      expect(readSourceDocument(noLayers)).toEqual({ permissions: EVERYTHING_ALLOWED, structure: null });
      expect(warn.mock.calls.map((call) => String(call[0]))).toEqual([
        "[pdf] the document's permissions could not be read, continuing without them:",
        "[pdf] the document's structure could not be read, continuing without it:",
      ]);
    } finally {
      doc.destroy();
    }
  });

  it("gives no structure for a document that is not a PDF", () => {
    const pixmap = new mupdf.Pixmap(mupdf.ColorSpace.DeviceRGB, [0, 0, 4, 4], false);
    pixmap.clear(255);
    const doc = mupdf.Document.openDocument(pixmap.asPNG(), "image/png");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      expect(readSourceDocument(doc).structure).toBeNull();
      // Not a failed read: there is no structure to read.
      expect(warn).not.toHaveBeenCalled();
    } finally {
      doc.destroy();
    }
  });
});

describe("what extraction returns about the document", () => {
  it("returns the document read with the pages, and extracts the same", async () => {
    const layered = await extractPdf({ pdfBuffer: createLayeredPdf() });
    expect(layered.sourceDocument).toMatchObject({ permissions: EVERYTHING_ALLOWED, structure: { layers: 2, layersOffByDefault: 1 } });
    expect(layered.pages).toHaveLength(2);

    const stream = extractPdfStream({ pdfBuffer: createContainerPdf({ portfolio: true, attachments: 1 }) });
    expect(stream.sourceDocument).toEqual({ permissions: EVERYTHING_ALLOWED, structure: { ...NOTHING_SPECIAL, portfolio: true, embeddedFiles: 1 } });
    let pages = 0;
    for await (const page of stream.pages) pages += page.pageNumber > 0 ? 1 : 0;
    expect(pages).toBe(2);
  });

  it("AC-10: a PDF with an owner password and restricted permissions extracts normally", async () => {
    const restricted = await extractPdf({ pdfBuffer: createEncryptedPdf({ allow: ["print"] }) });
    expect(restricted.sourceDocument.permissions).toEqual({ copy: false, accessibility: false, print: true });
    expect(restricted.pages).toHaveLength(2);
    expect(restricted.pages[0].pageImage.width).toBeGreaterThan(0);
  });
});

describe("a PDF that needs a password", () => {
  const locked = createEncryptedPdf({ userPassword: "secret", allow: ["print", "copy", "accessibility"] });

  it("AC-10: is refused with a typed error wherever the extractor opens it", async () => {
    expect(() => countPdfPages(locked)).toThrow(PdfPasswordRequiredError);
    await expect(extractPdf({ pdfBuffer: locked })).rejects.toBeInstanceOf(PdfPasswordRequiredError);
    expect(() => extractPdfStream({ pdfBuffer: locked })).toThrow(PdfPasswordRequiredError);
    await expect(extractPages({ pdfBuffer: locked, groups: [[0]] })).rejects.toBeInstanceOf(PdfPasswordRequiredError);
  });

  it("names the error and says nothing of the file", () => {
    const error = new PdfPasswordRequiredError();
    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe("PdfPasswordRequiredError");
    expect(error.message).toBe("The PDF needs a password to be opened.");
  });

  it("gives no cover, as for any PDF that cannot be rendered", () => {
    expect(renderPdfCover(locked, { maxWidth: 100 })).toBeNull();
  });

  it("a PDF with an owner password only, or none, is not refused", () => {
    expect(countPdfPages(createEncryptedPdf({ allow: [] }))).toBe(2);
    expect(countPdfPages(createPlainPdf())).toBe(2);
  });
});
