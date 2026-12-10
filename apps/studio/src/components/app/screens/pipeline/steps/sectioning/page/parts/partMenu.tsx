import { useLingui } from "@lingui/react/macro"
import { ArrowDownToLine, ArrowUpToLine, ClipboardCopy, Copy, Pencil, Trash2 } from "lucide-react"
import type { MoreMenuItem } from "../../../shared/page-view/DecideParts"
import type { PartsPage } from "../usePartsPage"

/**
 * A part's `…` menu (design §4): join with the part before / after (also across pages), edit text and roles,
 * duplicate, copy the part id (ids live only here), delete for good. Leave out is never here: it is the chip.
 */
export function usePartMenu({ data, hasPrevPage, hasNextPage, onEdit }: { data: PartsPage; hasPrevPage: boolean; hasNextPage: boolean; onEdit: (index: number) => void }) {
  const { t } = useLingui()
  return (index: number): MoreMenuItem[] => {
    const count = data.parts.length
    const part = data.parts[index]
    if (!part) return []
    const lock = data.lock ?? undefined
    return [
      ...(index > 0
        ? [{ label: t`Join with the part before`, icon: <ArrowUpToLine className="size-3.5" aria-hidden />, onClick: () => data.actions.join(index, "prev"), disabled: !!lock, title: lock }]
        : hasPrevPage
          ? [{ label: t`Join with the page before…`, icon: <ArrowUpToLine className="size-3.5" aria-hidden />, onClick: () => data.actions.join(index, "prev"), disabled: !!lock, title: lock }]
          : []),
      ...(index < count - 1
        ? [{ label: t`Join with the part after`, icon: <ArrowDownToLine className="size-3.5" aria-hidden />, onClick: () => data.actions.join(index, "next"), disabled: !!lock, title: lock }]
        : hasNextPage
          ? [{ label: t`Join with the page after…`, icon: <ArrowDownToLine className="size-3.5" aria-hidden />, onClick: () => data.actions.join(index, "next"), disabled: !!lock, title: lock }]
          : []),
      { label: t`Edit text and roles`, icon: <Pencil className="size-3.5" aria-hidden />, onClick: () => onEdit(index) },
      { label: t`Duplicate…`, icon: <Copy className="size-3.5" aria-hidden />, onClick: () => data.actions.duplicate(index), disabled: !!lock, title: lock },
      { label: t`Copy part id`, icon: <ClipboardCopy className="size-3.5" aria-hidden />, onClick: () => void navigator.clipboard?.writeText(part.section.sectionId).catch(() => {}), title: part.section.sectionId },
      { label: t`Delete for good…`, icon: <Trash2 className="size-3.5" aria-hidden />, onClick: () => data.actions.remove(index), disabled: !!lock, title: lock, danger: true },
    ]
  }
}
