import { useState, type ReactNode, type Ref } from "react"
import { Trans, useLingui } from "@lingui/react/macro"
import { Check, Download, Puzzle, type LucideIcon } from "lucide-react"
import { repairRequestPointer } from "@/components/import/ImportProject/repair-prompt"
import { Button } from "@/components/ui/button"
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip"
import { saveTextFile } from "@/lib/save-text-file"
import { cn } from "@/lib/utils"
import { CopyButton } from "../CopyButton"
import { BUTTON, SCROLL_BOX, TONE_TEXT } from "../importLook"

export function RepairHeader({ icon: Icon, title, text, action }: { icon: LucideIcon; title: ReactNode; text: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex shrink-0 items-center gap-3">
      <span className="grid size-[34px] shrink-0 place-items-center rounded-[10px] bg-brand-50 text-brand-700">
        <Icon aria-hidden className="size-4" />
      </span>
      <div className="min-w-0 flex-1">
        <h3 className="text-[14px] leading-[18px] font-semibold">{title}</h3>
        <p className="text-[12.5px] leading-[17px] text-muted-foreground">{text}</p>
      </div>
      {action}
    </div>
  )
}

/**
 * The request for an AI assistant, readable before it is copied. It can also be saved, for assistants that refuse a
 * paste this long (#1246); once saved, the line to give the assistant instead stays under the buttons.
 */
export function RepairRequest({ text, copyValue = text, fileName, headerAction, actions, note, hidden, className, boxRef }: {
  text: string
  /** What Copy and Download use, when it carries more than the box shows. */
  copyValue?: string
  fileName: string
  headerAction?: ReactNode
  /** At the end of the button row. */
  actions?: ReactNode
  note?: ReactNode
  hidden?: boolean
  className?: string
  boxRef?: Ref<HTMLPreElement>
}) {
  const { t } = useLingui()
  const [savedAs, setSavedAs] = useState<string | null>(null)
  const download = async () => {
    if (await saveTextFile(fileName, copyValue)) setSavedAs(fileName)
  }
  const saved = savedAs === fileName ? fileName : null
  return (
    <div hidden={hidden} className={cn("flex min-h-0 flex-col gap-3 text-left", hidden && "hidden", className)}>
      <RepairHeader
        icon={Puzzle}
        title={<Trans>Repair request</Trans>}
        text={<Trans>Give it to your AI assistant together with the unzipped archive.</Trans>}
        action={headerAction}
      />
      {/* English, for the assistant, whatever language the app is in. */}
      <pre ref={boxRef} role="region" aria-label={t`Repair request`} lang="en" tabIndex={0} className={cn(SCROLL_BOX, "font-sans break-words whitespace-pre-wrap outline-none focus-visible:ring-2 focus-visible:ring-ring")}>
        {text}
      </pre>
      <div className="flex shrink-0 flex-wrap items-center gap-2">
        <CopyButton main value={copyValue}><Trans>Copy repair request</Trans></CopyButton>
        <TooltipProvider delayDuration={300}>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button type="button" variant="outline" onClick={() => void download()} className={BUTTON}>
                <Download aria-hidden />
                <Trans>Download repair request</Trans>
              </Button>
            </TooltipTrigger>
            <TooltipContent side="top" className="max-w-[300px] text-xs leading-relaxed">
              <Trans>Saves the full request as {fileName}. Use it when the request is too long to paste into your AI assistant.</Trans>
            </TooltipContent>
          </Tooltip>
        </TooltipProvider>
        {actions && <div className="ml-auto flex items-center gap-2">{actions}</div>}
      </div>
      {note && <p className="shrink-0 text-[12.5px] leading-[18px] text-muted-foreground">{note}</p>}
      {/* Here before any download, so the news is read out when it fills in. */}
      <div role="status" aria-label={t`Download status`} className={cn("shrink-0", !saved && "sr-only")}>
        {saved && (
          <div className="flex flex-col items-start gap-1.5 rounded-xl border border-emerald-300 bg-emerald-50 px-3.5 py-2.5 text-[12.5px] leading-[18px] dark:border-emerald-500/40 dark:bg-emerald-500/10">
            <p className={cn("flex items-center gap-1.5 font-semibold", TONE_TEXT.green)}>
              <Check aria-hidden className="size-3.5" />
              <Trans>Saved {saved}</Trans>
            </p>
            <p><Trans>Now give your assistant this line instead of the whole request:</Trans></p>
            <div className="flex flex-wrap items-center gap-2">
              <code lang="en" className="rounded-md bg-foreground/[0.07] px-2 py-1 font-sans break-all">{repairRequestPointer(saved)}</code>
              <CopyButton value={repairRequestPointer(saved)} className="h-7 text-[12.5px]"><Trans>Copy line</Trans></CopyButton>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
