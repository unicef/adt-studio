import type { SourceAssessment } from "@adt/types";

/**
 * What the source assessment (SPEC-0021) reads from the document itself, once
 * per extraction: what a reader may do with it and what it holds besides its
 * pages. Nothing here changes what is extracted.
 */

/** The PDF cannot be opened without a password, so no page of it can be read. */
export class PdfPasswordRequiredError extends Error {
  constructor() {
    // Never the file's name or path: the message can reach a shared log.
    super("The PDF needs a password to be opened.");
    this.name = "PdfPasswordRequiredError";
  }
}

export type SourcePermissions = NonNullable<SourceAssessment["source"]["permissions"]>;
export type SourceStructure = NonNullable<SourceAssessment["source"]["structure"]>;

/** The document read of an extraction. A part that could not be read is null. */
export interface SourceDocumentRead {
  permissions: SourcePermissions | null;
  structure: SourceStructure | null;
}

/** The node keeps at most this many layer names (`SourceAssessment.source.structure.layerNames`). */
export const MAX_LAYER_NAMES = 20;

interface PdfObjectLike {
  get(key: string): PdfObjectLike;
  isNull(): boolean;
  isArray(): boolean;
  asBoolean(): boolean;
  length: number;
}

/** The part of a mupdf PDF document these reads use. */
interface PdfDocumentLike {
  getTrailer(): PdfObjectLike;
  countLayers(): number;
  getLayerName(layer: number): string;
  getEmbeddedFiles(): Record<string, unknown>;
  wasRepaired(): boolean;
}

/** The part of a mupdf document these reads use. */
export interface SourceDocumentLike {
  hasPermission(permission: "copy" | "accessibility" | "print"): boolean;
  asPDF(): unknown;
}

function readPermissions(doc: SourceDocumentLike): SourcePermissions {
  return {
    copy: doc.hasPermission("copy"),
    accessibility: doc.hasPermission("accessibility"),
    print: doc.hasPermission("print"),
  };
}

/** An entry of a dictionary, or null when the dictionary itself is absent: mupdf
 *  cannot read an entry of a null object. */
const entry = (object: PdfObjectLike | null, key: string): PdfObjectLike | null =>
  object !== null && !object.isNull() ? object.get(key) : null;
const isPresent = (object: PdfObjectLike | null): object is PdfObjectLike => object !== null && !object.isNull();
/** True when the entry is the boolean true (absent, or anything else, is false). */
const isTrue = (object: PdfObjectLike | null): boolean => isPresent(object) && object.asBoolean() === true;

function readStructure(doc: SourceDocumentLike): SourceStructure | null {
  const pdf = doc.asPDF() as PdfDocumentLike | null;
  if (!pdf) return null;
  const catalog = pdf.getTrailer().get("Root");
  const layers = pdf.countLayers();
  // The layers a viewer hides when it opens the document.
  const off = entry(entry(entry(catalog, "OCProperties"), "D"), "OFF");
  const layerNames: string[] = [];
  for (let layer = 0; layer < layers && layerNames.length < MAX_LAYER_NAMES; layer++) {
    layerNames.push(pdf.getLayerName(layer));
  }
  return {
    layers,
    layersOffByDefault: isPresent(off) && off.isArray() ? Math.min(off.length, layers) : 0,
    xfa: isPresent(entry(entry(catalog, "AcroForm"), "XFA")),
    needsRendering: isTrue(entry(catalog, "NeedsRendering")),
    portfolio: isPresent(entry(catalog, "Collection")),
    embeddedFiles: Object.keys(pdf.getEmbeddedFiles()).length,
    tagged: isTrue(entry(entry(catalog, "MarkInfo"), "Marked")),
    repaired: pdf.wasRepaired(),
    layerNames,
  };
}

/** One read, isolated: a throw is logged and gives null, never an error. */
function guarded<T>(what: string, pronoun: "them" | "it", read: () => T): T | null {
  try {
    return read();
  } catch (err) {
    console.warn(`[pdf] the document's ${what} could not be read, continuing without ${pronoun}:`, err instanceof Error ? err.message : err);
    return null;
  }
}

/**
 * The document's permissions and structure. Each is read on its own: when one
 * throws, it is null and the other is still read. Never throws.
 */
export function readSourceDocument(doc: SourceDocumentLike): SourceDocumentRead {
  return {
    permissions: guarded("permissions", "them", () => readPermissions(doc)),
    structure: guarded("structure", "it", () => readStructure(doc)),
  };
}
