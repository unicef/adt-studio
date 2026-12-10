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
import { ReaderQuiz } from "./ReaderQuiz"
import { ReaderFrame, ReaderQuizPage, type ReaderQuizState } from "./ReaderQuizPage"
import { Devices, FilmStrip, FlipReader, QuizPageTile, QuizResultPage, type ReadingFrame } from "./QuizLooks"
import { BuiltBody } from "./Built"
import { useVariant } from "@/components/app/lab/variants"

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
    groups.forEach((group, index) => {
      for (const section of pagesOf(group)) {
        const page: QuizItem = { key: section.pageId, kind: "page", pageId: section.pageId, pageNumber: section.pageNumber }
        if (!heroIds.has(section.pageId)) items.push(page)
      }
      const slot: QuizItem = { key: `quiz-${group.number}`, kind: "quiz", number: group.number, firstPage: group.firstPage, lastPage: group.lastPage }
      if (index > 0 && !specific) items.push(slot)
    })
    // Lab `quizlook`: the book in reading order, a quiz page after each group (b's filmstrip).
    const frames: ReadingFrame[] = []
    groups.forEach((group, index) => {
      for (const section of pagesOf(group)) frames.push({ key: section.pageId, kind: "page", section })
      if (!specific || index === 0) frames.push({ key: `quiz-${group.number}`, kind: "quiz", number: group.number, lastPage: group.lastPage })
    })
    return { groups, heroPages, heroText: first?.sections.find((section) => section.textPreview)?.textPreview ?? "", items, frames }
  }, [sections, shown, specific, pageCount])
  // Frozen while a run is shown: the plan and the tiles stay as they were when it started.
  const { groups, heroPages, heroText, items, frames } = useFrozen(picked, run.on && picked.groups.length > 0)

  const first = groups[0]
  const quizCount = specific ? 1 : groups.length
  const countText = t`${plural(quizCount, { one: "# quiz", other: "# quizzes" })}`
  const heroLast = heroPages[heroPages.length - 1]?.pageNumber ?? first?.lastPage ?? 1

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
          // The first real quiz, as readers get it (question, answer buttons, feedback, the reader's button).
          body: (
            <ReaderQuiz
              question={firstQuiz.question}
              options={firstQuiz.options.map((option) => option.text)}
              answerIndex={firstQuiz.answerIndex}
              explanation={firstQuiz.options[firstQuiz.answerIndex]?.explanation || null}
            />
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
        // The Example, as readers will get it: answer buttons, the feedback under the chosen one and the reader's
        // button; the words stay placeholder bars until the quizzes are written.
        body: <ReaderQuiz question={null} options={[null, null, null]} answerIndex={1} />,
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

  // Lab `quizlook` a / b / c (quiz-streaming design §2): the quiz as a page of the book, unanswered.
  const look = useVariant("quizlook")
  const [answer, setAnswer] = useState<number | null>(null)
  const [frameIndex, setFrameIndex] = useState<number | null>(null)
  const quizState: ReaderQuizState = run.on && run.phase === "running" ? "working" : "example"
  const lastSection = heroPages[heroPages.length - 1]
  const quizRange = first ? (first.firstPage === first.lastPage ? t`Quiz 1 · about page ${first.firstPage}` : t`Quiz 1 · about pages ${first.firstPage}–${first.lastPage}`) : ""
  const firstQuizFrame = Math.max(0, frames.findIndex((frame) => frame.kind === "quiz"))
  const current = frameIndex ?? firstQuizFrame
  const resultQuiz = run.phase === "finished" ? realQuizzes[0] : undefined
  const resultFoot = (
    <>
      <FootLine className="font-semibold text-[color:var(--nr-ink)]">{quizRange}</FootLine>
      <FootLine>
        <Trans>Try it here · you can edit it</Trans>
      </FootLine>
    </>
  )
  const lookModel: NrStageModel<QuizItem> =
    look === "current"
      ? model
      : {
          ...model,
          sub:
            look === "a" && first ? (
              specific ? <Trans>After page {heroLast}, readers turn to the quiz.</Trans> : <Trans>After page {heroLast}, readers turn to Quiz 1.</Trans>
            ) : look === "b" ? (
              <Trans>Page through the book the way readers will.</Trans>
            ) : look === "c" ? (
              <Trans>On a tablet and on a phone</Trans>
            ) : (
              model.sub
            ),
          live: live && {
            ...live,
            sub: live.phase === "finished" && resultQuiz ? <Trans>Everything below is the real result. Try the quiz, then review.</Trans> : live.sub,
            result: resultQuiz
              ? ({ thumb }) => ({
                  body:
                    look === "b" ? (
                      <FlipReader bookLabel={bookLabel} frames={frames} current={current} onStep={(delta) => setFrameIndex(Math.max(0, Math.min(frames.length - 1, current + delta)))} quizState="real" quizzes={realQuizzes} thumb={thumb} picked={answer} onPickAnswer={setAnswer} />
                    ) : look === "c" ? (
                      <Devices state="real" quiz={resultQuiz} picked={answer} onPick={setAnswer} />
                    ) : (
                      <QuizResultPage quiz={resultQuiz} picked={answer} onPick={setAnswer} bar={t`Quiz 1`} />
                    ),
                  foot: resultFoot,
                })
              : undefined,
          },
          hero: {
            footLines: 2,
            ratios: look === "c" ? [RATIO.quiz[0], 1.43] : RATIO.built,
            nowTag: look === "b" ? <NowTag>{t`The whole book · ${plural(frames.length, { one: "# reader page", other: "# reader pages" })}`}</NowTag> : look === "a" && lastSection ? <NowTag>{t`Page ${lastSection.pageNumber}`}</NowTag> : model.hero.nowTag,
            before:
              look === "a"
                ? ({ thumb }) => ({
                    body: <BuiltBody bookLabel={bookLabel} section={lastSection} thumb={thumb} />,
                    foot: (
                      <>
                        <FootLine>
                          <span dir="auto" className="truncate italic">“{lastSection?.textPreview ?? heroText}”</span>
                        </FootLine>
                        <FootLine>
                          <Trans>Real page · built in Storyboard</Trans>
                        </FootLine>
                      </>
                    ),
                  })
                : look === "b"
                  ? ({ thumb }) => ({
                      body: <FilmStrip bookLabel={bookLabel} frames={frames} current={current} onPick={setFrameIndex} quizState={resultQuiz ? "real" : quizState} quizzes={run.phase === "finished" ? realQuizzes : []} thumb={thumb} />,
                      foot: (
                        <FootLine>
                          <Trans>Click a page, or use ‹ ›, to page through.</Trans>
                        </FootLine>
                      ),
                    })
                  : model.hero.before,
            after: ({ thumb }) => ({
              body:
                look === "b" ? (
                  <FlipReader bookLabel={bookLabel} frames={frames} current={current} onStep={(delta) => setFrameIndex(Math.max(0, Math.min(frames.length - 1, current + delta)))} quizState={quizState} quizzes={[]} thumb={thumb} picked={null} onPickAnswer={() => {}} />
                ) : look === "c" ? (
                  <Devices state={quizState} />
                ) : (
                  <ReaderFrame bar={t`Quiz 1`}>
                    <ReaderQuizPage state={quizState} />
                  </ReaderFrame>
                ),
              foot: (
                <>
                  <FootLine className="font-semibold text-[color:var(--nr-ink)]">{quizRange}</FootLine>
                  <FootLine>{quizState === "working" ? <Trans>Not written yet</Trans> : <Trans>Question and 3 answers · written when you run</Trans>}</FootLine>
                </>
              ),
            }),
          },
          restLabel: specific
            ? model.restLabel
            : t`The rest of the book, as readers page through it · ${plural(Math.max(0, quizCount - 1), { one: "# more quiz", other: "# more quizzes" })}`,
          renderItem: (item, ctx) =>
            item.kind === "quiz" ? (
              <QuizPageTile
                state={run.phase === "finished" && realQuizzes[item.number - 1] ? "real" : quizState}
                quiz={run.phase === "finished" ? realQuizzes[item.number - 1] : undefined}
                chip={t`Quiz ${item.number} · after p. ${item.lastPage}`}
              />
            ) : (
              model.renderItem(item, ctx)
            ),
        }

  return <NrCanvas model={lookModel} concept={concept} />
}
