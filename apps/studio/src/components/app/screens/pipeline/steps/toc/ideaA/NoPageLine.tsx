import { useId, useState } from "react"
import { ChevronDown, ChevronRight, Link2 } from "lucide-react"
import { plural } from "@lingui/core/macro"
import { Trans, useLingui } from "@lingui/react/macro"
import type { TocEntry } from "@/api/client"
import { Button } from "@/components/ui/button"
import { NeedRow, NeedShell } from "../../shared/bookpage/NeedYou"

/** Under the page: the entries that open nowhere yet, and Change page for the selected one (else the first). */
export function NoPageLine({ entries, selectedId, disabled, onSelect, onChangePage }: { entries: readonly TocEntry[]; selectedId: string | null; disabled: boolean; onSelect: (id: string) => void; onChangePage: (id: string) => void }) {
  const { t } = useLingui()
  const listId = useId()
  const [folded, setFolded] = useState(false)
  const Chevron = folded ? ChevronRight : ChevronDown
  const target = entries.find((entry) => entry.id === selectedId) ?? entries[0]
  if (!target) return null
  return (
    <NeedShell>
      <div className="flex min-h-[52px] shrink-0 items-center gap-1.5">
        <button
          type="button"
          data-need-title=""
          aria-expanded={!folded}
          aria-controls={listId}
          onClick={() => setFolded(!folded)}
          className="flex min-w-0 flex-1 items-center gap-1.5 rounded text-left focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          <Chevron aria-hidden className="size-4 shrink-0 text-muted-foreground" />
          <span className="text-[15px] leading-5 font-semibold text-foreground">{t`${plural(entries.length, { one: "# entry has no page", other: "# entries have no page" })}`}</span>
        </button>
        <Button size="sm" variant="outline" className="h-[34px] shrink-0 gap-1.5 rounded-lg px-3 text-[13.5px] font-semibold" disabled={disabled} onClick={() => onChangePage(target.id)}>
          <Link2 aria-hidden className="size-3.5" />
          <Trans>Change page</Trans>
        </Button>
      </div>
      <ul id={listId} hidden={folded} className="max-h-[136px] min-h-0 overflow-y-auto overscroll-contain pb-1.5 [--place:8ch] [scrollbar-width:thin]">
        {entries.map((entry) => (
          <NeedRow key={entry.id} row={{ key: entry.id, place: t`Entry`, text: entry.title, mark: { kind: "check", words: t`No page yet` } }} selected={entry.id === selectedId} tabbable onPick={onSelect} />
        ))}
      </ul>
    </NeedShell>
  )
}
