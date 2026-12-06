import type { ReactNode, Ref } from "react"
import { Trans, useLingui } from "@lingui/react/macro"
import { ArrowLeftRight, Check } from "lucide-react"
import { layoutArt } from "../../../shared/art/ConceptArt"
import { TermTag, useTerm } from "../../../shared/TermTag"
import { LAYOUT_AT_A_GLANCE } from "../../../shared/optionGuide"
import { Says } from "./ChatParts"
import type { Side } from "./decide"

// eslint-disable-next-line lingui/no-unlocalized-strings -- a setting id, never shown
const RENDER = "renderStrategy"

/**
 * The Look chat's result: the layout the answers lead to, why (`why`, from the answers), how it reads
 * on a phone, and "Use …" for it or for the other one. The first button is where "Pick the layout"
 * sends focus (`focusRef`, `data-look-next`).
 */
export function ResultTurn({ shown, other, why, enough, locked, selected, onSelect, focusRef, name }: {
  shown: Side
  other: Side
  why: ReactNode
  /** The answers settled it before every question was asked. */
  enough: boolean
  locked: boolean
  selected: string | null
  onSelect: (id: string) => void
  focusRef: Ref<HTMLButtonElement>
  name: (id: string) => string
}) {
  const { i18n } = useLingui()
  const termOf = useTerm()
  const at = LAYOUT_AT_A_GLANCE[shown.strategy]
  return (
    <Says>
      <p>
        {enough && (
          <>
            <Trans>You&apos;ve told me enough.</Trans>{" "}
          </>
        )}
        {why} {at && i18n._(at.phone)}
      </p>
      <div className="mt-3 flex min-w-0 flex-col items-start gap-3 rounded-[14px] bg-[var(--lc-stage,var(--muted))] p-4">
        <span className="block h-[52px] w-[72px] shrink-0">{layoutArt(shown.strategy)}</span>
        <span className="flex min-w-0 flex-col gap-1">
          <span className="text-[15.5px] font-semibold leading-tight">{name(shown.strategy)}</span>
          <span className="flex flex-wrap items-center gap-2 text-[12.5px] text-[var(--lc-muted)]">
            {termOf(RENDER, shown.strategy) && <TermTag>{termOf(RENDER, shown.strategy)}</TermTag>}
            <Trans>You can change it later</Trans>
          </span>
        </span>
      </div>
      {!locked && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button ref={focusRef} data-look-next type="button" aria-pressed={selected === shown.strategy} onClick={() => onSelect(shown.strategy)} className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--lc-accent)] px-3 py-2 text-sm font-semibold text-[var(--lc-accent-ink)] aria-pressed:ring-2 aria-pressed:ring-[var(--lc-accent)] aria-pressed:ring-offset-2 aria-pressed:ring-offset-[var(--lc-bubble)]">
            {selected === shown.strategy && <Check aria-hidden className="size-4 shrink-0" />}
            <span>
              <Trans comment="{0} is a page layout's name, as the screen shows it">Use {name(shown.strategy)}</Trans>
            </span>
          </button>
          <button type="button" aria-pressed={selected === other.strategy} onClick={() => onSelect(other.strategy)} className="inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-sm font-medium hover:bg-muted aria-pressed:border-[var(--lc-accent)]">
            {selected === other.strategy ? <Check aria-hidden className="size-4 shrink-0" /> : <ArrowLeftRight aria-hidden className="size-4 shrink-0" />}
            <span>
              <Trans comment="{0} is a page layout's name, as the screen shows it">Use {name(other.strategy)} instead</Trans>
            </span>
          </button>
        </div>
      )}
    </Says>
  )
}
