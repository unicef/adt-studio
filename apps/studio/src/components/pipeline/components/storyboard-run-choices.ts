import type { StoryboardProtectionSnapshot } from "@adt/types"

/** Display-only projection. Server planner/admission remains authoritative. */
export function storyboardChoiceGroups(snapshot: StoryboardProtectionSnapshot) {
  return {
    manual: snapshot.workProjection?.manual ?? snapshot.pages.filter(page => page.legacyBlank !== "no-content" && page.exists && page.classification === "manual"),
    unknown: snapshot.workProjection?.unknown ?? snapshot.pages.filter(page => page.legacyBlank !== "no-content" && page.exists && page.classification === "unknown"),
  }
}

export function storyboardChoiceWorkCount(snapshot: StoryboardProtectionSnapshot, manual: boolean, legacy: boolean) {
  const projection = snapshot.workProjection
  if (projection) return new Set([
    ...projection.work,
    ...(!snapshot.layoutSwitch && manual ? projection.replacementWork.manual : []),
    ...(!snapshot.layoutSwitch && legacy ? projection.replacementWork.unknown : []),
  ].map(item => item.pageId)).size
  // Compatibility with snapshots captured before the projection was added.
  if (snapshot.layoutSwitch) return snapshot.workCount
  const groups = storyboardChoiceGroups(snapshot)
  return snapshot.workCount + (manual ? groups.manual.length : 0) + (legacy ? groups.unknown.length : 0)
}

export function compactPageRanges(numbers: number[]) {
  const sorted = [...new Set(numbers)].sort((a, b) => a - b)
  const ranges: string[] = []
  for (let index = 0; index < sorted.length; index++) {
    const start = sorted[index]
    let end = start
    while (sorted[index + 1] === end + 1) end = sorted[++index]
    ranges.push(start === end ? String(start) : `${start}–${end}`)
  }
  return ranges.join(", ")
}
