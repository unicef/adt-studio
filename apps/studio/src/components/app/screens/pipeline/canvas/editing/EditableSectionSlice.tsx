import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { Trans, useLingui } from "@lingui/react/macro"
import { collectPrunedLeafIds } from "@adt/types"
import { ImageOff } from "lucide-react"
import type { PageSummarySection } from "@/api/client"
import {
  BookPreviewFrame,
  type BookPreviewFrameHandle,
} from "@/components/pipeline/stages/storyboard/components/BookPreviewFrame"
import type { SectioningData } from "@/components/pipeline/stages/storyboard/lib/section-element-edits"
import { unsavedElements } from "@/components/pipeline/stages/storyboard/lib/unsaved-elements"
import { usePage } from "@/hooks/use-pages"
import { cn } from "@/lib/utils"
import { CAPTURE_WIDTH } from "../canvasLayout"
import { SectionSkeleton } from "../PageSkeleton"
import { framePainted } from "../framePainted"
import { KeptImage } from "@/components/app/ui/KeptImage"
import type { Viewport } from "@/components/app/screens/pipeline/shared/types"
import { useActivitySession } from "../activity/ActivitySession"
import { useCanvasEditing } from "./CanvasEditing"

/** Longest a section stays on its placeholder when its frame never reports ready (a stuck style request). */
const SHOW_ANYWAY_MS = 1500

/** Anything LaTeX is written with, delimited or not. */
const HAS_FORMULA = /[\\$^]/

export function EditableSectionSlice({
  label,
  pageId,
  pageNumber,
  section,
  viewport,
  maxScale,
  placeholderSrc = null,
}: {
  label: string
  pageId: string
  pageNumber: number
  section: PageSummarySection
  viewport: Viewport
  maxScale?: number
  /** A screenshot of this section already loaded (the rail's), shown in the page's place until the frame has drawn. */
  placeholderSrc?: string | null
}) {
  const { t } = useLingui()
  const editing = useCanvasEditing()
  const session = useActivitySession()
  const page = usePage(label, pageId)
  const sectionIndex = section.sectionIndex
  // While its questions are edited in the panel, the page points at their fields instead of taking edits itself.
  const link = session?.open?.sectionIndex === sectionIndex && session.open.pageId === pageId && !editing.selection ? session : null
  const html =
    editing.sourceOverride(sectionIndex) ??
    page.data?.rendering?.sections.find((candidate) => candidate.sectionIndex === sectionIndex)?.html
  const selected = editing.selection?.sectionIndex === sectionIndex ? editing.selection.dataId : null
  const { registerFrame, select, focusSection, recordEdit, draftHtml, restoreDraft } = editing
  const draft = draftHtml(sectionIndex)
  const nodes = (editing.sectionTree as SectioningData | null)?.sections[sectionIndex]?.nodes
  const hiddenIds = useMemo(() => (nodes ? collectPrunedLeafIds(nodes) : []), [nodes])
  // What differs from the saved page (new words, a swapped picture) gets develop's mark until it is saved.
  const savedNodes = (page.data?.sectioningTree as SectioningData | null | undefined)?.sections[sectionIndex]?.nodes
  const changed = useMemo(() => unsavedElements({ html, nodes: savedNodes }, { html: draft, nodes }), [html, draft, savedNodes, nodes])
  // The section's draft before the text being typed now, put back when that edit is cancelled.
  const beforeTyping = useRef<{ html: string | undefined } | null>(null)

  const attach = useCallback(
    (handle: BookPreviewFrameHandle | null) => registerFrame(sectionIndex, handle),
    [registerFrame, sectionIndex],
  )
  // The frame starts as an empty white document and fills in once its fonts, styles and pictures are in: until it has
  // drawn the page it stays hidden behind a placeholder of the page, never shown as a white sheet.
  const boxRef = useRef<HTMLDivElement>(null)
  const [shown, setShown] = useState(false)
  useEffect(() => {
    if (shown) return
    const timeout = setTimeout(() => setShown(true), SHOW_ANYWAY_MS)
    return () => clearTimeout(timeout)
  }, [shown])
  const onReady = useCallback(() => {
    const frame = boxRef.current?.querySelector("iframe")
    void (frame ? framePainted(frame) : Promise.resolve()).then(() => setShown(true))
  }, [])

  if (!html && !page.data)
    return (
      <div data-skeleton="section">
        <SectionSkeleton className="min-h-80 rounded-none border-0" />
      </div>
    )

  if (!html) {
    return (
      <div className="flex flex-col items-center gap-2 py-14 text-muted-foreground">
        <ImageOff className="size-5" />
        <span className="text-[12.5px]">
          <Trans>No preview rendered for this section yet</Trans>
        </span>
      </div>
    )
  }

  return (
    <div
      ref={boxRef}
      className={cn(
        "relative transition-shadow duration-200",
        selected && "shadow-[inset_0_0_0_2px_var(--brand-400)]",
      )}
    >
      {!shown && (
        // The skeleton is marked as a placeholder, so a stage switch holds on the old stage meanwhile; the page's own
        // screenshot is not, so the switch goes straight to it.
        <div data-skeleton={placeholderSrc ? undefined : "section"} aria-hidden>
          {placeholderSrc ? (
            <KeptImage src={placeholderSrc} alt="" className="block h-auto w-full" />
          ) : (
            <SectionSkeleton className="min-h-80 rounded-none border-0" />
          )}
        </div>
      )}
      <div className={cn(!shown && "pointer-events-none absolute inset-x-0 top-0 opacity-0")}>
        <BookPreviewFrame
          ref={attach}
          title={t`Page ${pageNumber}, section ${sectionIndex + 1}`}
          html={html}
          editedHtml={draft}
          bookLabel={label}
          bodyFontFamily={page.data?.reflowableFontFamily ?? undefined}
          editable={!editing.locked && !editing.saving}
          renderWidth={CAPTURE_WIDTH[viewport]}
          maxScale={maxScale}
          applyBodyBackground
          autoRefreshCss
          onReady={onReady}
          linkMode={!!link}
          linkedAnchor={link?.link.linked ?? null}
          previewAnchor={link && !link.link.linked ? link.link.hovered : null}
          onLinkSelect={link?.linkFromPage}
          onLinkHover={link?.hoverLink}
          selectedDataId={selected}
          prunedDataIds={hiddenIds}
          changedElements={changed}
          onSelectElement={(dataId, _rect, tagName) =>
            // A click beside the content picks the section itself.
            dataId ? select({ sectionIndex, dataId, tagName }) : focusSection(sectionIndex)
          }
          onTextInput={(_dataId, fullHtml) => {
            beforeTyping.current ??= { html: draft }
            recordEdit(sectionIndex, fullHtml)
          }}
          onTextCancelled={() => {
            if (beforeTyping.current) restoreDraft(sectionIndex, beforeTyping.current.html)
            beforeTyping.current = null
          }}
          onTextChanged={(_dataId, text, fullHtml) => {
            beforeTyping.current = null
            // A formula is typed as LaTeX: drawing the section again shows it as a formula.
            recordEdit(sectionIndex, fullHtml, { reload: HAS_FORMULA.test(text) })
          }}
        />
      </div>
    </div>
  )
}
