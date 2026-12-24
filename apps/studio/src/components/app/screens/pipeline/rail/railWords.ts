import { useCallback, useMemo } from "react"
import { plural } from "@lingui/core/macro"
import { useLingui } from "@lingui/react/macro"
import type { RailEntry, RailFilterKey } from "./railModel"

/** The words of the rail: state words shown in the row and the row's full name (§2.2, §2.9). */
export function useRailWords(storyboard: boolean) {
  const { t } = useLingui()
  const stateWord = useCallback(
    (entry: RailEntry): string | null => {
      if (entry.stateLabel) return entry.stateLabel
      switch (entry.state) {
        case "running":
          return storyboard ? t`Building…` : t`Working…`
        case "waiting":
          return t`Waiting`
        case "failed":
          return storyboard ? t`Not built` : t`Failed`
        case "skipped":
          return t`Skipped`
        case "stale":
          return t`Out of date`
        default:
          return null
      }
    },
    [storyboard, t],
  )
  const name = useCallback(
    (entry: RailEntry): string => {
      const parts = [entry.title]
      const state = stateWord(entry)
      if (state) parts.push(state.replace(/…$/, ""))
      if (entry.leftOut) parts.push(t`Left out of the book`)
      if (entry.check === "look") parts.push(t`needs a look`)
      if (entry.check === "done") parts.push(t`checked`)
      if (entry.countLabel) parts.push(entry.countLabel)
      for (const flag of entry.flags ?? []) parts.push(flag.label)
      if (entry.comments) parts.push(t`${plural(entry.comments, { one: "# comment waiting", other: "# comments waiting" })}`)
      if (entry.edited) parts.push(t`Edited by you`)
      if (entry.sub) parts.push(entry.sub)
      return parts.join(", ")
    },
    [stateWord, t],
  )
  const filterLabels = useMemo<Record<RailFilterKey, string>>(
    () => ({
      all: t`All`,
      failed: storyboard ? t`Not built` : t`Failed`,
      stale: t`Out of date`,
      running: storyboard ? t`Building` : t`Working`,
      leftOut: t`Left out`,
      edited: t`Edited by you`,
      comments: t`Comments`,
    }),
    [storyboard, t],
  )
  return { stateWord, name, filterLabels }
}
