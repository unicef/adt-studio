/** Window width class of a page view (Extract §2.7, Sectioning §3): 1024 compact, 1280–1440 base, 1920 wide, 2560+ capped. */
export type Width = "compact" | "base" | "wide" | "huge"

export function widthOf(viewport: number): Width {
  if (viewport < 1180) return "compact"
  if (viewport < 1800) return "base"
  if (viewport < 2400) return "wide"
  return "huge"
}
