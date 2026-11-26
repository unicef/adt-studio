import { useMemo, useState } from "react"
import { HelpCircle } from "lucide-react"
import { plural } from "@lingui/core/macro"
import { Trans, useLingui } from "@lingui/react/macro"
import { cn } from "@/lib/utils"
import { NoBuiltPagesYet } from "../../book-canvas/NoBuiltPagesYet"
import { groupIntoQuizzes } from "../../book-canvas/QuizzesCanvas.helpers"
import { useKeptSections } from "../../book-canvas/useKeptSections"
import type { NrStageModel } from "../model"
import { useBaseLive, useFrozen, useNrRun, WhenYouRun } from "../live"
import { useQuizzes } from "@/hooks/use-quizzes"
import { NrCanvas, type NrConcept } from "../NrCanvas"
import { Ghost } from "../parts/Ghost"
import { NrCount } from "../parts/Headline"
import { Mat } from "../parts/Mat"
import { Chip, NowTag } from "../parts/Tags"
import { ThumbTile } from "../parts/Tiles"
import { FootLine, PAGE_TILE_RATIO, pageImage, stageHex, RATIO, EM } from "./shared"

type QuizItem =
  | { key: string; kind: "page"; pageId: string; pageNumber: number }
  | { key: string; kind: "quiz"; number: number; firstPage: number; lastPage: number }

/* eslint-disable lingui/no-unlocalized-strings -- class names */
const FAN = [
  "left-[6%] top-[16%] -rotate-6",
  "left-[22%] top-[11%] -rotate-1",
  "left-[38%] top-[8%] rotate-3",
]
/* eslint-enable lingui/no-unlocalized-strings */

/** Quiz card drawn as an example: a question and exactly three answers (the quiz schema), one marked right. */
function QuizExample({ title }: { title: string }) {
  return (
    <div className="absolute inset-0 flex flex-col justify-[safe_center] gap-[0.7em] overflow-hidden px-[1.4em] pt-[2.6em] pb-[1em]">
      <p className="text-[1em] font-semibold text-foreground">{title}</p>
      <Ghost lines={2} widths={[96, 70]} />
      <div className="flex flex-col gap-[0.5em]">
        {[0, 1, 2].map((index) => (
          <div key={index} className="flex items-center gap-[0.6em] rounded-[0.5em] bg-card px-[0.7em] py-[0.55em] ring-1 ring-border">
            <span
              className={cn(
                "size-[0.9em] shrink-0 rounded-full border-[1.5px] border-[color:var(--nr-ink)]",
                index === 1 && "bg-[color:var(--nr-ink)]",
              )}
            />
            <Ghost widths={[[80, 64, 72][index]]} />
          </div>
        ))}
      </div>
    </div>
  )
}

/** Quizzes: the first quiz's real pages → the quiz card that will follow them. */
export function QuizzesNrCanvas({
  bookLabel,
  concept,
  pagesPerQuiz,
  mode,
}: {
  bookLabel: string
  concept: NrConcept
  pagesPerQuiz: number
  mode: "frequency" | "specific"
}) {
  const { t } = useLingui()
  const hex = stageHex("quizzes", "#ea580c")
  const { sections, pageCount, isPending } = useKeptSections(bookLabel)
  // Keep the last usable value while the field is briefly empty or invalid.
  const valid = Number.isInteger(pagesPerQuiz) && pagesPerQuiz >= 1
  const [shown, setShown] = useState(valid ? pagesPerQuiz : 3)
  if (valid && pagesPerQuiz !== shown) setShown(pagesPerQuiz)
  const specific = mode === "specific"

  const run = useNrRun("quizzes")
  const quizzesQuery = useQuizzes(bookLabel)
  const picked = useMemo(() => {
    const groups = groupIntoQuizzes(sections, specific ? Math.max(1, pageCount) : shown)
    const first = groups[0]
    const pagesOf = (group: typeof first) => {
      const seen = new Set<string>()
      return (group?.sections ?? []).filter((section) => !seen.has(section.pageId) && seen.add(section.pageId))
    }
    const heroPages = specific ? pagesOf(first).slice(0, 1) : pagesOf(first).slice(0, 3)
    const heroIds = new Set(heroPages.map((section) => section.pageId))
    const items: QuizItem[] = []
    const all: QuizItem[] = []
    groups.forEach((group, index) => {
      for (const section of pagesOf(group)) {
        const page: QuizItem = { key: section.pageId, kind: "page", pageId: section.pageId, pageNumber: section.pageNumber }
        all.push(page)
        if (!heroIds.has(section.pageId)) items.push(page)
      }
      const slot: QuizItem = { key: `quiz-${group.number}`, kind: "quiz", number: group.number, firstPage: group.firstPage, lastPage: group.lastPage }
      if (!specific || index === 0) all.push(slot)
      if (index > 0 && !specific) items.push(slot)
    })
    return { groups, heroPages, heroText: first?.sections.find((section) => section.textPreview)?.textPreview ?? "", items, all }
  }, [sections, shown, specific, pageCount])
  // Frozen while a run is shown: the plan and the tiles stay as they were when it started.
  const { groups, heroPages, heroText, items, all } = useFrozen(picked, run.on && picked.groups.length > 0)

  const first = groups[0]
  const quizCount = specific ? 1 : groups.length
  const countText = t`${plural(quizCount, { one: "# quiz", other: "# quizzes" })}`
  const heroLast = heroPages[heroPages.length - 1]?.pageNumber ?? first?.lastPage ?? 1
  const quizTitle = specific ? t`Quiz · after page ${heroLast}` : t`Quiz 1 · after page ${first?.lastPage ?? heroLast}`

  const notRunHeadline = specific ? (
      <Trans><NrCount>{countText}</NrCount> on the pages you pick.</Trans>
    ) : shown >= pageCount ? (
      <Trans><NrCount>{countText}</NrCount>, at the end of the book.</Trans>
    ) : shown === 1 ? (
      <Trans><NrCount>{countText}</NrCount>, one after every page.</Trans>
    ) : (
      <Trans><NrCount>{countText}</NrCount>, one after every {shown} pages.</Trans>
    )
  const realQuizzes = quizzesQuery.data?.quizzes?.quizzes ?? []
  const firstQuiz = run.phase === "finished" ? realQuizzes[0] : undefined
  const written = realQuizzes.length || quizCount
  const live = useBaseLive<QuizItem>("quizzes", run, {
    promise: notRunHeadline,
    sub: run.phase === "running" ? <Trans>The questions show up here when all {quizCount} are written.</Trans> : undefined,
    finishedHeadline: <Trans><NrCount>{t`${plural(written, { one: "# quiz", other: "# quizzes" })}`}</NrCount> written.</Trans>,
    finishedLine: t`${plural(written, { one: "# quiz written", other: "# quizzes written" })}`,
    result: firstQuiz
      ? () => ({
          body: (
            <div className="absolute inset-0 flex flex-col justify-[safe_center] gap-[0.7em] overflow-hidden px-[1.4em] pt-[2.6em] pb-[1em]">
              <p className="text-[1em] font-semibold text-foreground">{quizTitle}</p>
              <p dir="auto" className="line-clamp-3 text-[0.95em] leading-snug text-foreground">{firstQuiz.question}</p>
              <div className="flex flex-col gap-[0.5em]">
                {firstQuiz.options.slice(0, 3).map((option, index) => (
                  <div key={index} className="flex items-center gap-[0.6em] rounded-[0.5em] bg-card px-[0.7em] py-[0.45em] ring-1 ring-border">
                    <span className={cn("size-[0.9em] shrink-0 rounded-full border-[1.5px] border-[color:var(--nr-ink)]", index === firstQuiz.answerIndex && "bg-[color:var(--nr-ink)]")} />
                    <span dir="auto" className="truncate text-[0.9em] text-foreground/85">{option.text}</span>
                  </div>
                ))}
              </div>
            </div>
          ),
          foot: (
            <>
              <FootLine className="font-semibold text-[color:var(--nr-ink)]">
                <Trans>3 answers, one right</Trans>
              </FootLine>
              <FootLine>
                <Trans>You can edit it</Trans>
              </FootLine>
            </>
          ),
        })
      : undefined,
  })

  const model: NrStageModel<QuizItem> = {
    live,
    fillItems: all,
    hex,
    status: isPending ? "loading" : sections.length === 0 ? "empty" : "ready",
    headline: notRunHeadline,
    sub: first ? <Trans>Quiz 1 checks what readers understood in pages {first.firstPage}–{first.lastPage}.</Trans> : undefined,
    empty: <NoBuiltPagesYet />,
    hero: {
      footLines: 2,
      ratios: RATIO.quiz,
      ...EM.quiz,
      nowTag: first ? (
        <NowTag>{heroPages.length > 1 ? t`Pages ${heroPages[0].pageNumber}–${heroLast}` : t`Page ${heroLast}`}</NowTag>
      ) : undefined,
      before: ({ thumb }) => ({
        body: (
          <div className="absolute inset-0 overflow-hidden bg-muted/40">
            {heroPages.map((section, index) => (
              <div
                key={section.pageId}
                className={cn(
                  "absolute aspect-square w-[52%] overflow-hidden rounded-[0.5em] bg-card shadow-[0_10px_24px_-12px_rgba(0,0,0,0.45)] ring-1 ring-black/10",
                  heroPages.length === 1 ? "top-[12%] left-[24%] w-[52%]" : FAN[index + (3 - heroPages.length)],
                )}
              >
                <Mat src={pageImage(bookLabel, section.pageId, Math.round(thumb * 0.6))} pad="3%" />
              </div>
            ))}
          </div>
        ),
        foot: (
          <>
            <FootLine>
              <span dir="auto" className="truncate italic">“{heroText}”</span>
            </FootLine>
            <FootLine>
              <Chip>{heroPages.length > 1 ? t`p. ${heroPages[0].pageNumber}–${heroLast}` : t`p. ${heroLast}`}</Chip>
            </FootLine>
          </>
        ),
      }),
      after: () => ({
        body: <QuizExample title={quizTitle} />,
        foot: (
          <>
            <FootLine className="font-semibold text-[color:var(--nr-ink)]">
              <Trans>3 answers, one right</Trans>
            </FootLine>
            <FootLine>
              <WhenYouRun run={run} />
            </FootLine>
          </>
        ),
      }),
    },
    items,
    count: isPending ? null : items.length,
    itemRatio: PAGE_TILE_RATIO,
    tileKind: "page",
    restLabel: specific
      ? t`The rest of the book`
      : t`The rest of the book · ${plural(Math.max(0, quizCount - 1), { one: "# more quiz", other: "# more quizzes" })}`,
    renderItem: (item, { thumb, size }) =>
      item.kind === "page" ? (
        <ThumbTile src={pageImage(bookLabel, item.pageId, thumb)} chip={t`p. ${item.pageNumber}`} />
      ) : (
        // F29: the quiz's shape, not an empty dashed box — its range chip and, when there is room, three option rows.
        <div className="nr-dashed flex size-full min-h-0 flex-col justify-center gap-[0.45em] overflow-hidden rounded-[0.6em] px-[0.7em] py-[0.6em]">
          <span className="flex items-center gap-[0.35em] text-[0.95em] font-semibold text-[color:var(--nr-ink)]">
            <HelpCircle className="size-[1.1em] shrink-0" strokeWidth={2} />
            <span className="truncate">{t`Quiz ${item.number}`}</span>
          </span>
          <Chip className="self-start">{item.firstPage === item.lastPage ? t`p. ${item.firstPage}` : t`p. ${item.firstPage}–${item.lastPage}`}</Chip>
          {size >= 120 &&
            [72, 56, 64].map((width, index) => (
              <span key={index} className="flex items-center gap-[0.4em]">
                <span className={cn("size-[0.7em] shrink-0 rounded-full border border-[color:var(--nr-ink)]", index === 1 && "bg-[color:var(--nr-ink)]")} />
                <Ghost widths={[width]} />
              </span>
            ))}
        </div>
      ),
  }

  return <NrCanvas model={model} concept={concept} />
}
