import type { ReactNode } from "react"
import { Trans, useLingui } from "@lingui/react/macro"
import { BookOpen, X } from "lucide-react"
import type { AdtBundleImportPreview } from "@/api/client"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { CopyTextButton } from "./CopyTextButton"
import { parseGuide } from "./guide-markdown"

function inline(text: string): ReactNode[] {
  return text.split(/(`[^`]+`|\*\*[^*]+\*\*)/g).filter(Boolean).map((part, index) => {
    if (part.startsWith("`")) {
      return <code key={index} className="rounded bg-muted px-1 py-0.5 font-mono text-[11.5px] text-foreground">{part.slice(1, -1)}</code>
    }
    if (part.startsWith("**")) return <strong key={index} className="font-semibold text-foreground">{part.slice(2, -2)}</strong>
    return part
  })
}

function GuideBody({ markdown }: { markdown: string }) {
  return (
    <div className="flex flex-col gap-3 text-[13px] leading-relaxed text-muted-foreground">
      {parseGuide(markdown).map((block, index) => {
        if (block.kind === "heading") {
          return (
            <p key={index} className={cn("font-semibold text-foreground", block.level <= 2 ? "mt-2 text-[15px]" : "mt-1 text-[13.5px]")}>
              {inline(block.text)}
            </p>
          )
        }
        if (block.kind === "list") {
          const List = block.ordered ? "ol" : "ul"
          return (
            <List key={index} className={cn("flex flex-col gap-1.5 pl-5", block.ordered ? "list-decimal" : "list-disc marker:text-brand-500")}>
              {block.items.map((item, itemIndex) => <li key={itemIndex}>{inline(item)}</li>)}
            </List>
          )
        }
        if (block.kind === "table") {
          return (
            <div key={index} className="overflow-x-auto rounded-md border border-border">
              <table className="w-full text-left text-[12.5px]">
                <tbody>
                  {block.rows.map((row, rowIndex) => (
                    <tr key={rowIndex} className={cn("border-b border-border last:border-b-0", rowIndex === 0 && "bg-muted font-semibold text-foreground")}>
                      {row.map((cell, cellIndex) => <td key={cellIndex} className="px-2.5 py-1.5 align-top">{inline(cell)}</td>)}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        }
        if (block.kind === "code") {
          return <pre key={index} className="whitespace-pre-wrap break-words rounded-md bg-muted px-3 py-2 font-mono text-[11.5px] text-foreground">{block.text}</pre>
        }
        return <p key={index}>{inline(block.text)}</p>
      })}
    </div>
  )
}

/** The AI repair guide, shown beside the problems instead of in a dialog. */
export function RepairGuide({
  guide,
  onClose,
  className,
  inert,
}: {
  guide: AdtBundleImportPreview["agentGuide"]
  onClose: () => void
  className?: string
  inert?: boolean
}) {
  const { t } = useLingui()
  const version = guide.currentVersion
  return (
    <section
      aria-label={t`AI repair guide`}
      inert={inert}
      className={cn("flex min-h-0 min-w-0 flex-col overflow-hidden rounded-xl border border-brand-200 bg-card dark:border-brand-800", className)}
    >
      <header className="flex items-center gap-3 border-b border-border bg-brand-500/5 px-4 py-3">
        <BookOpen aria-hidden="true" className="size-[18px] shrink-0 text-brand-600 dark:text-brand-400" />
        <div className="min-w-0 flex-1">
          <h3 className="text-sm font-semibold text-foreground"><Trans>AI repair guide</Trans></h3>
          <p className="text-xs text-muted-foreground"><Trans>The rules ADT Studio checks. Your assistant gets them with the repair request.</Trans></p>
        </div>
        <Button type="button" variant="ghost" size="sm" onClick={onClose} aria-label={t`Close the guide`} className="size-8 p-0">
          <X className="size-4" />
        </Button>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
        <GuideBody markdown={guide.currentGuide} />
      </div>
      <footer className="flex flex-wrap items-center gap-2 border-t border-border px-4 py-3">
        <CopyTextButton value={guide.repairPrompt}><Trans>Copy repair request</Trans></CopyTextButton>
        <CopyTextButton value={guide.currentGuide}><Trans>Copy full guide</Trans></CopyTextButton>
        <span className="ml-auto text-xs text-muted-foreground">
          {guide.status === "current" ? <Trans>Guide version {version} · already in the archive</Trans> : <Trans>Guide version {version} · not yet in the archive</Trans>}
        </span>
      </footer>
    </section>
  )
}
