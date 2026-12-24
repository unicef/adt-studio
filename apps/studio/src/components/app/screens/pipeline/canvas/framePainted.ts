/**
 * Resolves when a loaded frame's pictures are decoded, its fonts are in and it has painted them (at most `limit` ms, never
 * rejects). A canvas frame is kept hidden until then, so its text and its picture appear together.
 */
export function framePainted(frame: HTMLIFrameElement, limit = 600): Promise<void> {
  let doc: Document | null = null
  try {
    doc = frame.contentDocument
  } catch {
    doc = null
  }
  if (!doc) return Promise.resolve()
  const pictures = [...doc.images].map((image) => {
    // A lazy picture would not load until it is laid out on screen, which a hidden frame is not.
    if (image.loading === "lazy") image.loading = "eager"
    return image.decode().catch(() => undefined)
  })
  const fonts = doc.fonts ? doc.fonts.ready.then(() => undefined) : Promise.resolve()
  // Then two of the frame's own paints, so the decoded picture is on screen in the frame before it is shown.
  const view = doc.defaultView
  const painted = () =>
    new Promise<void>((resolve) => {
      if (!view) return resolve()
      view.requestAnimationFrame(() => view.requestAnimationFrame(() => resolve()))
    })
  const all = Promise.all([...pictures, fonts]).then(painted)
  return Promise.race([all, new Promise<void>((resolve) => setTimeout(resolve, limit))])
}
