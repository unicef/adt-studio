import type { ReactNode } from "react"
import { Plural, Trans, useLingui } from "@lingui/react/macro"
import { Pencil } from "lucide-react"
import type { SetupBookFactId, SetupDecided, SetupRecommendation } from "@adt/types"
import { cn } from "@/lib/utils"
import { Cover } from "../../ending/parts"
import { NameField } from "../nameField"
import type { ScreenId } from "../screens"
import { screenTitle } from "../words"
import { useSummaryDetails } from "./summaryDetails"

type Summary = { rec: SetupRecommendation; facts: SetupBookFactId[]; screens: ScreenId[]; values: Record<ScreenId, string>; settings: SetupDecided; pageCount: number }

/**
 * The choices in short, each with what it means for the book; with `onEdit`, each has an Edit
 * button that opens its screen and comes back here. Read-only (no `onEdit`) once the book exists.
 */
export function SettingsList({ rec, facts, screens, values, settings, pageCount, onEdit }: Summary & { onEdit?: (screen: ScreenId) => void }) {
  const { i18n, t } = useLingui()
  const details = useSummaryDetails(rec, settings, facts, pageCount)
  const shown = screens.filter((s) => s !== "name")
  return (
    <ul className="flex flex-col">
      {shown.map((s, i) => {
        const title = i18n._(screenTitle(s, facts))
        const detail = details[s]
        return (
          <li key={s} className={cn("flex items-start gap-3 border-border/70 py-2.5 [@media(max-height:800px)]:py-1.5", i > 0 && "border-t")}>
            <div className="flex min-w-0 flex-1 flex-col gap-0.5 sm:flex-row sm:gap-3">
              <span className="shrink-0 text-[13px] text-foreground/70 sm:w-[150px] sm:pt-0.5">{title}</span>
              <div className="flex min-w-0 flex-col gap-0.5">
                <span className="text-[14.5px] font-medium lg:text-[15.5px]">{values[s]}</span>
                {detail && <span className="text-[12.5px] leading-snug text-foreground/70">{detail}</span>}
              </div>
            </div>
            {onEdit && (
              <button type="button" onClick={() => onEdit(s)} aria-label={t`Edit ${title}`} className="lc-link -mr-2 -mt-1 inline-flex min-h-9 shrink-0 items-center gap-1 px-2.5 text-[13.5px] font-medium">
                <Pencil aria-hidden className="size-3.5" />
                <Trans>Edit</Trans>
              </button>
            )}
          </li>
        )
      })}
    </ul>
  )
}

/**
 * Step 4's book card, before and after Set up: the PDF's first page as its cover, then (before)
 * the book's name to type and the choices with Edit, or (after, `name` given) the book's name and
 * the choices to read, with `children` under them (what happens next). `status` is the line above.
 */
export function BookCard({ cover, fileName, status, name, onCreate, onEdit, done = false, children, ...summary }: Summary & { cover: string | null | undefined; fileName: string | undefined; status: ReactNode; name?: string; onCreate?: () => void; onEdit?: (screen: ScreenId) => void; done?: boolean; children?: ReactNode }) {
  return (
    <div className="lc-surface flex gap-6 p-5 lg:gap-8 lg:p-6">
      <Cover src={cover} done={done} width={140} className="hidden self-start sm:block" />
      <div className="flex min-w-0 flex-1 flex-col">
        {status}
        {name != null ? (
          <>
            <h2 id="gd-end-title" className="mt-1 break-words text-[22px] font-semibold leading-tight tracking-[-0.01em]">
              {name}
            </h2>
            <p className="mt-0.5 truncate text-[13px] text-foreground/70">
              {fileName} · <Plural value={summary.pageCount} one="# page" other="# pages" />
            </p>
          </>
        ) : (
          <div className="mt-2">
            <NameField onEnter={onCreate} />
          </div>
        )}
        <div className="mt-3 border-t border-border">
          <SettingsList {...summary} onEdit={onEdit} />
        </div>
        {children}
      </div>
    </div>
  )
}
