import { useEffect, useState, type RefObject } from "react"

/**
 * True once the element comes within `margin` of the page-by-page column's view (and stays true), so a page
 * group loads its detail only when it's about to be seen. Without IntersectionObserver it is true at once.
 */
export function useNearViewport(ref: RefObject<HTMLElement | null>, margin = 600): boolean {
  const [near, setNear] = useState(false)
  useEffect(() => {
    const element = ref.current
    if (near || !element) return
    if (typeof IntersectionObserver === "undefined") {
      setNear(true)
      return
    }
    const root = element.closest<HTMLElement>("[data-pbp-scroller]")
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) setNear(true)
      },
      { root, rootMargin: `${margin}px 0px` },
    )
    observer.observe(element)
    return () => observer.disconnect()
  }, [ref, margin, near])
  return near
}
