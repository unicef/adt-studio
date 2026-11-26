import { Trans, useLingui } from "@lingui/react/macro"
import { getPageThumbnailUrl } from "@/api/client"
import { usePage } from "@/hooks/use-pages"
import type { PipelinePage } from "@/components/app/screens/pipeline/shared/usePipelineState"
import { CHANGES, DECIDED } from "../copy"
import { DecisionPane, PageWithBoxes, WhyBlock } from "./DecisionPane"

const CHIP = "shrink-0 rounded-full border border-dashed border-[#f59e0b] bg-[#f59e0b]/12 px-2 py-0.5 text-[11px] font-semibold text-[#b45309] dark:text-[#fbbf24]"

/**
 * A page read from its picture (extract-sectioning design §2.4): the page, the text read from it, and **Text is right**.
 * The text is shown read-only: there is no save path for a page's extracted text without a new API route (gap).
 * "Text is right" is remembered in the check store, on this computer.
 */
export function TextDecision({
  label,
  page,
  title,
  checked,
  onTextOk,
  onNotChecked,
  onOpenPage,
  position,
  onPrev,
  onNext,
  onNextCheck,
  onEscape,
}: {
  label: string
  page: PipelinePage
  title: string
  checked: boolean
  onTextOk: () => void
  onNotChecked: () => void
  onOpenPage: () => void
  position?: { index: number; total: number } | null
  onPrev?: (() => void) | null
  onNext?: (() => void) | null
  onNextCheck?: (() => void) | null
  onEscape?: () => void
}) {
  const { t, i18n } = useLingui()
  const detail = usePage(label, page.pageId)
  const text = detail.data?.text?.trim() ?? page.textPreview
  const ratio = page.pageWidth && page.pageHeight ? page.pageWidth / page.pageHeight : 0.75
  const scanned = !!page.extractionWarning
  return (
    <DecisionPane
      heading={title}
      chip={scanned ? <span className={CHIP}><Trans>Read from the picture</Trans></span> : undefined}
      decided={checked ? i18n._(DECIDED.textOk) : null}
      onPrev={onPrev}
      onNext={onNext}
      onOpenPage={onOpenPage}
      preview={<PageWithBoxes src={getPageThumbnailUrl(label, page.pageId, 800)} ratio={ratio} alt={title} boxes={[]} />}
      body={
        <>
          <WhyBlock title={<Trans>Text read from this page</Trans>}>
            {text ? (
              <p dir="auto" className="max-h-[7.5em] overflow-y-auto rounded-md border bg-muted/30 px-2.5 py-1.5 text-[0.95em] leading-relaxed whitespace-pre-line [scrollbar-width:thin]">
                {text}
              </p>
            ) : (
              <span className="text-muted-foreground">
                <Trans>No text on this page</Trans>
              </span>
            )}
          </WhyBlock>
          {scanned && (
            <p className="text-[0.85em] text-muted-foreground [@media(max-height:800px)]:hidden">
              <Trans>This page has no text you can select, so the text was read from its picture.</Trans>
            </p>
          )}
        </>
      }
      choices={[
        { key: "ok", label: <Trans>Text is right</Trans>, onClick: onTextOk, chosen: checked },
        checked ? { key: "undo", label: <Trans>Not checked yet</Trans>, onClick: onNotChecked } : { key: "open", label: <Trans>Open page</Trans>, onClick: onOpenPage },
      ]}
      changes={i18n._(CHANGES.text)}
      position={position}
      onNextCheck={onNextCheck}
      onEscape={onEscape}
    />
  )
}
