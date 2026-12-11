/** The list and pane text size: `clamp(13px, .3cqw + 8.5px, 18px)` of the frame width, in px. */
export function resultsFontSize(frameWidth: number): number {
  return Math.min(18, Math.max(13, 0.003 * frameWidth + 8.5))
}
