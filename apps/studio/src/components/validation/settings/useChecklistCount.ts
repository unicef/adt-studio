import { plural } from "@lingui/core/macro"
import { useLingui } from "@lingui/react/macro"

/** "10 sections · 39 items": the sections that are on and the items on inside them. */
export function useChecklistCount(active: { sections: number; items: number }): string {
  const { t } = useLingui()
  const sections = t`${plural(active.sections, { one: "# section", other: "# sections" })}`
  const items = t`${plural(active.items, { one: "# item", other: "# items" })}`
  return t`${sections} · ${items}`
}
