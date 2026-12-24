import { useMemo, useState } from "react"
import { useLingui } from "@lingui/react/macro"
import { Lightbulb } from "lucide-react"
import { cn } from "@/lib/utils"
import { FOCUS_RING_CLASSES } from "@/components/ui/segmented-control"
import { PAGE_CARD } from "../../../shared/page-view/layout"
import { HelpButton } from "../../../shared/oldgrid/OldGridStatusLine"
import { OutlineLegend, PageCanvas } from "../parts/PageCanvas"
import { partAreas } from "../parts/areas"
import { AiReadBlock, AiReadLink, PartsAuthorship, PartsHead, PartsVersion } from "../parts/PartsHead"
import { PartDecision, QuestionsHead, SECTION_LABEL } from "../parts/PartDecision"
import { SaveConflictCard } from "../parts/SaveConflictCard"
import { PartCheckBar } from "../parts/PartCheckBar"
import { usePartMenu } from "../parts/partMenu"
import { usePartWords } from "../partWords"
import type { Part } from "../usePartsPage"
import { partColour, type PartsViewProps } from "../types"
import { AreaLabel } from "./AreaLabel"
import { BlockList } from "../parts/BlockList"
import { PageAreas } from "./PageAreas"

/**
 * Variant B's grid (design §5): the page · a narrow side column; the check bar spans both. From 2560 the side column
 * takes more of the width and its type is drawn larger (zoom), and each part lists its blocks' whole text, so the
 * column is full and readable instead of tiny words over a blank foot (SF17).
 */
export const B_GRID =
  "grid min-h-0 flex-1 gap-x-5 gap-y-3 grid-cols-[minmax(0,1fr)_clamp(264px,23%,380px)] grid-rows-[minmax(0,1fr)_auto] max-[1179px]:grid-cols-[minmax(0,1fr)_236px] max-[1179px]:gap-x-4 min-[2400px]:grid-cols-[minmax(0,1fr)_clamp(560px,28%,1000px)]"

/** Variant B — On the page: the parts drawn on the page, changed where they are. */
export function OnThePage(props: PartsViewProps) {
  const { t } = useLingui()
  const words = usePartWords()
  const { label, page, nav, width, data, pageSrc, lowSrc, size, pageName, focus, setFocus, hover, setHover, kindMenu, setKindMenu, seam, setSeam, editPart, split, handlers } = props
  const parts = data.parts
  const areas = useMemo(() => partAreas(parts, page, size), [parts, page, size])
  const menuOf = usePartMenu({ data, hasPrevPage: !!nav.prevId, hasNextPage: !!nav.nextId, onEdit: editPart })
  const [splitMenu, setSplitMenu] = useState<number | null>(null)
  const compact = width === "compact"
  const wide = width === "wide" || width === "huge"
  const active = hover ?? focus
  const outOpen = data.questions.some((question) => question.kind === "out" && question.state === "open")
  const unplaced = parts.filter((part) => !areas.has(part.index))
  const tips = [t`Click a part's label to change its kind or to put it in or out of the book.`, t`✂ on the label splits a part; "Join" joins it with the part before or after.`]

  const labelOf = (part: Part) => (
    <AreaLabel
      label={label}
      part={part}
      data={data}
      compact={compact}
      kindOpen={kindMenu === part.index}
      onKindOpen={(open) => setKindMenu(open ? part.index : null)}
      // S puts the keys on a seam: the label's split list opens with that seam marked.
      splitOpen={splitMenu === part.index || seam?.part === part.index}
      onSplitOpen={(open) => {
        setSplitMenu(open ? part.index : null)
        if (!open && seam?.part === part.index) setSeam(null)
      }}
      focusSeam={seam?.part === part.index ? seam.before : null}
      onSeamFocus={(before) => setSeam(before == null ? null : { part: part.index, before })}
      suggestLabel={data.fix?.partIndex === part.index ? t`Split here: put ${words.half(data.fix.half)} in the book` : null}
      canJoinHere={parts.length > 1}
      onSplit={(before) => split(part.index, before)}
      menu={menuOf(part.index)}
      onFocus={() => setFocus(part.index)}
    />
  )

  return (
    <div className={B_GRID} data-section-page="b">
      <div className={cn(PAGE_CARD, "flex flex-col gap-2 px-5 pt-5 pb-2.5 max-[1179px]:px-3.5 max-[1179px]:pt-3.5")}>
        <div className="relative min-h-0 flex-1">
          <PageCanvas
            pageId={page.pageId}
            src={pageSrc}
            lowSrc={lowSrc}
            size={size}
            pageNumber={page.pageNumber}
            overlay={<PageAreas parts={parts} areas={areas} data={data} active={active} showSplit={() => outOpen} onHover={setHover} onFocus={setFocus} onSplit={split} label={labelOf} />}
          />
        </div>
        {unplaced.length > 0 && (
          // Parts with no known place (no picture, no text positions): their label bars, honestly apart from the page.
          <div className="flex shrink-0 flex-wrap items-center gap-2" data-unplaced="">
            <span className="text-[11.5px] font-semibold text-muted-foreground">{t`No place on the page:`}</span>
            {unplaced.map((part) => (
              <span key={part.section.sectionId} onMouseEnter={() => setHover(part.index)} onMouseLeave={() => setHover(null)} className={cn("rounded-lg", active === part.index && "ring-2 ring-[color-mix(in_srgb,var(--chrome-hex)_40%,transparent)]")}>
                {labelOf(part)}
              </span>
            ))}
          </div>
        )}
        <OutlineLegend className="shrink-0" />
      </div>
      <aside className={cn(PAGE_CARD, "flex flex-col")} aria-label={t`Parts of this page`}>
        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-contain px-3.5 py-3 [scrollbar-width:thin] min-[3200px]:[zoom:1.6]">
          <PartsHead count={parts.length}>
            {compact && <HelpButton help={{ label: t`Tips`, body: tips.join(" ") }} />}
            {compact && <AiReadLink data={data} reasoning={page.sectioningTree?.reasoning} short />}
            <PartsVersion label={label} page={page} data={data} />
          </PartsHead>
          <PartsAuthorship label={label} page={page} data={data} />
          <SaveConflictCard data={data} />
          {data.questions.length > 0 && (
            <div className="flex shrink-0 flex-col gap-2">
              <QuestionsHead data={data} short />
              {data.questions.map((question) => (
                <PartDecision key={question.kind} question={question} data={data} handlers={handlers} stack keys={false} />
              ))}
            </div>
          )}
          <div className="flex shrink-0 flex-col gap-1.5" role="list" aria-label={t`Parts on this page`}>
            <h3 className={cn(SECTION_LABEL, "flex h-6 items-center")}>{t`On this page`}</h3>
            {parts.map((part) => {
              const out = part.section.isPruned
              return (
                <div key={part.section.sectionId} role="listitem" className="flex flex-col gap-1">
                  <button
                    type="button"
                    onClick={() => setFocus(part.index)}
                    onMouseEnter={() => setHover(part.index)}
                    onMouseLeave={() => setHover(null)}
                    data-legend-row={part.index}
                    aria-current={focus === part.index || undefined}
                    className={cn(
                      FOCUS_RING_CLASSES,
                      "flex min-h-11 w-full items-center gap-2 rounded-lg border px-2 py-1.5 text-left transition-colors duration-150 hover:bg-muted/60",
                      (focus === part.index || hover === part.index) && "border-[color-mix(in_srgb,var(--chrome-hex)_55%,transparent)] bg-muted/40",
                    )}
                  >
                    <span className={cn("grid size-5 shrink-0 place-items-center rounded-[5px] font-mono text-[10.5px] font-bold text-white tabular-nums", out && "border border-dashed border-zinc-500 bg-zinc-500/80")} style={out ? undefined : { background: partColour(part.index) }}>
                      {part.index + 1}
                    </span>
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="truncate text-[12.5px] font-semibold">{words.kind(part.section.sectionType)}</span>
                      {/* The narrow 1024 column wraps it rather than cut it (NF06). */}
                      <span className={cn("text-[11px] text-muted-foreground", compact ? "line-clamp-2 leading-[14px]" : "truncate")}>
                        {out ? words.leftOut : words.inBook} · {words.contents(part.lines, part.pictures)}
                      </span>
                      {wide && part.first && <span className="truncate text-[11px] text-muted-foreground/80 italic">{part.first}</span>}
                    </span>
                  </button>
                  {/* 2560+: the side column has the room, so each part lists its blocks with the split seams (SF17). */}
                  {width === "huge" && (
                    <BlockList
                      label={label}
                      part={part}
                      suggest={outOpen ? part.seam : null}
                      suggestLabel={data.fix?.partIndex === part.index ? t`Split here: put ${words.half(data.fix.half)} in the book` : null}
                      focusSeam={null}
                      lines="all"
                      lock={data.lock}
                      onSplit={(before) => split(part.index, before)}
                      className="rounded-lg border px-1.5 py-1"
                    />
                  )}
                </div>
              )
            })}
          </div>
          {!compact && <AiReadBlock data={data} reasoning={page.sectioningTree?.reasoning} />}
          {!compact && (
            <ul className="flex shrink-0 flex-col gap-1.5 text-[11.5px] leading-4 text-muted-foreground">
              {tips.map((tip) => (
                <li key={tip} className="flex gap-1.5">
                  <Lightbulb className="mt-px size-3.5 shrink-0" aria-hidden />
                  {tip}
                </li>
              ))}
            </ul>
          )}
        </div>
      </aside>
      <div className={cn(PAGE_CARD, "col-span-2")}>
        <PartCheckBar data={data} nav={nav} pageName={pageName} short={compact} keys={!compact} className="border-t-0" />
      </div>
    </div>
  )
}
