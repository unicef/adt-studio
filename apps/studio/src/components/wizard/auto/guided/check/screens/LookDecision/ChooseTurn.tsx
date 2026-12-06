import type { Ref } from "react"
import { Trans, useLingui } from "@lingui/react/macro"
import { layoutArt } from "../../../shared/art/ConceptArt"
import { LAYOUT_AT_A_GLANCE } from "../../../shared/optionGuide"
import { Says } from "./ChatParts"
import type { Side } from "./decide"

/**
 * "I know which one I want": the assistant asks which layout, with the two as cards to pick. The
 * first card is where "Pick the layout" sends focus (`focusRef`, `data-look-next`).
 */
export function ChooseTurn({ candidates, selected, onSelect, focusRef, name }: { candidates: Side[]; selected: string | null; onSelect: (id: string) => void; focusRef: Ref<HTMLButtonElement>; name: (id: string) => string }) {
  const { i18n } = useLingui()
  const best = (s: Side) => (LAYOUT_AT_A_GLANCE[s.strategy] ? i18n._(LAYOUT_AT_A_GLANCE[s.strategy]!.best) : "")
  return (
    <Says>
      <p>
        <Trans>Which layout would you like to use?</Trans>
      </p>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        {candidates.map((side, i) => (
          <button
            key={side.strategy}
            ref={i === 0 ? focusRef : undefined}
            data-look-next={i === 0 || undefined}
            type="button"
            aria-pressed={selected === side.strategy}
            onClick={() => onSelect(side.strategy)}
            className="flex min-w-0 flex-col items-start gap-3 rounded-xl border bg-background p-4 text-left hover:border-[var(--lc-accent)] aria-pressed:border-[var(--lc-accent)]"
          >
            <span aria-hidden className="block h-[76px] w-[112px] max-w-full shrink-0">
              {layoutArt(side.strategy)}
            </span>
            <span className="min-w-0">
              <span className="block text-base font-semibold leading-tight">{name(side.strategy)}</span>
              <span className="mt-0.5 block text-sm leading-snug text-muted-foreground">{best(side)}</span>
            </span>
          </button>
        ))}
      </div>
    </Says>
  )
}
