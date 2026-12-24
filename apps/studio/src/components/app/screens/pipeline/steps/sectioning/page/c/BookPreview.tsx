import { useState } from "react"
import { useLingui } from "@lingui/react/macro"
import { plural } from "@lingui/core/macro"
import { AlignLeft, BookOpen, ChevronDown, EyeOff, FileText, Image as ImageIcon, ListTree, Merge, Scissors, Shapes } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { cn } from "@/lib/utils"
import { PAGE_CARD } from "../../../shared/page-view/layout"
import { PageDetailSheet } from "../../../shared/page-inspector/PageDetailSheet"
import { PageCanvas } from "../parts/PageCanvas"
import { AiReadBlock, PartsAuthorship, PartsVersion } from "../parts/PartsHead"
import { PartDecision, SECTION_LABEL } from "../parts/PartDecision"
import { SaveConflictCard } from "../parts/SaveConflictCard"
import { PartCheckBar } from "../parts/PartCheckBar"
import { BlockList } from "../parts/BlockList"
import { PartKindMenu } from "../PartKindMenu"
import { usePartWords } from "../partWords"
import type { PartsViewProps } from "../types"
import { PartCardList } from "../a/PartsList"
import { BookStrip } from "./BookStrip"
import { OutcomeTiles } from "./OutcomeTiles"

/**
 * Variant C's grid (design §6): From the PDF · In the book; the check bar spans both. From 2560 the source column is
 * wider, its page sits at the top at its own shape and the page's text follows in reading order, so the column is
 * full instead of a small page in a tall blank (SF17).
 */
export const C_GRID =
  "grid min-h-0 flex-1 gap-x-5 gap-y-3 grid-cols-[clamp(300px,31%,560px)_minmax(0,1fr)] grid-rows-[minmax(0,1fr)_auto] max-[1179px]:grid-cols-[268px_minmax(0,1fr)] max-[1179px]:gap-x-4 min-[2400px]:grid-cols-[clamp(560px,30%,1040px)_minmax(0,1fr)]"

const CONTROL = "h-8 min-w-0 gap-1.5 rounded-lg px-2.5 text-[12.5px]"

/** Variant C — Book preview: what the reader gets, between the book pages before and after; parts behind "Edit parts". */
export function BookPreview(props: PartsViewProps) {
  const { t } = useLingui()
  const words = usePartWords()
  const { label, page, summary, pages, nav, width, data, pageSrc, lowSrc, size, pageName, focus, setFocus, kindMenu, setKindMenu, seam, setSeam, split, handlers } = props
  const [editParts, setEditParts] = useState(false)
  const [breakOpen, setBreakOpen] = useState(false)
  const compact = width === "compact"
  const parts = data.parts
  const outQuestion = data.questions.find((question) => question.kind === "out") ?? null
  const otherQuestions = data.questions.filter((question) => question.kind !== "out")
  const target = parts[focus ?? -1] ?? parts.find((part) => !part.section.isPruned) ?? parts[0] ?? null
  const lines = parts.reduce((sum, part) => sum + part.lines, 0)
  const blocks = parts.reduce((sum, part) => sum + part.blocks.length, 0)
  const pictures = parts.reduce((sum, part) => sum + part.pictures, 0)
  // Below 1920 the row says each action in short (the full words in the tooltip), so no control is cut (SF11).
  const roomy = width === "wide" || width === "huge"
  const huge = width === "huge"
  const breakShown = !!target && (breakOpen || seam?.part === target.index)

  return (
    <div className={C_GRID} data-section-page="c">
      <section className={cn(PAGE_CARD, "flex flex-col gap-3 px-4 py-3 max-[1179px]:px-3.5")} aria-label={t`From the PDF`}>
        <header className="flex h-7 shrink-0 items-center gap-2">
          <FileText className="size-4 text-muted-foreground" aria-hidden />
          <h2 className="min-w-0 truncate text-[13.5px] font-semibold">{t`From the PDF`}</h2>
          <span className="ml-auto flex items-center gap-1">
            <PartsVersion label={label} page={page} data={data} />
          </span>
        </header>
        <PartsAuthorship label={label} page={page} data={data} />
        <SaveConflictCard data={data} />
        {/* Up to 1920 the source page takes the column's free height (the AI block is short), so nothing is left blank.
            From 2560 it keeps its own shape at the top and the page's text fills the rest (SF17). */}
        <div className={cn("relative min-h-[120px]", huge ? "max-h-[55%] shrink-0" : "flex-1")} style={huge && size ? { aspectRatio: `${size.w} / ${size.h}` } : undefined}>
          <PageCanvas pageId={page.pageId} src={pageSrc} lowSrc={lowSrc} size={size} pageNumber={page.pageNumber} />
        </div>
        <div className={cn("flex flex-col gap-3", huge ? "min-h-0 flex-1 overflow-y-auto overscroll-contain [scrollbar-width:thin] min-[3200px]:[zoom:1.4]" : "shrink-0")}>
          <ul className="flex shrink-0 flex-col gap-1 text-[12.5px]">
            <li className="flex h-5 items-center gap-2">
              <AlignLeft className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
              <span className="truncate">{t`${plural(lines, { one: "# line of text", other: "# lines of text" })} in ${plural(blocks, { one: "# block", other: "# blocks" })}`}</span>
            </li>
            <li className="flex h-5 items-center gap-2">
              <ImageIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
              <span className="truncate">{pictures > 0 ? words.pictures(pictures) : t`No pictures`}</span>
            </li>
            <li className="flex h-5 items-center gap-2">
              <Shapes className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
              <span className="truncate">{parts.length === 1 ? t`Read as 1 part: ${words.kind(parts[0].section.sectionType)}` : t`Read as ${words.parts(parts.length)}`}</span>
            </li>
          </ul>
          <AiReadBlock data={data} reasoning={page.sectioningTree?.reasoning} />
          {huge && parts.length > 0 && (
            <section className="flex shrink-0 flex-col gap-1.5" aria-label={t`The page's text, in reading order`} data-source-text="">
              <h3 className={SECTION_LABEL}>{t`The page's text, in reading order`}</h3>
              {parts.map((part) => (
                <BlockList
                  key={part.section.sectionId}
                  label={label}
                  part={part}
                  suggest={outQuestion?.state === "open" ? part.seam : null}
                  suggestLabel={data.fix && data.fix.partIndex === part.index ? t`Split here: put ${words.half(data.fix.half)} in the book` : null}
                  lines="all"
                  lock={data.lock}
                  onSplit={(before) => split(part.index, before)}
                  className="rounded-lg border px-1.5 py-1"
                />
              ))}
            </section>
          )}
        </div>
      </section>

      <section className={cn(PAGE_CARD, "flex flex-col gap-3 px-4 py-3 max-[1179px]:px-3.5")} aria-label={t`In the book`}>
        <header className="flex h-7 shrink-0 items-center gap-2">
          <BookOpen className="size-4 text-muted-foreground" aria-hidden />
          <h2 className="min-w-0 truncate text-[13.5px] font-semibold">{t`In the book`}</h2>
          {!summary.hasRendering && !compact && <span className="truncate text-[11.5px] text-muted-foreground">{t`· sketches until the Storyboard runs`}</span>}
        </header>
        <BookStrip
          label={label}
          parts={parts}
          pages={pages}
          pageId={page.pageId}
          pageName={pageName}
          renderingVersion={page.versions.rendering ?? summary.renderingVersion}
          hasRendering={summary.hasRendering}
          prunedKinds={data.prunedKinds}
          maxTake={roomy ? 2 : 1}
          focus={target?.index ?? null}
          onFocus={setFocus}
          compact={compact}
        />
        {/* On a 4K window the answers are drawn larger, as the source column's text is (SF17). */}
        <div className="flex shrink-0 flex-col gap-3 min-[3200px]:[zoom:1.4]">
          {outQuestion && <OutcomeTiles label={label} question={outQuestion} data={data} pageInText={words.pageInText(summary)} lowSrc={lowSrc} compact={compact} />}
          {otherQuestions.length > 0 && (
            <div className={cn("grid shrink-0 gap-2.5", otherQuestions.length > 1 && "grid-cols-2")}>
              {otherQuestions.map((question) => (
                <PartDecision key={question.kind} question={question} data={data} handlers={handlers} keys={!compact} />
              ))}
            </div>
          )}
          {/* At 1024 the open tiles are the answer and the strip needs the height; the controls come back once decided. */}
          {target && !(compact && outQuestion?.state === "open") && (
            <div className="flex h-9 shrink-0 items-center gap-1.5 overflow-hidden" data-control-row="">
              <PartKindMenu value={target.section.sectionType} onPick={(kind) => data.actions.setKind(target.index, kind)} prunedKinds={data.prunedKinds} disabledKinds={data.disabledKinds} open={kindMenu === target.index} onOpenChange={(open) => setKindMenu(open ? target.index : null)}>
                <Button variant="outline" size="compact" className={CONTROL} title={t`Layout: ${words.kind(target.section.sectionType)}. Change it (T).`} data-kind-button={target.index}>
                  <span className="shrink-0 text-muted-foreground">{t`Layout:`}</span>
                  <span className="truncate font-semibold">{words.kind(target.section.sectionType)}</span>
                  <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                </Button>
              </PartKindMenu>
              <Button
                variant="ghost"
                size="compact"
                className={CONTROL}
                onClick={() => data.actions.toggleOut(target.index)}
                disabled={!!data.lock}
                title={data.lock ?? (target.section.isPruned ? t`Put back in the book` : t`Take out of the book`)}
                aria-label={target.section.isPruned ? t`Put back in the book` : t`Take out of the book`}
                data-state-chip={target.section.isPruned ? "out" : "in"}
              >
                <EyeOff aria-hidden />
                <span className="truncate">{target.section.isPruned ? (roomy ? t`Put back in the book` : t`Put back`) : roomy ? t`Take out of the book` : t`Take out`}</span>
              </Button>
              {target.blocks.length > 1 && (
                <Popover
                  open={breakShown}
                  onOpenChange={(open) => {
                    setBreakOpen(open)
                    if (!open) setSeam(null)
                  }}
                >
                  <PopoverTrigger asChild>
                    <Button variant="ghost" size="compact" className={CONTROL} disabled={!!data.lock} title={data.lock ?? t`Break into two pages…`} aria-label={t`Break into two pages…`} data-split-open={target.index}>
                      <Scissors aria-hidden />
                      <span className="truncate">{roomy ? t`Break into two pages…` : t`Break in two…`}</span>
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent
                    align="start"
                    side="top"
                    sideOffset={6}
                    className="max-h-[min(60vh,440px)] w-[420px] overflow-y-auto p-2 motion-reduce:animate-none"
                    // The focus goes to the keyed (or suggested) seam: ↑ ↓ move it, Enter splits, Esc closes (SF13).
                    onOpenAutoFocus={(event) => {
                      event.preventDefault()
                      const content = event.currentTarget as HTMLElement
                      requestAnimationFrame(() => content.querySelector<HTMLElement>("[data-split-seam][tabindex='0']")?.focus())
                    }}
                  >
                    <p className="px-1 pb-1 text-[12px] font-semibold">{t`Pick where the new book page starts`}</p>
                    <BlockList
                      label={label}
                      part={target}
                      suggest={target.seam}
                      focusSeam={seam?.part === target.index ? seam.before : null}
                      suggestLabel={data.fix && data.fix.partIndex === target.index ? t`Split here: put ${words.half(data.fix.half)} in the book` : null}
                      onSeamFocus={(before) => setSeam(before == null ? null : { part: target.index, before })}
                      lock={data.lock}
                      onSplit={(before) => {
                        setBreakOpen(false)
                        split(target.index, before)
                      }}
                    />
                  </PopoverContent>
                </Popover>
              )}
              {(target.index < parts.length - 1 || !!nav.nextId) && (
                <Button variant="ghost" size="compact" className={CONTROL} onClick={() => data.actions.join(target.index, "next")} disabled={!!data.lock} title={data.lock ?? t`Join with the next page`} aria-label={t`Join with the next page`} data-join-next="">
                  <Merge className="rotate-90" aria-hidden />
                  <span className="truncate">{roomy ? t`Join with the next page` : t`Join next`}</span>
                </Button>
              )}
            </div>
          )}
        </div>
        <PageDetailSheet open={editParts} contentKey="parts" title={t`Parts of ${pageName}`} pageSrc={pageSrc} pageNumber={page.pageNumber} onClose={() => setEditParts(false)}>
          <PartCardList {...props} />
        </PageDetailSheet>
      </section>

      <div className={cn(PAGE_CARD, "col-span-2")}>
        <PartCheckBar
          data={data}
          nav={nav}
          pageName={pageName}
          short={compact}
          keys={!compact}
          className="border-t-0"
          extra={
            <Button variant="quiet" size="compact" onClick={() => setEditParts(true)} data-edit-parts="">
              <ListTree aria-hidden />
              {t`Edit parts`}
            </Button>
          }
        />
      </div>
    </div>
  )
}
