import { X } from "lucide-react"
import { useLingui } from "@lingui/react/macro"
import { SectionActionsDropdown } from "./SectionActionsDropdown"
import { FixedLayoutSectioningNote } from "./FixedLayoutSectioningNote"

const noop = () => {}

/**
 * The Storyboard side panel for a positioned fixed-layout owner (#1206 P1/P2).
 * It replaces semantic tree editing with an explanation and a link to
 * Sectioning, and shows the structural actions disabled with their reason:
 * whole-page exclusion and other positioned-tree writes are not supported.
 */
export function FixedLayoutContentPanel({ open, onClose, bookLabel, pageId }: {
  open: boolean
  onClose: () => void
  bookLabel: string
  pageId: string
}) {
  const { t } = useLingui()
  return (
    <div
      inert={!open}
      className={`absolute top-0 right-0 h-full w-[480px] flex flex-col bg-background border-l shadow-lg transition-transform duration-200 ease-in-out z-30 ${
        open ? "translate-x-0" : "translate-x-full"
      }`}
    >
      <div className="flex items-center gap-2 border-b px-4 py-2 text-xs text-muted-foreground">
        <span className="font-medium uppercase tracking-wider">{t`Content`}</span>
        <span className="font-medium">{t`Fixed layout page`}</span>
        <div className="ml-auto flex items-center gap-1.5">
          <SectionActionsDropdown
            sectionIndex={0}
            sectionCount={1}
            isPruned={false}
            onTogglePrune={noop}
            onMerge={noop}
            onClone={noop}
            onDelete={noop}
            disabled
            disabledReason={t`This page uses a fixed layout drawn from the PDF. Merging, splitting, duplicating, deleting or excluding it isn’t available in Storyboard. Edit its sections in Sectioning.`}
          />
          <button type="button" onClick={onClose} aria-label={t`Close edit panel`}
            className="p-0.5 rounded hover:bg-accent transition-colors cursor-pointer">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
      <div className="flex-1 overflow-auto px-4 py-3">
        <FixedLayoutSectioningNote bookLabel={bookLabel} pageId={pageId} />
      </div>
    </div>
  )
}
