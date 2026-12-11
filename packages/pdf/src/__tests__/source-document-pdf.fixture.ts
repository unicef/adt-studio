import mupdf from "mupdf";

type PDFDoc = InstanceType<typeof mupdf.PDFDocument>;
type PDFObj = ReturnType<PDFDoc["newDictionary"]>;

const PAGE_BOX: [number, number, number, number] = [0, 0, 612, 792];

/** A document of `pages` pages, each with one blue square. */
function newDocument(pages = 2): PDFDoc {
  const doc = new mupdf.PDFDocument();
  for (let index = 0; index < pages; index++) {
    doc.insertPage(-1, doc.addPage(PAGE_BOX, 0, doc.addObject(doc.newDictionary()), "0 0 1 rg 100 100 50 50 re f"));
  }
  return doc;
}

const catalog = (doc: PDFDoc): PDFObj => doc.getTrailer().get("Root");
const saved = (doc: PDFDoc, options = ""): Buffer => Buffer.from(doc.saveToBuffer(options).asUint8Array());

/** A PDF with nothing special about it, made by `creator` when one is given. */
export function createPlainPdf(info: { creator?: string } = {}): Buffer {
  const doc = newDocument();
  if (info.creator) doc.setMetaData("info:Creator", info.creator);
  return saved(doc);
}

/** A PDF with optional content: `names` are its layers, and those in `off` are hidden by default.
 *  A name in `off` that is not in `names` is a group the default view hides but the document does not list. */
export function createLayeredPdf(names: string[] = ["English", "Print only"], off: string[] = ["Print only"]): Buffer {
  const doc = newDocument();
  const groups = names.map((name) => {
    const group = doc.newDictionary();
    group.put("Type", doc.newName("OCG"));
    group.put("Name", doc.newString(name));
    return { name, object: doc.addObject(group) };
  });
  const all = doc.newArray();
  const order = doc.newArray();
  const hidden = doc.newArray();
  for (const group of groups) {
    all.push(group.object);
    order.push(group.object);
    if (off.includes(group.name)) hidden.push(group.object);
  }
  for (const name of off.filter((name) => !names.includes(name))) {
    const group = doc.newDictionary();
    group.put("Type", doc.newName("OCG"));
    group.put("Name", doc.newString(name));
    hidden.push(doc.addObject(group));
  }
  const defaults = doc.newDictionary();
  defaults.put("Order", order);
  if (off.length > 0) defaults.put("OFF", hidden);
  const properties = doc.newDictionary();
  properties.put("OCGs", all);
  properties.put("D", defaults);
  catalog(doc).put("OCProperties", properties);
  return saved(doc);
}

export interface ContainerOptions {
  /** A portfolio: `/Collection` in the catalog. */
  portfolio?: boolean;
  /** An XFA form: `/AcroForm /XFA`. */
  xfa?: boolean;
  /** `/NeedsRendering`: true when the pages are a placeholder for a dynamic form. Written when given. */
  needsRendering?: boolean;
  /** Files attached to the document. */
  attachments?: number;
  /** A tagged PDF: `/MarkInfo /Marked true`. */
  tagged?: boolean;
}

/** A PDF that carries, or is, something other than pages. */
export function createContainerPdf(options: ContainerOptions): Buffer {
  const doc = newDocument();
  const root = catalog(doc);
  if (options.portfolio) {
    const collection = doc.newDictionary();
    collection.put("Type", doc.newName("Collection"));
    root.put("Collection", collection);
  }
  if (options.xfa) {
    const form = doc.newDictionary();
    form.put("Fields", doc.newArray());
    form.put("XFA", doc.newString("<xdp:xdp xmlns:xdp=\"http://ns.adobe.com/xdp/\"/>"));
    root.put("AcroForm", form);
  }
  if (options.needsRendering !== undefined) root.put("NeedsRendering", doc.newBoolean(options.needsRendering));
  if (options.tagged) {
    const mark = doc.newDictionary();
    mark.put("Marked", doc.newBoolean(true));
    root.put("MarkInfo", mark);
  }
  if (options.attachments) {
    const names = doc.newArray();
    for (let index = 0; index < options.attachments; index++) {
      const name = `attachment-${index + 1}.txt`;
      names.push(doc.newString(name));
      names.push(doc.addEmbeddedFile(name, "text/plain", new mupdf.Buffer(`file ${index + 1}`), new Date(0), new Date(0), false));
    }
    const tree = doc.newDictionary();
    tree.put("Names", names);
    const nameTrees = doc.newDictionary();
    nameTrees.put("EmbeddedFiles", tree);
    root.put("Names", nameTrees);
  }
  return saved(doc);
}

/** PDF permission bits (ISO 32000-1, table 22). */
export const PERMISSION_BITS = { print: 4, copy: 16, accessibility: 512 } as const;

/**
 * An encrypted PDF. With `userPassword` it cannot be opened without that
 * password. Without one it opens for anyone, and `allow` lists what a reader
 * may do with it.
 */
export function createEncryptedPdf(options: { userPassword?: string; allow?: Array<keyof typeof PERMISSION_BITS> } = {}): Buffer {
  const permissions = (options.allow ?? []).reduce((bits, name) => bits | PERMISSION_BITS[name], 0);
  const parts = ["encrypt=aes-256", "owner-password=owner", `permissions=${permissions}`];
  if (options.userPassword) parts.push(`user-password=${options.userPassword}`);
  return saved(newDocument(), parts.join(","));
}

/** A PDF whose cross-reference table cannot be read, so mupdf rebuilds it. */
export function createDamagedPdf(): Buffer {
  const text = createPlainPdf().toString("latin1");
  const at = text.lastIndexOf("startxref");
  if (at < 0) throw new Error("no startxref in the fixture");
  return Buffer.from(`${text.slice(0, at)}startxref\n7\n%%EOF\n`, "latin1");
}

export const STAMP_TEXT = "SAMPLE COPY";
/** The pages of `createStampedPdf` that carry the stamp, 1-based. */
export const STAMPED_PAGES = [1, 3, 4, 5];

/**
 * Six pages of body text. Four of them also carry the same diagonal line of
 * text at the same place: the share of pages and the shape that text-watermark
 * detection needs.
 */
export function createStampedPdf(): Buffer {
  const doc = new mupdf.PDFDocument();
  const fonts = doc.newDictionary();
  fonts.put("F1", doc.addSimpleFont(new mupdf.Font("Helvetica")));
  const resources = doc.newDictionary();
  resources.put("Font", fonts);
  const shared = doc.addObject(resources);
  for (let page = 1; page <= 6; page++) {
    const body = `BT /F1 12 Tf 72 700 Td (Body text of page ${page}) Tj ET`;
    const stamp = `BT /F1 48 Tf 0.7071 0.7071 -0.7071 0.7071 160 220 Tm (${STAMP_TEXT}) Tj ET`;
    doc.insertPage(-1, doc.addPage(PAGE_BOX, 0, shared, STAMPED_PAGES.includes(page) ? `${body}\n${stamp}` : body));
  }
  return saved(doc);
}
