/** Go to page: bring the page's card into view and put the focus on it (after the grid has rendered it). */
export function jumpToCard(pageId: string) {
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      const card = document.querySelector<HTMLElement>(`[data-oldgrid] [data-page-card="${CSS.escape(pageId)}"]`)
      if (!card) return
      // eslint-disable-next-line lingui/no-unlocalized-strings -- a media query, not UI text
      const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches
      card.scrollIntoView({ block: "center", behavior: reduce ? "auto" : "smooth" })
      const focusable = card.matches("button") ? card : card.querySelector<HTMLElement>("[data-card-open]")
      ;(focusable ?? card).focus({ preventScroll: true })
    }),
  )
}
