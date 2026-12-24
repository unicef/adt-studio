import { useEffect, useMemo, useState } from "react"
import { activityReviewKind, hasDecision, type ActivityReview } from "./activity-labels"

/** Outlines every control a learner can use, so the preview shows what made
 * ADT Studio ask. Added to the sanitized preview, which runs no scripts. */
const CONTROL_OUTLINE = "<style>input:not([type=hidden]),button,select,textarea,[draggable=true]{outline:2px solid #7c3aed!important;outline-offset:3px;border-radius:4px}</style>"

export function withControlsOutlined(html: string): string {
  return /<\/head>/i.test(html) ? html.replace(/<\/head>/i, `${CONTROL_OUTLINE}</head>`) : CONTROL_OUTLINE + html
}

/** The type a page whose checks failed already has. The server's suggestion is
 * the markup's type spelled as the import accepts it: a raw
 * `activity_custom-drag` would make the import fail. */
export function keepType(item: ActivityReview["items"][number]): string {
  return item.suggestedType
}

/** The activity pages a person answers one by one: which one is open, how many are answered, and its type choices. */
export function useActivityPages(review: ActivityReview, decisions: Record<string, string | null>) {
  const items = useMemo(
    () => review.items.filter((item) => item.status === "needs-review"),
    [review.items],
  )
  const kind = activityReviewKind(review.items)
  const [activeSectionId, setActiveSectionId] = useState(items[0]?.sectionId ?? "")

  useEffect(() => {
    if (!items.some((item) => item.sectionId === activeSectionId)) {
      setActiveSectionId(items[0]?.sectionId ?? "")
    }
  }, [activeSectionId, items])

  const activeIndex = Math.max(0, items.findIndex((item) => item.sectionId === activeSectionId))
  const activeItem = items[activeIndex]
  const classifiedCount = items.filter((item) => hasDecision(decisions, item.sectionId)).length
  const allClassified = classifiedCount === items.length
  const options = activeItem
    // The server's own suggestion (often "Custom activity: external") goes last;
    // the panel puts types that fit the controls first.
    ? [...new Set([...review.typeOptions, activeItem.suggestedType])]
    : []
  const activeItemHasDecision = activeItem
    ? hasDecision(decisions, activeItem.sectionId)
    : false

  const selectItem = (index: number) => {
    const item = items[index]
    if (item) setActiveSectionId(item.sectionId)
  }

  return { items, kind, activeIndex, activeItem, activeItemHasDecision, options, classifiedCount, allClassified, selectItem }
}
