import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { HelpCircle, Puzzle } from "lucide-react"
import { plural } from "@lingui/core/macro"
import { useLingui } from "@lingui/react/macro"
import { useVariant } from "@/components/app/lab/variants"
import { STAGES } from "@/components/pipeline/stage-config"
import { cn } from "@/lib/utils"
import { BuiltPageTile, BuiltPagesWall, TileBadge } from "./BuiltPagesWall"
import { LandingCanvasFrame, LandingGrid, tileEntrance } from "./LandingCanvasFrame"
import { NoBuiltPagesYet } from "./NoBuiltPagesYet"
import { groupIntoQuizzes, inRange } from "./QuizzesCanvas.helpers"
import { useKeptSections, type KeptSection } from "./useKeptSections"

const FALLBACK_HEX = "#ea580c"
const DEFAULT_PAGES_PER_QUIZ = 3

/** Where a quiz lands: a dashed accent card the size of a page tile. */
function QuizSlot({ number, hex }: { number: number | null; hex: string }) {
  const { t } = useLingui()
  return (
    <div
      className="grid aspect-[16/10] place-items-center rounded-lg bg-card/50"
      style={{ outline: `1.5px dashed ${hex}`, outlineOffset: "-1.5px" }}
    >
      <span className="flex flex-col items-center gap-1.5 text-[12.5px] font-semibold text-foreground">
        <HelpCircle className="size-6" strokeWidth={1.8} style={{ color: hex }} />
        {number == null ? t`Quiz` : t`Quiz ${number}`}
      </span>
    </div>
  )
}

/**
 * Holds the canvas scroll position when `value` changes (the plan regroups, the wall must not jump).
 * Returns a ref for an element placed directly inside the frame's scroller.
 */
function useKeepScroll(value: unknown) {
  const ref = useRef<HTMLDivElement>(null)
  const lastTop = useRef(0)

  useEffect(() => {
    const scroller = ref.current?.closest<HTMLElement>("[data-canvas-scroller]")
    if (!scroller) return
    const onScroll = () => {
      lastTop.current = scroller.scrollTop
    }
    lastTop.current = scroller.scrollTop
    scroller.addEventListener("scroll", onScroll, { passive: true })
    return () => scroller.removeEventListener("scroll", onScroll)
  }, [])

  useLayoutEffect(() => {
    const scroller = ref.current?.closest<HTMLElement>("[data-canvas-scroller]")
    if (!scroller || scroller.scrollTop === lastTop.current) return
    scroller.scrollTop = lastTop.current
  }, [value])

  return ref
}

/**
 * Quizzes not-run canvas: the book's built pages grouped the way quizzes will be made, with a slot after
 * each group showing where the quiz lands. Follows the "pages per quiz" setting live.
 */
export function QuizzesCanvas({
  bookLabel,
  pagesPerQuiz,
  mode,
  range,
}: {
  bookLabel: string
  pagesPerQuiz: number
  mode: "frequency" | "specific"
  /** Page range picked for a single quiz ("Specific pages"); none until the reader picks one. */
  range?: { from: number; to: number } | null
}) {
  const { t } = useLingui()
  const wall = useVariant("nrwall")
  const hex = STAGES.find((stage) => stage.slug === "quizzes")?.hex ?? FALLBACK_HEX
  const { sections, sectionCount, pageCount, isPending } = useKeptSections(bookLabel)

  // Keep the last usable value while the field is briefly empty or invalid.
  const valid = Number.isInteger(pagesPerQuiz) && pagesPerQuiz >= 1
  const [shown, setShown] = useState(valid ? pagesPerQuiz : DEFAULT_PAGES_PER_QUIZ)
  if (valid && pagesPerQuiz !== shown) setShown(pagesPerQuiz)

  const groups = useMemo(() => groupIntoQuizzes(sections, shown), [sections, shown])
  const keepScroll = useKeepScroll(shown)
  const specific = mode === "specific"
  const quizCount = specific ? 1 : groups.length

  const badge = (section: KeptSection) =>
    section.isActivity ? (
      <TileBadge icon={Puzzle} hex={hex}>
        {t`Has an activity`}
      </TileBadge>
    ) : null

  const empty = !isPending && sectionCount === 0
  const summary = empty
    ? undefined
    : t`${plural(pageCount, { one: "# page", other: "# pages" })} → ${plural(quizCount, { one: "# quiz", other: "# quizzes" })}`
  const note = empty
    ? undefined
    : specific
      ? t`One quiz from the pages you pick.`
      : shown >= pageCount
        ? t`One quiz at the end of the book.`
        : t`${plural(shown, { one: "One quiz after every page.", other: "One quiz after every # pages." })}`

  let body
  if (empty) {
    body = <NoBuiltPagesYet />
  } else if (specific) {
    const isPicked = (section: KeptSection) => !!range && inRange(section.pageNumber, range)
    body = (
      <LandingGrid min={168}>
        {sections.map((section, index) => {
          const entrance = tileEntrance(index)
          const picked = isPicked(section)
          return (
            <div
              key={section.key}
              className={cn(entrance.className, "rounded-lg transition-opacity", range && !picked && "opacity-50")}
              style={{ ...entrance.style, boxShadow: picked ? `0 0 0 2px ${hex}` : undefined }}
            >
              <BuiltPageTile bookLabel={bookLabel} section={section} badge={badge(section)} />
            </div>
          )
        })}
        <div {...tileEntrance(sections.length)}>
          <QuizSlot number={null} hex={hex} />
        </div>
      </LandingGrid>
    )
  } else if (wall === "pages") {
    body = <BuiltPagesWall bookLabel={bookLabel} sections={sections} renderBadge={badge} />
  } else {
    // One flat grid (group headings span the row), so a page tile keeps its place in the tree when the
    // frequency changes: tiles are not remounted, nothing re-animates and the scroll position holds.
    // Every item is a keyed sibling of the same list (no wrapper per group), or React would remount them.
    const items: ReactNode[] = []
    for (const group of groups) {
      items.push(
        <h3
          key={`heading-${group.number}`}
          className={cn(
            "col-span-full text-[12px] font-semibold text-muted-foreground tabular-nums",
            group.number > 1 && "mt-3",
          )}
        >
          {group.firstPage === group.lastPage
            ? t`Quiz ${group.number} · page ${group.firstPage}`
            : t`Quiz ${group.number} · pages ${group.firstPage}–${group.lastPage}`}
        </h3>,
      )
      for (const section of group.sections) {
        const entrance = tileEntrance(items.length)
        items.push(
          <div key={section.key} className={entrance.className} style={entrance.style}>
            <BuiltPageTile bookLabel={bookLabel} section={section} badge={badge(section)} />
          </div>,
        )
      }
      items.push(
        <div key={`slot-${group.number}`} {...tileEntrance(items.length)}>
          <QuizSlot number={group.number} hex={hex} />
        </div>,
      )
    }
    body = <LandingGrid min={168}>{items}</LandingGrid>
  }

  return (
    <LandingCanvasFrame summary={summary} note={note} noteKey={specific ? "specific" : String(shown)}>
      <div ref={keepScroll}>{body}</div>
    </LandingCanvasFrame>
  )
}
