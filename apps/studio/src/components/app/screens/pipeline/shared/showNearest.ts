/**
 * Brings an element into view inside its own scrolling list, as `scrollIntoView({ block: "nearest" })` does. That one
 * also moves the place Tab starts from, so on a page just opened the first Tab skipped the whole top bar.
 */
export function showNearest(element: Element | null | undefined) {
  let box = element?.parentElement ?? null
  while (box && !(box.scrollHeight > box.clientHeight && /auto|scroll/.test(getComputedStyle(box).overflowY))) box = box.parentElement
  if (!element || !box) return
  const style = getComputedStyle(box)
  const outer = box.getBoundingClientRect()
  const inner = element.getBoundingClientRect()
  const top = outer.top + (parseFloat(style.scrollPaddingTop) || 0)
  const bottom = outer.top + box.clientHeight - (parseFloat(style.scrollPaddingBottom) || 0)
  if (inner.top < top || inner.height > bottom - top) box.scrollTop += inner.top - top
  else if (inner.bottom > bottom) box.scrollTop += inner.bottom - bottom
}
