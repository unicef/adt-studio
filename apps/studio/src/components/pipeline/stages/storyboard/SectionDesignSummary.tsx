import { Link } from "@tanstack/react-router"
import { useLingui } from "@lingui/react/macro"
import { STORYBOARD_COMPONENT_TAG_PREFIX, type SectionDesignUsage } from "@adt/types"

export function SectionDesignSummary({
  bookLabel,
  usage,
  html,
}: {
  bookLabel: string
  usage: SectionDesignUsage
  html: string
}) {
  const { t } = useLingui()
  const doc = new DOMParser().parseFromString(html, "text/html")
  const keys = [...new Set(usage.components.map((component) => component.key))]
    .filter((key) => doc.querySelector(`${STORYBOARD_COMPONENT_TAG_PREFIX}${key}`))
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 border-t px-4 py-1.5 text-xs text-muted-foreground">
      <span className="font-medium uppercase tracking-wider">{t`Design`}</span>
      <Link
        to="/books/$label/$step/settings"
        params={{ label: bookLabel, step: "storyboard" }}
        search={{ tab: "book-design" }}
        className="text-[10px] underline underline-offset-2 hover:text-foreground"
      >
        {usage.version === undefined ? t`Book design` : t`Book design v${usage.version}`}
      </Link>
      <span className="text-[10px]">
        {usage.fallback
          ? t`Reusable components did not work here, so this section uses standard page generation.`
          : keys.length > 0
            ? t`Components: ${keys.join(", ")}`
            : t`No components used`}
      </span>
    </div>
  )
}