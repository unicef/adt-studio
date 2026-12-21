const MAX_WIDTH = 560
const MAX_HEIGHT = 420

/** The largest box of the page's own shape (width / height) that fits the Storyboard loader. */
export function loaderSize(ratio: number): { width: number; height: number } {
  const width = Math.min(MAX_WIDTH, MAX_HEIGHT * ratio)
  return { width: Math.round(width), height: Math.round(width / ratio) }
}
