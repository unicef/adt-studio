import { useLingui } from "@lingui/react/macro"
import { RENDER_STRATEGIES } from "@/components/wizard/core/constants"
import { plainTitle } from "./words"

export function useLayoutName(): (strategy: string) => string {
  const { i18n, t } = useLingui()
  return (strategy) => {
    // eslint-disable-next-line lingui/no-unlocalized-strings -- a setting id, never shown
    const words = plainTitle("renderStrategy", strategy) ?? RENDER_STRATEGIES.find((r) => r.id === strategy)?.title
    return words ? i18n._(words) : t`Page layout`
  }
}
