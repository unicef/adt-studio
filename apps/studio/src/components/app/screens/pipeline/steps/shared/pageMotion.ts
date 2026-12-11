/**
 * All pages ↔ page view motion (lab `pagemotion`, Extract and Sectioning). Both variants are drawn by the View Transitions the
 * page param already starts (`usePageParam`); this module only tells the CSS in globals.css which one to play:
 *
 * - `<html data-page-motion="a" | "b">`: the variant (absent = today's short cross-fade).
 * - `<html data-page-motion-dir="open" | "back" | "next" | "prev">`: the move under way.
 * - B's shared element: the clicked card's picture and the page in the page view carry one name,
 *   `SHARED_PAGE_NAME`, so the browser grows the one into the other. The old element is named inline right before
 *   the navigation; the new one carries the name from its first render (`isSharedPage`), which only works if it
 *   is on screen when the transition captures it (a named element that turns up later stays hidden until the end).
 *   So B's open first warms the page (its detail and picture, `usePreparePage`), and gives up on the shared
 *   picture if that takes too long: the card then just fades, as in A. Page to page has no shared picture.
 */
import { useCallback, useEffect } from "react"
import { useVariant } from "@/components/app/lab/variants"
import { rememberReadyPicture } from "@/components/app/screens/pipeline/shared/page-thumbnail/pageThumbnail"

export type PageMotion = "today" | "a" | "b"
export type PageMotionDir = "open" | "back" | "next" | "prev"

export const SHARED_PAGE_NAME = "page-shot"

/** The page view's content: under A / B it moves on its own while the card around it stays. */
// eslint-disable-next-line lingui/no-unlocalized-strings -- CSS class, not UI text
export const PAGE_CONTENT_CLASS = "[view-transition-name:page-content]"

/** Sets the variant and the direction on <html> right before the navigation that starts the transition. */
export function markPageMotion(motion: PageMotion, dir: PageMotionDir): void {
  if (typeof document === "undefined") return
  const root = document.documentElement
  if (motion === "today") {
    delete root.dataset.pageMotion
    delete root.dataset.pageMotionDir
    return
  }
  root.dataset.pageMotion = motion
  root.dataset.pageMotionDir = dir
}

/** Clears the marks when the motion is switched back to today's or the step goes away. */
export function clearPageMotion(): void {
  if (typeof document === "undefined") return
  delete document.documentElement.dataset.pageMotion
  delete document.documentElement.dataset.pageMotionDir
}

/** Stages whose page view moves with the lab `pagemotion` variants (the others keep today's cross-fade). */
const PAGE_MOTION_SLUGS: ReadonlySet<string> = new Set(["extract", "sectioning"])

/** Whether this stage's all pages ↔ page view move follows the lab `pagemotion` variants. */
export function hasPageMotion(slug: string): boolean {
  return PAGE_MOTION_SLUGS.has(slug)
}

interface NumberedPage {
  pageId: string
  pageNumber: number
}

/** The move from one page param to the next: open (from all pages), back (to all pages), or next / previous. */
export function motionDir(from: string | null, to: string | null, pages: readonly NumberedPage[]): PageMotionDir {
  if (to === null) return "back"
  if (from === null) return "open"
  const numberOf = (id: string) => pages.find((page) => page.pageId === id)?.pageNumber ?? null
  const a = numberOf(from)
  const b = numberOf(to)
  return a != null && b != null && b < a ? "prev" : "next"
}

/**
 * The stage's page motion. `mark(from, to)` sets the marks for the move and says whether a page-to-page move
 * should run a view transition (only under A / B; today it swaps at once).
 */
export function usePageMotion(slug: string, pages: readonly NumberedPage[]) {
  const variant = useVariant("pagemotion")
  const motion: PageMotion = PAGE_MOTION_SLUGS.has(slug) ? variant : "today"
  useEffect(() => clearPageMotion, [])
  const mark = useCallback(
    (from: string | null, to: string | null): PageMotion => {
      if (!PAGE_MOTION_SLUGS.has(slug)) return "today"
      markPageMotion(motion, motionDir(from, to, pages))
      return motion
    },
    [slug, motion, pages],
  )
  return { motion, mark }
}

/** How long B's open waits for the page's detail and picture before it moves without the shared picture. */
const SHARED_WAIT_MS = 300

/** The page whose picture is shared by the move under way (the card's and the page view's), or null. */
let sharedPageId: string | null = null

/**
 * Whether this page's picture (grid card or page view) carries the shared name now, during B's open and back only.
 * Read while rendering: set it as `data-shared-shot`, which globals.css turns into the name.
 */
export function isSharedPage(pageId: string): boolean {
  return sharedPageId === pageId && typeof document !== "undefined" && document.documentElement.dataset.pageMotion === "b"
}

/** Names one element inline (the old state is captured from the DOM as it is now). */
function nameOnly(element: HTMLElement | null) {
  if (element) element.style.viewTransitionName = SHARED_PAGE_NAME
}

function clearSharedSoon() {
  setTimeout(() => {
    sharedPageId = null
    for (const el of document.querySelectorAll<HTMLElement>("[data-page-shot], [data-page-shot-host] > *")) el.style.viewTransitionName = ""
  }, 800)
}

/** Loads a picture and waits until it can be drawn. */
export function decodePicture(src: string): Promise<void> {
  const image = new Image()
  image.src = src
  return image.decode().then(() => rememberReadyPicture(src), () => undefined)
}

/**
 * B's open: warm what the page view draws first (`prepare`: its detail query and picture), at most
 * `SHARED_WAIT_MS`, so it renders at once and its picture is there when the transition captures it. Then the
 * card's picture is named and the navigation starts the transition.
 */
export function sharedOpen(pageId: string, prepare: () => Promise<unknown>, navigate: () => unknown): void {
  const timeout = new Promise<false>((resolve) => setTimeout(() => resolve(false), SHARED_WAIT_MS))
  void Promise.race([prepare().then(() => true, () => false), timeout]).then((ready) => {
    const card = document.querySelector<HTMLElement>(`[data-page-shot="${CSS.escape(pageId)}"]`)
    nameOnly(ready ? card : null)
    sharedPageId = ready ? pageId : null
    void navigate()
    clearSharedSoon()
  })
}

/** B's back: the page's picture is named; the grid's card for it (cached, so drawn at once) takes the name. */
export function sharedBack(pageId: string, navigate: () => unknown): void {
  nameOnly(document.querySelector<HTMLElement>("[data-page-shot-host] > *"))
  sharedPageId = pageId
  void navigate()
  clearSharedSoon()
}
