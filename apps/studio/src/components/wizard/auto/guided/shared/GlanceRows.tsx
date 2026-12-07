import type { ReactNode } from "react"
import { Trans } from "@lingui/react/macro"
import { Smartphone, ThumbsUp, TriangleAlert, type LucideIcon } from "lucide-react"
import { cn } from "@/lib/utils"

/**
 * An option at a glance, one icon row each: the books it suits, how it reads on a phone, and what
 * to keep in mind. `sm`: list items in a card's hover details (inside a `ul`). `md`: lines under the
 * picked layout on Look, where `hideOnShort` lets the first two give way on a short window (they're
 * in each card's hover and in Explain the options).
 */
export function GlanceRows({ best, bestLabel, phone, watch, size, hideOnShort = false }: { best?: string; /** "Best for:" unless said otherwise. */ bestLabel?: ReactNode; phone?: string; watch?: string; size: "sm" | "md"; hideOnShort?: boolean }) {
  const rows: { key: string; Icon: LucideIcon; tone: string; label: ReactNode; text: string; short?: string }[] = []
  // eslint-disable-next-line lingui/no-unlocalized-strings -- a media-query class, never shown
  if (best) rows.push({ key: "best", Icon: ThumbsUp, tone: "text-brand-500", label: bestLabel ?? <Trans>Best for:</Trans>, text: best, short: "[@media(max-height:820px)]:hidden" })
  // eslint-disable-next-line lingui/no-unlocalized-strings -- a media-query class, never shown
  if (phone) rows.push({ key: "phone", Icon: Smartphone, tone: "text-brand-500", label: <Trans>On a phone:</Trans>, text: phone, short: "[@media(max-height:780px)]:hidden" })
  if (watch) rows.push({ key: "watch", Icon: TriangleAlert, tone: "text-amber-500", label: <Trans>Keep in mind:</Trans>, text: watch })
  return rows.map(({ key, Icon, tone, label, text, short }) => {
    const words = (
      <>
        <Icon aria-hidden className={cn(size === "sm" ? "mt-0.5 size-3.5" : "mt-[3px] size-4", "shrink-0", tone)} />
        <span>
          <span className="font-medium">{label}</span> <span className="text-muted-foreground">{text}</span>
        </span>
      </>
    )
    return size === "sm" ? (
      <li key={key} className="flex gap-2">
        {words}
      </li>
    ) : (
      <span key={key} className={cn("gd-optional flex items-start gap-2", hideOnShort && short)}>
        {words}
      </span>
    )
  })
}
