import type { ReactNode, Ref } from "react"
import { Trans, useLingui } from "@lingui/react/macro"
import { BookOpen, X } from "lucide-react"
import type { AdtBundleImportPreview } from "@/api/client"
import { parseGuide } from "@/components/import/ImportReview/guide-markdown"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { CopyButton } from "../CopyButton"
import { BUTTON, SCROLL_BOX } from "../importLook"
import { RepairHeader } from "./RepairRequest"

/** The rules the export must follow, in place of the repair request until it is closed. */
export function RepairGuide({ guide, closeRef, onClose }: { guide: AdtBundleImportPreview["agentGuide"]; closeRef: Ref<HTMLButtonElement>; onClose: () => void }) {
  const { t } = useLingui()
  const version = guide.currentVersion
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 animate-in fade-in-0 duration-200 motion-reduce:animate-none">
      <RepairHeader
        icon={BookOpen}
        title={<Trans>AI repair guide</Trans>}
        text={<Trans>The rules ADT Studio checks. Your assistant gets them with the repair request.</Trans>}
        action={(
          <Button ref={closeRef} type="button" variant="outline" onClick={onClose} className={BUTTON}>
            <X aria-hidden />
            <Trans>Close the guide</Trans>
          </Button>
        )}
      />
      {/* English, for the assistant, like the request. */}
      <div role="region" aria-label={t`AI repair guide`} lang="en" tabIndex={0} className={cn(SCROLL_BOX, "flex flex-col gap-2.5 outline-none focus-visible:ring-2 focus-visible:ring-ring")}>
        <GuideBody markdown={guide.currentGuide} />
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-2">
        <CopyButton main value={guide.repairPrompt}><Trans>Copy repair request</Trans></CopyButton>
        <CopyButton value={guide.currentGuide}><Trans>Copy full guide</Trans></CopyButton>
        <span className="ml-auto text-[12.5px] text-muted-foreground">
          {guide.status === "current" ? <Trans>Guide version {version} · already in the archive</Trans> : <Trans>Guide version {version} · not yet in the archive</Trans>}
        </span>
      </div>
    </div>
  )
}

function inline(text: string): ReactNode[] {
  return text.split(/(`[^`]+`|\*\*[^*]+\*\*)/g).filter(Boolean).map((part, index) => {
    if (part.startsWith("`")) return <code key={index} className="rounded bg-foreground/[0.07] px-1 py-0.5 font-mono text-[11.5px] break-words">{part.slice(1, -1)}</code>
    if (part.startsWith("**")) return <strong key={index} className="font-semibold">{part.slice(2, -2)}</strong>
    return part
  })
}

function GuideBody({ markdown }: { markdown: string }) {
  return parseGuide(markdown).map((block, index) => {
    if (block.kind === "heading") {
      return <p key={index} className={cn("shrink-0 font-semibold", block.level <= 2 ? "mt-1.5 text-[14px]" : "text-[13px]")}>{inline(block.text)}</p>
    }
    if (block.kind === "list") {
      const List = block.ordered ? "ol" : "ul"
      return (
        <List key={index} className={cn("flex shrink-0 flex-col gap-1 pl-5", block.ordered ? "list-decimal" : "list-disc marker:text-brand-600")}>
          {block.items.map((item, itemIndex) => <li key={itemIndex}>{inline(item)}</li>)}
        </List>
      )
    }
    if (block.kind === "table") {
      return (
        <div key={index} className="shrink-0 overflow-x-auto rounded-lg border bg-card">
          <table className="w-full text-left">
            <tbody className="divide-y">
              {block.rows.map((row, rowIndex) => (
                <tr key={rowIndex} className={cn(rowIndex === 0 && "bg-muted font-semibold")}>
                  {row.map((cell, cellIndex) => <td key={cellIndex} className="px-2.5 py-1.5 align-top">{inline(cell)}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )
    }
    if (block.kind === "code") return <pre key={index} className="shrink-0 rounded-lg bg-muted px-3 py-2 font-mono text-[11.5px] break-words whitespace-pre-wrap">{block.text}</pre>
    return <p key={index} className="shrink-0">{inline(block.text)}</p>
  })
}
