/** The lab `pageview` switch had no effect and is gone; the page grid is the one view. */
export type PageView = "pages" | "items"

export function usePageView(): PageView {
  return "pages"
}
