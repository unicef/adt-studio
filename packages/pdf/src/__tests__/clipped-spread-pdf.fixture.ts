import mupdf from "mupdf"

export const CLIPPED_SPREAD = {
  pageWidth: 612,
  pageHeight: 792,
  /** Where each page draws its raster, in that page's own coordinates (top-left origin). */
  placement: { x: 100, y: 292, width: 200, height: 200 },
  /** The rectangle each page clips its raster to, in that page's own coordinates (top-left origin). */
  leftClip: { x: 150, y: 342, width: 100, height: 100 },
  rightClip: { x: 120, y: 392, width: 60, height: 80 },
} as const

/**
 * A 3-page PDF: a cover, then two pages that each draw one raster through a
 * rectangular clip. Pages 2 and 3 merge into one spread in spread mode, so the
 * right-hand page's raster and its clip must both move by the left page's width.
 * The two clips differ, so a clip that is not moved cannot be mistaken for the other.
 */
export function createClippedSpreadPdf(): Buffer {
  const doc = new mupdf.PDFDocument()
  const { pageWidth, pageHeight, placement, leftClip, rightClip } = CLIPPED_SPREAD
  const size = 64

  const addPage = (shade: number | null, clip: { x: number; y: number; width: number; height: number } | null) => {
    const resourcesDict = doc.newDictionary()
    let stream = "0.9 g\n0 0 10 10 re f\n"
    if (shade !== null && clip) {
      const pixmap = new mupdf.Pixmap(mupdf.ColorSpace.DeviceRGB, [0, 0, size, size], false)
      pixmap.clear(255)
      const samples = pixmap.getPixels()
      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
          const i = (y * size + x) * 3
          samples[i] = (x * 4 + shade) % 256
          samples[i + 1] = (y * 4) % 256
          samples[i + 2] = shade
        }
      }
      const xobjects = doc.newDictionary()
      xobjects.put("Im1", doc.addImage(new mupdf.Image(pixmap)))
      resourcesDict.put("XObject", xobjects)
      // PDF coordinates start at the bottom-left corner.
      const bottom = (box: { y: number; height: number }) => pageHeight - box.y - box.height
      stream = `
q
${clip.x} ${bottom(clip)} ${clip.width} ${clip.height} re W n
${placement.width} 0 0 ${placement.height} ${placement.x} ${bottom(placement)} cm
/Im1 Do
Q
`
    }
    const buffer = new mupdf.Buffer()
    buffer.writeLine(stream)
    doc.insertPage(-1, doc.addPage([0, 0, pageWidth, pageHeight], 0, doc.addObject(resourcesDict), buffer))
  }

  addPage(null, null)
  addPage(40, leftClip)
  addPage(160, rightClip)
  return Buffer.from(doc.saveToBuffer("").asUint8Array())
}
