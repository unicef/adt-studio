import { useState } from "react"
import { Trans, useLingui } from "@lingui/react/macro"
import { Button } from "@/components/ui/button"

/** A page a finding names: its translated label, where the link leads, and how often the finding occurs on it. */
export interface FindingPageLink {
  key: string
  label: string
  href: string
  count?: number
}

const VISIBLE_PAGES = 6

/** The pages a finding names, as links: the first six, then all of them on request. */
export function FindingPageLinks({
  pages,
  onOpenPage,
}: {
  pages: FindingPageLink[]
  onOpenPage: (href: string) => void
}) {
  const { t } = useLingui()
  const [expanded, setExpanded] = useState(false)
  const visiblePages = expanded ? pages : pages.slice(0, VISIBLE_PAGES)

  return (
    <div className="mt-3 space-y-2">
      <div className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground"><Trans>Affected pages</Trans></div>
      <div className="flex flex-wrap gap-2">
        {visiblePages.map((page) => (
          <Button
            key={page.key}
            variant="outline"
            size="sm"
            className="h-7 px-2.5 text-[11px]"
            onClick={() => onOpenPage(page.href)}
          >
            {page.label}
            {page.count !== undefined && page.count > 1 ? <span className="ml-1 text-muted-foreground">({page.count})</span> : null}
          </Button>
        ))}
        {pages.length > VISIBLE_PAGES ? (
          <Button
            variant="ghost"
            size="sm"
            className="h-7 px-2.5 text-[11px]"
            onClick={() => setExpanded((open) => !open)}
          >
            {expanded ? t`Show fewer` : t`Show all ${pages.length}`}
          </Button>
        ) : null}
      </div>
    </div>
  )
}
