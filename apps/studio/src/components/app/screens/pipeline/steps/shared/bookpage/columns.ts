import type { CSSProperties } from "react"

/** The room the floating step bar takes at the bottom of each column. */
export function dockRoom(minimized: boolean): number {
  return minimized ? 28 : 78
}

/* eslint-disable lingui/no-unlocalized-strings -- Tailwind classes and CSS, not UI text */
/** What the columns of a book page screen read: the step bar's room and the step's colour as text on the book's paper, which is always light. */
export function bookPageVars(dockMinimized: boolean): CSSProperties {
  return { "--dock-room": `${dockRoom(dockMinimized)}px`, "--step-ink-on-paper": "color-mix(in oklab, var(--chrome-hex) 80%, black)" } as CSSProperties
}
/** The step's colour as text on the screen, with the theme. */
export const STEP_INK_VARS = "[--step-ink:var(--step-ink-on-paper)] dark:[--step-ink:color-mix(in_oklab,var(--chrome-hex)_62%,white)]"
/* eslint-enable lingui/no-unlocalized-strings */
