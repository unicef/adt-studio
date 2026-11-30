import { useLingui } from "@lingui/react/macro"
import type { LayoutZone } from "./layout-drag"

export function useZoneLabels(): Record<LayoutZone, string> {
  const { t } = useLingui()
  return { top: t`Top`, bottom: t`Bottom`, left: t`Left`, right: t`Right`, floating: t`Floating` }
}
