import { useLingui } from "@lingui/react/macro"
import { Trans } from "@lingui/react/macro"
import { Sparkles } from "lucide-react"
import { getPageThumbnailUrl } from "@/api/client"
import { rectOf } from "../../shared/page-inspector/pageRect"
import type { ImageBounds, PageSize } from "../../shared/page-inspector/types"
import type { Opinion } from "../../extract/prune-review/second-opinion/opinionStore"
import { whyText, type TierResult } from "../../extract/prune-review/tier"
import type { FilteredImage } from "../../extract/prune-review/useFilteredImages"
import { CHANGES, DECIDED, LEFT_OUT_EXPLAIN, LEFT_OUT_HEADLINE } from "../copy"
import { DecisionPane, PageWithBoxes, WhyBlock } from "./DecisionPane"

export type PictureDecided = "back" | "kept" | null

const CHIP = "shrink-0 rounded-full border border-dashed border-[#f59e0b] bg-[#f59e0b]/12 px-2 py-0.5 text-[11px] font-semibold text-[#b45309] dark:text-[#fbbf24]"

function AiLine({ opinion, onAsk, asking }: { opinion: Opinion | null; onAsk: (() => void) | null; asking: boolean }) {
  if (!opinion)
    return (
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[0.88em] text-muted-foreground">
        <Sparkles aria-hidden className="size-3.5" />
        <Trans>No AI answer yet.</Trans>
        {onAsk && (
          <button type="button" onClick={onAsk} disabled={asking} className="font-semibold text-foreground underline-offset-2 hover:underline disabled:opacity-50">
            <Trans>Ask AI about this picture</Trans>
          </button>
        )}
      </p>
    )
  return (
    <p className="flex items-start gap-2 text-[0.88em] leading-relaxed text-foreground">
      <Sparkles aria-hidden className="mt-[0.2em] size-3.5 shrink-0 text-[color:var(--chrome-hex)]" />
      <span>
        <span className="font-semibold">
          {opinion.verdict === "keep" ? <Trans>AI suggests: bring back.</Trans> : opinion.verdict === "unsure" ? <Trans>AI is not sure.</Trans> : <Trans>AI thinks it is fine to leave out.</Trans>}
        </span>{" "}
        <span className="text-muted-foreground">{opinion.reasoning}</span>
      </span>
    </p>
  )
}

/**
 * A left-out picture worth a look (extract-sectioning design §2.4): the page with the picture's place as a dashed amber
 * box and the kept pictures as solid boxes; why it was left out, why check it, the AI's view; Bring back · Keep it out.
 */
export function PictureDecision({
  label,
  item,
  rank,
  kept,
  pageSize,
  opinion,
  onAskAi,
  asking,
  decided,
  onBringBack,
  onKeepOut,
  position,
  onPrev,
  onNext,
  onOpenPage,
  onNextCheck,
  onEscape,
  busy,
  error,
}: {
  label: string
  item: FilteredImage
  rank: TierResult | undefined
  kept: readonly ImageBounds[]
  pageSize: PageSize | null
  opinion: Opinion | null
  onAskAi: (() => void) | null
  asking: boolean
  decided: PictureDecided
  onBringBack: () => void
  onKeepOut: () => void
  position?: { index: number; total: number } | null
  onPrev?: (() => void) | null
  onNext?: (() => void) | null
  onOpenPage?: () => void
  onNextCheck?: (() => void) | null
  onEscape?: () => void
  busy?: boolean
  error?: string | null
}) {
  const { t, i18n } = useLingui()
  const size = item.pageSize ?? pageSize
  const ratio = size ? size.w / size.h : 0.75
  const boxes = size
    ? [
        ...kept.flatMap((bounds, index) => {
          const rect = rectOf({ imageId: `kept-${index}`, number: index + 1, bounds }, size)
          return rect ? [{ key: `kept-${index}`, ...rect, tone: "kept" as const }] : []
        }),
        ...(() => {
          const rect = rectOf({ imageId: item.imageId, number: item.number, bounds: item.bounds }, size)
          return rect ? [{ key: item.key, ...rect, tone: "check" as const, label: String(item.number) }] : []
        })(),
      ]
    : []
  const why = whyText((descriptor) => i18n._(descriptor), rank)
  const explain = LEFT_OUT_EXPLAIN[item.reason.kind]
  const detail = explain ? i18n._(explain) : null
  const sizeLine = item.width && item.height ? t`${item.width} × ${item.height} px.` : null
  return (
    <DecisionPane
      heading={t`Picture ${item.number} on page ${item.pageNumber}`}
      chip={<span className={CHIP}>{decided === "back" ? <Trans>In the book</Trans> : <Trans>Left out</Trans>}</span>}
      decided={decided === "back" ? i18n._(DECIDED.broughtBack) : decided === "kept" ? i18n._(DECIDED.keptOut) : null}
      onPrev={onPrev}
      onNext={onNext}
      onOpenPage={onOpenPage}
      preview={<PageWithBoxes src={getPageThumbnailUrl(label, item.pageId, 800)} ratio={ratio} alt={t`Page ${item.pageNumber}`} boxes={boxes} />}
      body={
        <>
          <WhyBlock title={<Trans>Why it was left out</Trans>}>
            <span className="font-semibold">{i18n._(LEFT_OUT_HEADLINE[item.reason.kind])}</span>
            {(detail || sizeLine) && <span className="text-muted-foreground"> {[sizeLine, detail].filter(Boolean).join(" ")}</span>}
          </WhyBlock>
          {why && (
            <WhyBlock title={<Trans>Why check it</Trans>} tall>
              {why}
            </WhyBlock>
          )}
          <AiLine opinion={opinion} onAsk={onAskAi} asking={asking} />
        </>
      }
      choices={[
        { key: "back", label: <Trans>Bring back</Trans>, onClick: onBringBack, chosen: decided === "back", disabled: busy, shortcut: "B" },
        { key: "keep", label: <Trans>Keep it out</Trans>, onClick: onKeepOut, chosen: decided === "kept", disabled: busy, shortcut: "K" },
      ]}
      changes={i18n._(CHANGES.picture)}
      position={position}
      onNextCheck={onNextCheck}
      onEscape={onEscape}
      error={error}
    />
  )
}
