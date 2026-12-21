/**
 * All pages ↔ page view motion (board card 5, B; Extract and Sectioning): the clicked page grows into place and
 * shrinks back into its card. It is drawn by the View Transitions the page param already starts (`usePageParam`);
 * this module only tells the CSS in globals.css which move is under way:
 *
 * - `<html data-page-motion-dir="open" | "back" | "next" | "prev">` (absent: the short cross-fade of the other stages).
 * - The clicked card's picture and the page in the page view carry one name, `SHARED_PAGE_NAME`, so the browser
 *   grows the one into the other. The old element is named inline right before the navigation; the new one carries
 *   the name from its first render (`isSharedPage`), which only works if it is on screen when the transition
 *   captures it (a named element that turns up later stays hidden until the end). So the open first warms the page
 *   (its detail and picture, `usePreparePage`), and gives up on the shared picture if that takes too long: the card
 *   then just fades. Page to page has no shared picture.
 * - With reduced motion nothing slides or grows: globals.css fades the new content in (120 ms).
 */
import { useCallback, useEffect } from "react"
import { rememberReadyPicture } from "@/components/app/screens/pipeline/shared/page-thumbnail/pageThumbnail"

export type PageMotionDir = "open" | "back" | "next" | "prev"

export const SHARED_PAGE_NAME = "page-shot"

/** The page view's content: it moves on its own while the card around it stays. */
// eslint-disable-next-line lingui/no-unlocalized-strings -- CSS class, not UI text
export const PAGE_CONTENT_CLASS = "[view-transition-name:page-content]"

/** Clears the mark when the step goes away. */
export function clearPageMotion(): void {
  if (typeof document === "undefined") return
  delete document.documentElement.dataset.pageMotionDir
}

/** Stages whose page view grows out of its card (the others keep the short cross-fade). */
const PAGE_MOTION_SLUGS: ReadonlySet<string> = new Set(["extract", "sectioning"])

/** Whether this stage's all pages ↔ page view move grows the page. */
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

/** The stage's page motion. `mark(from, to)` marks the move right before its navigation and says whether it animates. */
export function usePageMotion(slug: string, pages: readonly NumberedPage[]) {
  useEffect(() => clearPageMotion, [])
  const mark = useCallback(
    (from: string | null, to: string | null): boolean => {
      if (!hasPageMotion(slug)) return false
      document.documentElement.dataset.pageMotionDir = motionDir(from, to, pages)
      return true
    },
    [slug, pages],
  )
  return { mark }
}

/** How long the open waits for the page's detail and picture before it moves without the shared picture. */
const SHARED_WAIT_MS = 300

/** The page whose picture is shared by the move under way (the card's and the page view's), or null. */
let sharedPageId: string | null = null

/**
 * Whether this page's picture (grid card or page view) carries the shared name now, during an open and a back only.
 * Read while rendering: set it as `data-shared-shot`, which globals.css turns into the name.
 */
export function isSharedPage(pageId: string): boolean {
  return sharedPageId === pageId && typeof document !== "undefined"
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
 * The open: warm what the page view draws first (`prepare`: its detail query and picture), at most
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

/** The back: the page's picture is named; the grid's card for it (cached, so drawn at once) takes the name. */
export function sharedBack(pageId: string, navigate: () => unknown): void {
  nameOnly(document.querySelector<HTMLElement>("[data-page-shot-host] > *"))
  sharedPageId = pageId
  void navigate()
  clearSharedSoon()
}
