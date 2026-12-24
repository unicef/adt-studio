import { Fragment, useMemo, useState } from "react"
import { useLingui } from "@lingui/react/macro"
import { cn } from "@/lib/utils"
import { PAGE_CARD, pageColumnStyle } from "../../../shared/page-view/layout"
import { HelpButton } from "../../../shared/oldgrid/OldGridStatusLine"
import { OutlineLegend, PageCanvas, PART_PAGE_ZOOM } from "../parts/PageCanvas"
import { Outlines } from "../parts/Outlines"
import { partAreas } from "../parts/areas"
import { AiReadBlock, AiReadLink, PartsAuthorship, PartsHead, PartsVersion } from "../parts/PartsHead"
import { PartDecision, QuestionsHead, SECTION_LABEL } from "../parts/PartDecision"
import { SaveConflictCard } from "../parts/SaveConflictCard"
import { PartCheckBar } from "../parts/PartCheckBar"
import { usePartMenu } from "../parts/partMenu"
import { usePartWords } from "../partWords"
import { useIsNew } from "../useNewIds"
import type { PartsViewProps } from "../types"
import { PartCard } from "./PartCard"
import { JoinSeam } from "./SplitSeam"

/** Variant A's columns (design §4): the page with one outline per part whose place is known · the side column. */
export const A_GRID =
  "grid min-h-0 flex-1 justify-center gap-5 grid-cols-[minmax(0,var(--page-col,1fr))_clamp(400px,37%,560px)] max-[1179px]:grid-cols-[minmax(0,var(--page-col,1fr))_356px] max-[1179px]:gap-4"

/** Variant A — Parts list: the page on the left, its parts as plain cards in reading order on the right. */
export function PartsList(props: PartsViewProps) {
  const { t } = useLingui()
  const { label, page, nav, width, data, pageSrc, lowSrc, size, pageName, focus, setFocus, hover, setHover, handlers } = props
  const parts = data.parts
  const areas = useMemo(() => partAreas(parts, page, size), [parts, page, size])
  const wide = width === "wide" || width === "huge"
  const unplaced = parts.filter((part) => !areas.has(part.index)).length
  const hint = width === "compact" ? null : unplaced > 0 ? t`${unplaced} without a known place on the page` : null
  const active = hover ?? focus
  return (
    <div className={A_GRID} style={pageColumnStyle(size?.w, PART_PAGE_ZOOM)} data-section-page="a">
      <div className={PAGE_CARD}>
        <div className="absolute inset-0 px-5 pt-5 pb-8 max-[1179px]:px-3.5 max-[1179px]:pt-3.5">
          <PageCanvas pageId={page.pageId} src={pageSrc} lowSrc={lowSrc} size={size} pageNumber={page.pageNumber} overlay={<Outlines parts={parts} areas={areas} active={active} onPick={setFocus} onHover={setHover} />} />
        </div>
        <OutlineLegend className="absolute right-3.5 bottom-2.5 left-3.5" hint={hint} />
      </div>
      <aside className={cn(PAGE_CARD, "flex flex-col")} aria-label={t`Parts of this page`}>
        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-contain px-4 py-3 [scrollbar-width:thin] max-[1179px]:px-3.5">
          <PartsHead count={parts.length}>
            {!wide && <AiReadLink data={data} reasoning={page.sectioningTree?.reasoning} short={width === "compact"} />}
            <PartsVersion label={label} page={page} data={data} />
          </PartsHead>
          <PartsAuthorship label={label} page={page} data={data} />
          {data.questions.length > 0 && (
            <div className="flex shrink-0 flex-col gap-2">
              <QuestionsHead data={data} short={width === "compact"} />
              {data.questions.map((question) => (
                <PartDecision key={question.kind} question={question} data={data} handlers={handlers} keys={wide} menu={width !== "compact"} />
              ))}
            </div>
          )}
          <SaveConflictCard data={data} />
          <PartCardList {...props} />
          {wide && <AiReadBlock data={data} reasoning={page.sectioningTree?.reasoning} />}
        </div>
        <PartCheckBar data={data} nav={nav} pageName={pageName} short={width === "compact" || width === "base"} keys={wide} />
      </aside>
    </div>
  )
}

/** "Parts, in reading order": the part cards with the join seams between them (A's column; C's "Edit parts" sheet). */
export function PartCardList(props: PartsViewProps) {
  const { t } = useLingui()
  const words = usePartWords()
  const { label, nav, width, data, focus, setFocus, hover, setHover, kindMenu, setKindMenu, seam, setSeam, editPart, split, moveBlock } = props
  const parts = data.parts
  const menuOf = usePartMenu({ data, hasPrevPage: !!nav.prevId, hasNextPage: !!nav.nextId, onEdit: editPart })
  const isNew = useIsNew(parts.map((part) => part.section.sectionId))
  const wide = width === "wide" || width === "huge"
  const outOpen = data.questions.some((question) => question.kind === "out" && question.state === "open")
  // The suggested seam says the whole fix it does (SF05): "Split here: put the title page in the book".
  // At 1024 the column is narrow: the short form, so it is never cut (NF06).
  const fixLabel = data.fix ? (width === "compact" ? t`Split here: ${words.half(data.fix.half)}` : t`Split here: put ${words.half(data.fix.half)} in the book`) : null
  const [dragged, setDragged] = useState<{ part: number; nodeId: string } | null>(null)
  const drop = (to: number) => {
    if (dragged) moveBlock(dragged.part, dragged.nodeId, to)
    setDragged(null)
  }
  const onSeamFocus = (index: number, before: number | null) => setSeam(before == null ? null : { part: index, before })
  return (
          <div className="flex shrink-0 flex-col gap-2">
            <header className="flex h-6 items-center gap-1">
              <h3 className={cn(SECTION_LABEL, "min-w-0 flex-1 truncate")}>{t`Parts, in reading order`}</h3>
              {width !== "compact" && <HelpButton help={{ label: t`What is a part?`, body: words.about }} />}
            </header>
            {parts.length === 0 ? (
              <p className="rounded-[10px] border border-dashed px-3 py-4 text-center text-[12.5px] text-muted-foreground">{t`No parts on this page.`}</p>
            ) : (
              parts.map((part) => {
                const open = parts.length === 1 || focus === part.index || seam?.part === part.index
                return (
                  <Fragment key={part.section.sectionId}>
                    {part.index > 0 && <JoinSeam lock={data.lock} onJoin={() => data.actions.join(part.index, "prev")} />}
                    <PartCard
                      label={label}
                      part={part}
                      data={data}
                      open={open}
                      focused={focus === part.index}
                      active={hover === part.index}
                      fresh={isNew(part.section.sectionId)}
                      suggest={outOpen ? part.seam : null}
                      focusSeam={seam?.part === part.index ? seam.before : null}
                      lines={wide ? 2 : 1}
                      fold={width === "compact"}
                      kindOpen={kindMenu === part.index}
                      menu={menuOf(part.index)}
                      onFocus={setFocus}
                      onHover={setHover}
                      onKindOpen={setKindMenu}
                      onSplit={split}
                      suggestLabel={data.fix?.partIndex === part.index ? fixLabel : null}
                      onSeamFocus={onSeamFocus}
                      partCount={parts.length}
                      onMoveBlock={moveBlock}
                      onDragBlock={(nodeId) => setDragged(nodeId ? { part: part.index, nodeId } : null)}
                      dropEdge={!dragged || dragged.part === part.index || data.lock ? null : part.index > dragged.part ? "top" : "bottom"}
                      onDropBlock={() => drop(part.index)}
                    />
                  </Fragment>
                )
              })
            )}
          </div>
  )
}
