import type { ReactNode } from "react"
import type { LucideIcon } from "lucide-react"
import { PRIMARY_BUTTON } from "@/components/app/screens/pipeline/parts/partsLook"
import { cn } from "@/lib/utils"
import type { Status, Tone } from "@/components/import/ImportReview/use-review-model"

/** The page's buttons: 34 px, like the rest of the app's screens. */
export const BUTTON = "h-[34px] gap-2 rounded-lg px-3 text-[13px] font-semibold"
export const MAIN_BUTTON = cn(BUTTON, PRIMARY_BUTTON, "disabled:bg-muted disabled:text-muted-foreground disabled:opacity-100")
export const CARD = "rounded-2xl border bg-card"
export const SCROLL_BOX = "min-h-[120px] flex-1 overflow-y-auto rounded-[10px] border bg-muted/40 px-4 py-3 text-[12.5px] leading-[19px] text-foreground"

/** What the page moves the focus to when its state changes (useStateFocus). Its description is read with it. */
export const STATE_HEADING = { tabIndex: -1, "data-import-focus": "" } as const
export const STATE_NOTE_ID = "import-state-note"

const TINT: Record<Tone, string> = {
  green: "bg-emerald-50 dark:bg-emerald-500/10",
  amber: "bg-amber-50 dark:bg-amber-500/10",
  red: "bg-red-50 dark:bg-red-500/10",
  blue: "bg-brand-50",
}

export const TONE_TEXT: Record<Tone, string> = {
  green: "text-emerald-800 dark:text-emerald-400",
  amber: "text-amber-800 dark:text-amber-300",
  red: "text-red-700 dark:text-red-300",
  blue: "text-brand-800",
}

/** A state in a word or two. */
export function Pill({ tone, icon: Icon, children }: { tone: Tone | "plain"; icon?: LucideIcon; children: ReactNode }) {
  return (
    <span
      className={cn(
        "inline-flex h-[22px] shrink-0 items-center gap-1.5 rounded-full px-2.5 text-[11.5px] font-semibold whitespace-nowrap tabular-nums",
        tone === "plain" && "bg-muted text-foreground/75",
        tone === "green" && "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300",
        tone === "amber" && "bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300",
        tone === "red" && "bg-red-100 text-red-700 dark:bg-red-500/15 dark:text-red-300",
        tone === "blue" && "bg-brand-100 text-brand-800",
      )}
    >
      {Icon && <Icon aria-hidden className="size-3" />}
      {children}
    </span>
  )
}

/** What ADT Studio found, on a tint of its tone. */
export function StatusNote({ status, id, children }: { status: Status; id?: string; children?: ReactNode }) {
  const Icon = status.icon
  return (
    <div className={cn("flex shrink-0 items-start gap-2.5 rounded-xl px-3 py-2.5", TINT[status.tone])}>
      <Icon aria-hidden className={cn("mt-0.5 size-4 shrink-0", TONE_TEXT[status.tone])} />
      <div className="min-w-0 flex-1">
        <div id={id}>
          <p className={cn("text-[13px] leading-5 font-semibold", TONE_TEXT[status.tone])}>{status.title}</p>
          <p className="text-[12.5px] leading-[18px] text-pretty text-foreground/80">{status.text}</p>
        </div>
        {children}
      </div>
    </div>
  )
}

/** A full-width message above the book: importing, a failed import, activities to answer. */
export function Banner({ tone, icon, actions, children, below, label }: {
  tone: "amber" | "red" | "blue"
  icon: ReactNode
  actions?: ReactNode
  children: ReactNode
  /** Opens under the row, such as the error's details. */
  below?: ReactNode
  label?: string
}) {
  return (
    <section
      aria-label={label}
      className={cn(
        "shrink-0 rounded-2xl border px-4 py-3 animate-in fade-in-0 duration-200 motion-reduce:animate-none",
        TINT[tone],
        tone === "amber" && "border-amber-300/80 dark:border-amber-500/40",
        tone === "red" && "border-red-300/80 dark:border-red-500/40",
        tone === "blue" && "border-brand-200",
      )}
    >
      <div className="flex items-center gap-4">
        <div className="flex min-w-0 flex-1 items-start gap-3">
          <span aria-hidden className={cn("mt-px grid size-[18px] shrink-0 place-items-center [&_svg]:size-[18px]", TONE_TEXT[tone])}>{icon}</span>
          <div className="min-w-0 flex-1">{children}</div>
        </div>
        {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
      </div>
      {below}
    </section>
  )
}
