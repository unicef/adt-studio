import type { ReactNode } from "react"
import { Trans, useLingui } from "@lingui/react/macro"
import { Pencil } from "lucide-react"
import type { SetupBookFactId, SetupDecided, SetupRecommendation } from "@adt/types"
import { cn } from "@/lib/utils"
import { Cover } from "../../ending/Cover"
import { NameField } from "../nameField"
import type { ScreenId } from "../screens"
import { screenTitle } from "../words"
import { useSummaryDetails } from "./summaryDetails"

type Summary = { rec: SetupRecommendation; facts: SetupBookFactId[]; screens: ScreenId[]; values: Record<ScreenId, string>; settings: SetupDecided; pageCount: number }

function SettingsList({ rec, facts, screens, values, settings, pageCount, onEdit, compact = false }: Summary & { onEdit?: (screen: ScreenId) => void; compact?: boolean }) {
  const { i18n, t } = useLingui()
  const details = useSummaryDetails(rec, settings, facts, pageCount)
  const shown = screens.filter((s) => s !== "name")
  return (
    <ul className={cn("flex flex-col", !compact && "lg:grid lg:grid-cols-2 lg:gap-x-6")}>
      {shown.map((s, i) => {
        const title = i18n._(screenTitle(s, facts))
        const detail = details[s]
        return (
          <li key={s} className={cn("flex items-start gap-3 border-border/70 transition-[padding] duration-300 ease-out motion-reduce:transition-none", compact ? "py-1.5 [@media(max-height:820px)]:py-1" : "py-2.5 [@media(max-height:800px)]:py-1.5", i > 0 && "border-t", !compact && "lg:[&:nth-child(2)]:border-t-0")}>
            <div className={cn("flex min-w-0 flex-1 flex-col gap-0.5 sm:flex-row sm:gap-3", !compact && "lg:flex-col lg:gap-0.5")}>
              <span className={cn("shrink-0 text-[13px] text-foreground/70 sm:pt-0.5", compact ? "sm:w-[200px] sm:whitespace-nowrap" : "sm:w-[150px] lg:w-auto")}>{title}</span>
              <div className="flex min-w-0 flex-col gap-0.5">
                <span className={cn("font-medium", compact ? "text-[14px]" : "text-[14.5px] lg:text-[15.5px]")}>{values[s]}</span>
                {detail && !compact && <span className="text-[12.5px] leading-snug text-foreground/70">{detail}</span>}
              </div>
            </div>
            {onEdit && (
              <button type="button" onClick={() => onEdit(s)} aria-label={t`Edit ${title}`} className="lc-link -mr-2 -mt-1 inline-flex min-h-9 shrink-0 items-center gap-1 px-2.5 text-[13.5px] font-medium">
                <Pencil aria-hidden className="size-3.5" />
                <span className={cn(!compact && "lg:sr-only")}>
                  <Trans>Edit</Trans>
                </span>
              </button>
            )}
          </li>
        )
      })}
    </ul>
  )
}

export function BookCard({ cover, status, onCreate, onEdit, readOnly = false, done = false, children, ...summary }: Summary & { cover: string | null | undefined; status: ReactNode; onCreate?: () => void; onEdit?: (screen: ScreenId) => void; readOnly?: boolean; done?: boolean; children?: ReactNode }) {
  return (
    <div className="lc-surface flex gap-6 p-5 lg:gap-8 lg:p-6 [@media(max-height:820px)]:py-4">
      <Cover src={cover} done={done} width={140} className="hidden self-start sm:block [@media(max-height:820px)]:hidden" />
      <div className="flex min-w-0 flex-1 flex-col">
        {status}
        <div className="mt-2">
          <NameField onEnter={onCreate} readOnly={readOnly} />
        </div>
        <div className="mt-3 border-t border-border">
          <SettingsList {...summary} onEdit={readOnly ? undefined : onEdit} compact={readOnly} />
        </div>
        {children}
      </div>
    </div>
  )
}
