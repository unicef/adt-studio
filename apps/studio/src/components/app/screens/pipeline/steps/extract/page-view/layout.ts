export { PAGE_CARD, PAGE_ZOOM, pageColumnStyle } from "../../shared/page-view/layout"

/**
 * The columns (design §3): the page, and a side column of 31 % up to 520 px (340 px at 1024; 26 % up to 820 px from
 * 2400 px, so 2560 and 3840 windows have no empty margins). The page column stops at the page's largest size
 * (`--page-col`, see `pageColumnStyle`); past that the two columns stay together and centre.
 */
export const PAGE_GRID =
  "grid min-h-0 flex-1 justify-center gap-5 grid-cols-[minmax(0,var(--page-col,1fr))_clamp(380px,31%,520px)] min-[2400px]:grid-cols-[minmax(0,var(--page-col,1fr))_clamp(520px,26%,820px)] max-[1179px]:grid-cols-[minmax(0,var(--page-col,1fr))_340px] max-[1179px]:gap-4"


/**
 * "Left out, looks right" starts open at 1920+ when nothing is to check (EP09): always at 3840, and at 1920 only while
 * its rows fit beside the text (4 or fewer), so the text box is never squeezed.
 */
export function othersOpen(width: "compact" | "base" | "wide" | "huge", toCheck: number, others: number) {
  if (toCheck > 0) return false
  return width === "huge" || (width === "wide" && others <= 4)
}
