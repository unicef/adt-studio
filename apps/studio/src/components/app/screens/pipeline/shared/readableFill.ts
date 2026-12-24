const channel = (value: number) => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4)

/** How well white text reads on a `#rrggbb` colour (WCAG contrast). */
export function whiteOn(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((at) => channel(parseInt(hex.slice(at, at + 2), 16) / 255))
  return 1.05 / (0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05)
}

/** A step's colour as the fill under small white text: the light ones (Quizzes, Glossary, Contents…) are darkened until it reads. */
export function readableFill(hex: string): string {
  // eslint-disable-next-line lingui/no-unlocalized-strings -- CSS
  return whiteOn(hex) >= 4.5 ? hex : `color-mix(in oklab, ${hex} 76%, black)`
}
