import { Trans, useLingui } from "@lingui/react/macro"
import { getSourcePdfThumbnailUrl } from "@/api/client"
import type { SpreadItem } from "../useSetupChecks"
import { CHANGES, DECIDED } from "../copy"
import { DecisionPane, WhyBlock } from "./DecisionPane"

const CHIP = "shrink-0 rounded-full border border-dashed border-[#f59e0b] bg-[#f59e0b]/12 px-2 py-0.5 text-[11px] font-semibold text-[#b45309] dark:text-[#fbbf24]"

/**
 * A possible two-page spread (extract-sectioning design §2.4): both pages side by side with the seam marked in amber;
 * Join into one page · Keep as two pages. A joined pair can be kept as two pages again (the same two buttons).
 */
export function SpreadDecision({
  label,
  item,
  onJoin,
  onKeepApart,
  position,
  onPrev,
  onNext,
  onNextCheck,
  onEscape,
  busy,
  error,
}: {
  label: string
  item: SpreadItem
  onJoin: () => void
  onKeepApart: () => void
  position?: { index: number; total: number } | null
  onPrev?: (() => void) | null
  onNext?: (() => void) | null
  onNextCheck?: (() => void) | null
  onEscape?: () => void
  busy?: boolean
  error?: string | null
}) {
  const { t, i18n } = useLingui()
  const second = item.lead + 1
  return (
    <DecisionPane
      heading={t`Pages ${item.lead} and ${second}`}
      chip={<span className={CHIP}>{item.state === "joined" ? <Trans>Joined</Trans> : <Trans>Possible spread</Trans>}</span>}
      decided={item.state === "joined" ? i18n._(DECIDED.joined) : item.state === "kept" ? i18n._(DECIDED.keptApart) : null}
      onPrev={onPrev}
      onNext={onNext}
      preview={
        <div className="absolute inset-3 flex items-center justify-center">
          <div className="flex h-full max-w-full items-center">
            <img src={getSourcePdfThumbnailUrl(label, item.lead, 600)} alt={t`Page ${item.lead}`} className="h-full max-h-full min-w-0 bg-white object-contain shadow-sm" />
            <span aria-hidden className="h-[80%] w-0.5 shrink-0 bg-[#f59e0b] dark:bg-[#fbbf24]" />
            <img src={getSourcePdfThumbnailUrl(label, second, 600)} alt={t`Page ${second}`} className="h-full max-h-full min-w-0 bg-white object-contain shadow-sm" />
          </div>
        </div>
      }
      body={
        <WhyBlock title={<Trans>Why we ask</Trans>}>
          <Trans>The picture seems to run across both pages: their inner edges match.</Trans>
        </WhyBlock>
      }
      choices={[
        { key: "join", label: <Trans>Join into one page</Trans>, onClick: onJoin, chosen: item.state === "joined", disabled: busy, shortcut: "J" },
        { key: "apart", label: <Trans>Keep as two pages</Trans>, onClick: onKeepApart, chosen: item.state === "kept", disabled: busy, shortcut: "T" },
      ]}
      changes={i18n._(CHANGES.spread)}
      position={position}
      onNextCheck={onNextCheck}
      onEscape={onEscape}
      error={error}
    />
  )
}
