import { useMemo } from "react"
import { useLingui } from "@lingui/react/macro"
import { Scissors } from "lucide-react"
import { SectionTreeEditor } from "@/components/section-tree-editor/SectionTreeEditor"
import { TreeLabelsContext, type TreeLabels } from "@/components/section-tree-editor/labels"
import { PageDetailSheet } from "../../../shared/page-inspector/PageDetailSheet"
import type { PartsPage } from "../usePartsPage"
import { usePartWords } from "../partWords"

/**
 * "Edit text and roles" (design §1.2): today's role tree, for one part, in the sheet over the page. It is never on
 * the main screen; edits save on their own like every other change here.
 */
export function PartEditorSheet({ label, data, index, pageSrc, pageNumber, onClose }: { label: string; data: PartsPage; index: number | null; pageSrc: string | null; pageNumber: number; onClose: () => void }) {
  const { t } = useLingui()
  const words = usePartWords()
  const part = index != null ? data.parts[index] : null
  // Friendly role and structure words in the tree (SF15), not GROUP / BOOK_METADATA.
  const labels = useMemo<TreeLabels>(() => ({ role: words.role, structure: words.structure }), [words])
  return (
    <PageDetailSheet
      open={!!part}
      contentKey={part?.section.sectionId ?? "none"}
      title={part ? t`Part ${part.index + 1} · ${words.kind(part.section.sectionType)} · text and roles` : ""}
      pageSrc={pageSrc}
      pageNumber={pageNumber}
      onClose={onClose}
    >
      {part && (
        <TreeLabelsContext.Provider value={labels}>
          <SectionTreeEditor
            section={part.section}
            onChange={data.edits.changeSection}
            bookLabel={label}
            textRoles={data.textRoles}
            containerStructures={data.containerStructures}
            disabled={data.edits.structuralBusy}
            splitDisabledReason={data.lock ?? undefined}
            onSplitBefore={(beforeNodeIndex) => data.actions.split(part.index, beforeNodeIndex)}
            onSplitSection={(beforeNodeId) => (data.undoable ? data.edits.splitNow(part.index, { beforeNodeId }) : data.edits.requestOp({ title: t`Split this part?`, description: t`This page has activities you edited, so Undo is not offered for this change.`, confirmLabel: t`Split`, icon: Scissors, colorClass: "bg-sky-600 hover:bg-sky-700", run: () => data.edits.splitSection(part.index, { beforeNodeId }), costly: !!data.consequences, noUndo: true }))}
          />
        </TreeLabelsContext.Provider>
      )}
    </PageDetailSheet>
  )
}
