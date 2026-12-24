/**
 * A synthetic PDF with one page per source signal (SPEC-0021 PR 3b), built
 * with mupdf so the tests need no external file. `SIGNAL_PAGES` names the
 * 1-based page numbers.
 */
import mupdf from "mupdf";

type PDFDoc = InstanceType<typeof mupdf.PDFDocument>;
type PDFObj = ReturnType<PDFDoc["newDictionary"]>;

export const SIGNAL_PAGES = {
  /** A full-page image with an invisible (render mode 3) text layer: 15 glyphs. */
  ocr: 1,
  /** Visible body text (17 glyphs) and one invisible word (6 glyphs), no image. */
  hiddenWord: 2,
  /** `/Rotate 90`. */
  rotated: 3,
  /** A CropBox 10 pt inside the MediaBox. */
  cropped: 4,
  /** A TrimBox 9 pt inside the CropBox (a bleed). */
  bleed: 5,
  /** Eight images: under a white panel, over a panel, under a translucent one, under a clipped one, under text,
   *  under a small panel in its middle, under a panel drawn through a soft mask, and under a panel drawn after that mask ended. */
  occlusion: 6,
  /** One good image and one image XObject that cannot be decoded. */
  corruptImage: 7,
  /** An image drawn at 30°, an orientation extraction does not apply. */
  skewed: 8,
  /** Images in CMYK, indexed and gray colour, a stencil, and one with a soft mask. */
  colors: 9,
  /** Two annotations. */
  annotated: 10,
  /** The left page of a spread: one image. */
  spreadLeft: 11,
  /** The right page of that spread: one image, half under a white panel that runs past the page's left edge. */
  spreadRight: 12,
  /** A picture, and a placed graphic (a form whose white artboard fills the page) inside a frame that
   *  shows only a corner of it, away from the picture. */
  nestedClip: 13,
  /** Three runs of text: filled (4 glyphs), filled and stroked (5), stroked only (3). */
  textModes: 14,
} as const;

export const OCR_TEXT = "Hidden OCR text";
export const BODY_TEXT = "Visible body text";
export const HIDDEN_WORD = "Hidden";

const PAGE_BOX: [number, number, number, number] = [0, 0, 612, 792];

/** An RGB image of one colour. Every image of the fixture has its own size, so placements match by size alone. */
function rgbImage(doc: PDFDoc, width: number, height: number, rgb: [number, number, number]): PDFObj {
  const pixmap = new mupdf.Pixmap(mupdf.ColorSpace.DeviceRGB, [0, 0, width, height], false);
  const samples = pixmap.getPixels();
  for (let i = 0; i < width * height; i++) samples.set(rgb, i * 3);
  return doc.addImage(new mupdf.Image(pixmap));
}

/** An image XObject from a hand-written dictionary and raw stream bytes. */
function rawImage(doc: PDFDoc, width: number, height: number, entries: Record<string, PDFObj | number | boolean>, bytes: Uint8Array): PDFObj {
  const dict = doc.newDictionary();
  dict.put("Type", doc.newName("XObject"));
  dict.put("Subtype", doc.newName("Image"));
  dict.put("Width", doc.newInteger(width));
  dict.put("Height", doc.newInteger(height));
  for (const [key, value] of Object.entries(entries)) {
    dict.put(key, typeof value === "number" ? doc.newInteger(value) : typeof value === "boolean" ? doc.newBoolean(value) : value);
  }
  const stream = doc.addRawStream(new mupdf.Buffer(), dict);
  stream.writeRawStream(bytes);
  return stream;
}

function addPage(doc: PDFDoc, content: string, resources: { images?: Record<string, PDFObj>; font?: boolean; extGState?: Record<string, PDFObj> } = {}, rotate: 0 | 90 | 180 | 270 = 0): PDFObj {
  const dict = doc.newDictionary();
  if (resources.images) {
    const xobjects = doc.newDictionary();
    for (const [name, image] of Object.entries(resources.images)) xobjects.put(name, image);
    dict.put("XObject", xobjects);
  }
  if (resources.font) {
    const fonts = doc.newDictionary();
    fonts.put("F1", doc.addSimpleFont(new mupdf.Font("Helvetica")));
    dict.put("Font", fonts);
  }
  if (resources.extGState) {
    const states = doc.newDictionary();
    for (const [name, state] of Object.entries(resources.extGState)) states.put(name, state);
    dict.put("ExtGState", states);
  }
  const buffer = new mupdf.Buffer();
  buffer.writeLine(content);
  const page = doc.addPage(PAGE_BOX, rotate, doc.addObject(dict), buffer);
  doc.insertPage(-1, page);
  return page;
}

function box(doc: PDFDoc, values: number[]): PDFObj {
  const array = doc.newArray();
  for (const value of values) array.push(doc.newReal(value));
  return array;
}

/** A graphics state with a luminosity soft mask whose shape is drawn by `shape`. */
function softMaskState(doc: PDFDoc, shape: string): PDFObj {
  // The mask: a form XObject in a gray transparency group.
  const group = doc.newDictionary();
  group.put("S", doc.newName("Transparency"));
  group.put("CS", doc.newName("DeviceGray"));
  const form = doc.newDictionary();
  form.put("Type", doc.newName("XObject"));
  form.put("Subtype", doc.newName("Form"));
  form.put("BBox", box(doc, [0, 0, 612, 792]));
  form.put("Group", group);
  const maskShape = new mupdf.Buffer();
  maskShape.writeLine(shape);
  const mask = doc.newDictionary();
  mask.put("Type", doc.newName("Mask"));
  mask.put("S", doc.newName("Luminosity"));
  mask.put("G", doc.addStream(maskShape, form));
  const state = doc.newDictionary();
  state.put("SMask", mask);
  return doc.addObject(state);
}

export function createSourceSignalsTestPdf(): Buffer {
  const doc = new mupdf.PDFDocument();

  // 1: a scan with an OCR layer.
  addPage(doc, `
q 612 0 0 792 0 0 cm /Scan Do Q
BT /F1 12 Tf 3 Tr 72 700 Td (${OCR_TEXT}) Tj ET
`, { images: { Scan: rgbImage(doc, 60, 80, [200, 200, 200]) }, font: true });

  // 2: a digital page with one invisible word.
  addPage(doc, `
BT /F1 12 Tf 72 700 Td (${BODY_TEXT}) Tj ET
BT /F1 12 Tf 3 Tr 72 650 Td (${HIDDEN_WORD}) Tj ET
`, { font: true });

  // 3 to 5: rotation and page boxes.
  addPage(doc, "0 0 1 rg 100 100 50 50 re f", {}, 90);
  addPage(doc, "0 0 1 rg 100 100 50 50 re f").put("CropBox", box(doc, [10, 10, 602, 782]));
  addPage(doc, "0 0 1 rg 100 100 50 50 re f").put("TrimBox", box(doc, [9, 9, 603, 783]));

  // 6: what is painted over an image, and what is not.
  const half = doc.newDictionary();
  half.put("ca", doc.newReal(0.5));
  addPage(doc, `
q 100 0 0 100 50 600 cm /Under Do Q
q 1 1 1 rg 50 600 100 50 re f Q
q 1 1 1 rg 200 600 100 50 re f Q
q 100 0 0 100 200 600 cm /Over Do Q
q 100 0 0 100 350 600 cm /Translucent Do Q
q /Half gs 1 1 1 rg 350 600 100 50 re f Q
q 100 0 0 100 50 400 cm /Clipped Do Q
q 50 400 20 10 re W n 1 1 1 rg 50 400 100 100 re f Q
q 100 0 0 100 200 400 cm /Labelled Do Q
BT /F1 40 Tf 205 430 Td (Label) Tj ET
q 100 0 0 100 350 400 cm /Framed Do Q
q 1 1 1 rg 380 430 40 40 re f Q
q 100 0 0 100 50 200 cm /Veiled Do Q
q 100 0 0 100 200 200 cm /AfterVeil Do Q
q /Veil gs 1 1 1 rg 50 200 100 50 re f Q
q 1 1 1 rg 200 200 100 50 re f Q
`, {
    images: {
      Under: rgbImage(doc, 20, 20, [200, 30, 30]),
      Over: rgbImage(doc, 21, 21, [30, 200, 30]),
      Translucent: rgbImage(doc, 22, 22, [30, 30, 200]),
      Clipped: rgbImage(doc, 23, 23, [200, 200, 30]),
      Labelled: rgbImage(doc, 24, 24, [30, 200, 200]),
      Framed: rgbImage(doc, 27, 27, [200, 30, 200]),
      Veiled: rgbImage(doc, 30, 30, [120, 30, 30]),
      AfterVeil: rgbImage(doc, 31, 31, [30, 120, 30]),
    },
    font: true,
    // The veil: a white panel seen through a half-gray soft mask.
    extGState: { Half: doc.addObject(half), Veil: softMaskState(doc, "0.5 g 0 0 612 792 re f") },
  });

  // 7: an image that cannot be decoded. mupdf reads a truncated JPEG or a broken
  // Flate stream as a blank image; a JPEG 2000 stream without its header is refused.
  addPage(doc, `
q 100 0 0 100 50 600 cm /Good Do Q
q 100 0 0 100 200 600 cm /Broken Do Q
`, {
    images: {
      Good: rgbImage(doc, 25, 25, [90, 90, 90]),
      Broken: rawImage(doc, 40, 30, { Filter: doc.newName("JPXDecode"), ColorSpace: doc.newName("DeviceRGB"), BitsPerComponent: 8 }, new Uint8Array([1, 2, 3, 4, 5])),
    },
  });

  // 8: an image turned by 30 degrees.
  addPage(doc, "q 86.6 50 -50 86.6 300 300 cm /Turned Do Q", { images: { Turned: rgbImage(doc, 26, 26, [120, 60, 200]) } });

  // 9: colour classes and masks.
  const palette = doc.newArray();
  palette.push(doc.newName("Indexed"));
  palette.push(doc.newName("DeviceRGB"));
  palette.push(doc.newInteger(1));
  palette.push(doc.newByteString(new Uint8Array([0, 0, 0, 255, 255, 255])));
  const softMask = rawImage(doc, 8, 8, { ColorSpace: doc.newName("DeviceGray"), BitsPerComponent: 8 }, new Uint8Array(64).fill(128));
  addPage(doc, `
q 50 0 0 50 50 700 cm /Cmyk Do Q
q 50 0 0 50 150 700 cm /Indexed Do Q
q 50 0 0 50 250 700 cm /Gray Do Q
q 0 0 0 rg 50 0 0 50 350 700 cm /Stencil Do Q
q 50 0 0 50 450 700 cm /Masked Do Q
`, {
    images: {
      Cmyk: rawImage(doc, 4, 4, { ColorSpace: doc.newName("DeviceCMYK"), BitsPerComponent: 8 }, new Uint8Array(4 * 4 * 4).fill(100)),
      Indexed: rawImage(doc, 5, 5, { ColorSpace: palette, BitsPerComponent: 8 }, new Uint8Array(25).fill(1)),
      Gray: rawImage(doc, 6, 6, { ColorSpace: doc.newName("DeviceGray"), BitsPerComponent: 8 }, new Uint8Array(36).fill(90)),
      Stencil: rawImage(doc, 8, 7, { ImageMask: true, BitsPerComponent: 1 }, new Uint8Array(7).fill(0b10101010)),
      Masked: rawImage(doc, 8, 8, { ColorSpace: doc.newName("DeviceRGB"), BitsPerComponent: 8, SMask: softMask }, new Uint8Array(8 * 8 * 3).fill(60)),
    },
  });

  // 10: two annotations.
  const annotated = addPage(doc, "0 0 1 rg 100 100 50 50 re f");
  const annotations = doc.newArray();
  for (const y of [700, 650]) {
    const note = doc.newDictionary();
    note.put("Type", doc.newName("Annot"));
    note.put("Subtype", doc.newName("Text"));
    note.put("Rect", box(doc, [72, y, 92, y + 20]));
    note.put("Contents", doc.newString("A note"));
    annotations.push(doc.addObject(note));
  }
  annotated.put("Annots", annotations);

  // 11 and 12, the two pages of a spread: the right page's white panel runs 300 pt past
  // its own left edge, over where the left page's picture is once the two are side by side.
  // On its own page the panel covers half of that page's picture. The picture and the
  // panel are each drawn inside a clip of their own size.
  addPage(doc, "q 100 0 0 100 400 300 cm /Left Do Q", { images: { Left: rgbImage(doc, 28, 28, [60, 120, 200]) } });
  addPage(doc, `
q 50 300 100 100 re W n 100 0 0 100 50 300 cm /Right Do Q
q -300 0 400 792 re W n 1 1 1 rg -300 0 400 792 re f Q
`, { images: { Right: rgbImage(doc, 29, 29, [200, 120, 60]) } });

  // 13: a form drawn inside a clip. mupdf clips the form to its own /BBox inside that clip.
  const artboard = doc.newDictionary();
  artboard.put("Type", doc.newName("XObject"));
  artboard.put("Subtype", doc.newName("Form"));
  artboard.put("BBox", box(doc, [0, 0, 612, 792]));
  const artboardContent = new mupdf.Buffer();
  artboardContent.writeLine("1 1 1 rg 0 0 612 792 re f");
  addPage(doc, `
q 400 0 0 300 100 50 cm /Photo Do Q
q 0 692 100 100 re W n /Artboard Do Q
`, { images: { Photo: rgbImage(doc, 32, 32, [90, 140, 90]), Artboard: doc.addStream(artboardContent, artboard) } });

  // 14: text in render modes 0 (fill), 2 (fill and stroke) and 1 (stroke).
  addPage(doc, `
BT /F1 12 Tf 0 Tr 72 700 Td (ABCD) Tj ET
BT /F1 12 Tf 2 Tr 72 680 Td (EFGHI) Tj ET
BT /F1 12 Tf 1 Tr 72 660 Td (JKL) Tj ET
`, { font: true });

  return Buffer.from(doc.saveToBuffer("").asUint8Array());
}

/**
 * One page with three fills in a row: one drawn through a soft mask (the
 * mask's own shape is a fill too), one blended with Multiply, one plain. Then
 * a form with two fills drawn through the mask, and a last plain fill.
 */
/** One page that draws `content` with the font `/F1`. */
export function createTextTestPdf(content: string): Buffer {
  const doc = new mupdf.PDFDocument();
  addPage(doc, content, { font: true });
  return Buffer.from(doc.saveToBuffer("").asUint8Array());
}

export function createMaskAndBlendTestPdf(): Buffer {
  const doc = new mupdf.PDFDocument();

  const multiply = doc.newDictionary();
  multiply.put("BM", doc.newName("Multiply"));

  // A form drawn through the mask: a fill inside a clip of its own, then one after that clip.
  const form = doc.newDictionary();
  form.put("Type", doc.newName("XObject"));
  form.put("Subtype", doc.newName("Form"));
  form.put("BBox", box(doc, [0, 0, 612, 792]));
  const formContent = new mupdf.Buffer();
  formContent.writeLine("q 100 300 50 50 re W n 0 1 1 rg 100 300 100 100 re f Q 1 1 0 rg 100 300 100 100 re f");

  addPage(doc, `
q /Masked gs 1 0 0 rg 100 500 100 100 re f Q
q /Multiply gs 0 1 0 rg 250 500 100 100 re f Q
q 0 0 1 rg 400 500 100 100 re f Q
q /Masked gs /Form Do Q
q 1 0 1 rg 400 300 100 100 re f Q
`, {
    extGState: { Masked: softMaskState(doc, "1 g 100 500 100 100 re f"), Multiply: doc.addObject(multiply) },
    images: { Form: doc.addStream(formContent, form) },
  });
  return Buffer.from(doc.saveToBuffer("").asUint8Array());
}
