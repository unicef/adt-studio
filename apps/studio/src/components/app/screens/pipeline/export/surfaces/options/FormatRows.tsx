import type { KeyboardEvent } from "react"
import { useLingui } from "@lingui/react/macro"
import { FORMAT_ORDER } from "@/components/pipeline/stages/export/components/FormatPicker"
import type { ExportFormat } from "@/components/pipeline/stages/export/export-formats"
import { cn } from "@/lib/utils"
import { useFormatMeta } from "../ExportParts"
import type { ExportFlow } from "../useExportFlow"

const MOVES: Record<string, 1 | -1> = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }

function moveChoice(event: KeyboardEvent<HTMLDivElement>, flow: ExportFlow) {
  const move = MOVES[event.key]
  if (!move) return
  const radios = [...event.currentTarget.querySelectorAll<HTMLButtonElement>("[role=radio]:enabled")]
  const index = radios.findIndex((radio) => radio === document.activeElement)
  if (index < 0) return
  event.preventDefault()
  const next = radios[(index + move + radios.length) % radios.length]
  next.focus()
  flow.setFormat(next.dataset.format as ExportFormat)
}

function FormatRow({ flow, format, disabled, describedBy }: { flow: ExportFlow; format: ExportFormat; disabled: boolean; describedBy?: string }) {
  const meta = useFormatMeta(flow, format)
  const selected = flow.format === format
  // The usual grey is too light on the picked row's tint.
  const quiet = selected ? "text-foreground/70" : "text-muted-foreground"
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      aria-describedby={disabled ? describedBy : undefined}
      tabIndex={selected ? 0 : -1}
      disabled={disabled}
      data-format={format}
      onClick={() => flow.setFormat(format)}
      className={cn(
        "flex h-14 w-full items-center gap-3 px-4 text-left outline-none transition-colors duration-150 first:rounded-t-xl last:rounded-b-xl focus-visible:ring-2 focus-visible:ring-(--export)/60 focus-visible:ring-inset disabled:cursor-default",
        selected ? "bg-(--export-wash)" : "enabled:hover:bg-muted/50",
      )}
    >
      <span
        aria-hidden
        className={cn("size-[18px] shrink-0 rounded-full border bg-background", selected ? "border-[5.5px] border-(--export)" : "border-muted-foreground/45", disabled && "opacity-50")}
      />
      <span className={cn("flex min-w-0 flex-1 items-center gap-3", disabled && "opacity-50")}>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="flex items-center gap-1.5">
            <span className="truncate text-[14px] leading-[18px] font-semibold">{meta.label}</span>
            {meta.badge && (
              <span
                className={cn(
                  "shrink-0 text-[12px] leading-[18px]",
                  format === "project" ? "rounded-full bg-violet-100 px-2 text-[11px] font-semibold text-violet-800 dark:bg-violet-500/25 dark:text-violet-200" : quiet,
                )}
              >
                {meta.badge}
              </span>
            )}
          </span>
          <span className={cn("truncate text-[12.5px] leading-[17px]", quiet)}>{meta.bestFor}</span>
        </span>
        <span className={cn("shrink-0 text-[12.5px]", quiet)}>{meta.ext}</span>
      </span>
    </button>
  )
}

/**
 * Step 1: which file to make. The whole choice is drawn here, so another look (cards with pictures) replaces this one
 * component: it reads and sets `flow.format`, and offers only the project archive while `flow.block` is set.
 */
export function FormatRows({ flow, describedBy }: { flow: ExportFlow; describedBy?: string }) {
  const { t } = useLingui()
  return (
    <div role="radiogroup" aria-label={t`Format`} className="divide-y rounded-xl border" onKeyDown={(event) => moveChoice(event, flow)}>
      {FORMAT_ORDER.map((format) => (
        <FormatRow key={format} flow={flow} format={format} describedBy={describedBy} disabled={flow.watcher.isPreparing || (!!flow.block && format !== "project")} />
      ))}
    </div>
  )
}
