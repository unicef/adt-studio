import { ChevronLeft, ChevronRight } from "lucide-react"
import { useLingui } from "@lingui/react/macro"
import type { QuizItem as Quiz } from "@/api/client"
import { cn } from "@/lib/utils"
import type { KeptSection } from "../../book-canvas/useKeptSections"
import { Mat } from "../parts/Mat"
import { BuiltBody } from "./Built"
import { ReaderFrame, ReaderQuizPage, type ReaderQuizState } from "./ReaderQuizPage"
import { pageImage } from "./shared"

/** One frame of the book in reading order: a page, or the quiz page readers turn to after a group. */
export type ReadingFrame = { key: string; kind: "page"; section: KeptSection } | { key: string; kind: "quiz"; number: number; lastPage: number }

/** A quiz page as a board tile (quiz-streaming design §2 a): the mini reader page with a solid book-colour outline. */
export function QuizPageTile({ state, quiz, chip }: { state: ReaderQuizState; quiz?: Quiz; chip: string }) {
  return (
    <div className="relative size-full overflow-hidden rounded-[0.6em] ring-2 ring-[#2563eb]">
      <ReaderQuizPage state={state} question={quiz?.question} options={quiz?.options.map((option) => option.text)} answerIndex={quiz?.answerIndex} />
      <span className="absolute bottom-[0.35em] left-[0.35em] z-10 max-w-[90%] truncate rounded-[0.35em] bg-foreground/80 px-[0.4em] py-[0.1em] font-mono text-[0.72em] text-background">{chip}</span>
    </div>
  )
}

/** The quiz page of the finished hero: real and answerable (picking shows the real feedback). */
export function QuizResultPage({ quiz, picked, onPick, bar }: { quiz: Quiz; picked: number | null; onPick: (index: number) => void; bar: string }) {
  return (
    <ReaderFrame bar={bar}>
      <ReaderQuizPage
        state={picked == null ? "real" : "answered"}
        question={quiz.question}
        options={quiz.options.map((option) => option.text)}
        answerIndex={quiz.answerIndex}
        explanations={quiz.options.map((option) => option.explanation)}
        picked={picked}
        onPick={onPick}
      />
    </ReaderFrame>
  )
}

/** b: the whole book in reading order as a filmstrip; the current frame ringed, every frame a button. */
export function FilmStrip({ bookLabel, frames, current, onPick, quizState, quizzes, thumb }: { bookLabel: string; frames: readonly ReadingFrame[]; current: number; onPick: (index: number) => void; quizState: ReaderQuizState; quizzes: readonly Quiz[]; thumb: number }) {
  const { t } = useLingui()
  const cols = Math.max(3, Math.ceil(Math.sqrt(frames.length * 1.3)))
  return (
    <div className="absolute inset-0 grid content-center gap-[0.35em] bg-muted/40 p-[0.8em] pt-[2.6em]" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
      {frames.map((frame, index) => {
        const quiz = frame.kind === "quiz" ? quizzes[frame.number - 1] : undefined
        return (
          <button
            key={frame.key}
            type="button"
            aria-label={frame.kind === "page" ? t`Page ${frame.section.pageNumber}` : t`Quiz ${frame.number}`}
            aria-current={index === current ? "true" : undefined}
            onClick={() => onPick(index)}
            className={cn(
              "relative aspect-[16/10] overflow-hidden rounded-[0.3em] bg-white ring-1 ring-black/10 focus-visible:outline-2 focus-visible:outline-ring",
              index === current && "outline-2 outline-offset-1 outline-[color:var(--nr-ink)]",
            )}
          >
            {frame.kind === "page" ? (
              <Mat src={pageImage(bookLabel, frame.section.pageId, Math.round(thumb / cols))} pad="4%" />
            ) : (
              <ReaderQuizPage state={quiz && quizState !== "working" ? "real" : quizState} question={quiz?.question} options={quiz?.options.map((option) => option.text)} answerIndex={quiz?.answerIndex} />
            )}
          </button>
        )
      })}
    </div>
  )
}

/** b: the big reader page for the current frame, with ‹ › to page through the book. */
export function FlipReader({ bookLabel, frames, current, onStep, quizState, quizzes, thumb, picked, onPickAnswer }: { bookLabel: string; frames: readonly ReadingFrame[]; current: number; onStep: (delta: number) => void; quizState: ReaderQuizState; quizzes: readonly Quiz[]; thumb: number; picked: number | null; onPickAnswer: (index: number) => void }) {
  const { t } = useLingui()
  const frame = frames[current]
  const quiz = frame?.kind === "quiz" ? quizzes[frame.number - 1] : undefined
  return (
    <div className="absolute inset-0">
      <div key={frame?.key} className="absolute inset-0 animate-in fade-in duration-150 motion-reduce:animate-none">
        {frame?.kind === "page" ? (
          <BuiltBody bookLabel={bookLabel} section={frame.section} thumb={thumb} />
        ) : frame ? (
          quiz && quizState !== "working" && quizState !== "example" ? (
            <QuizResultPage quiz={quiz} picked={picked} onPick={onPickAnswer} bar={t`Quiz ${frame.number}`} />
          ) : (
            <ReaderFrame bar={t`Quiz ${frame.number}`}>
              <ReaderQuizPage state={quizState} />
            </ReaderFrame>
          )
        ) : null}
      </div>
      <button type="button" aria-label={t`Previous page`} disabled={current <= 0} onClick={() => onStep(-1)} className="absolute top-1/2 left-[0.4em] z-20 grid size-[2em] -translate-y-1/2 place-items-center rounded-full bg-card/90 shadow ring-1 ring-border disabled:opacity-40">
        <ChevronLeft className="size-[1.1em]" />
      </button>
      <button type="button" aria-label={t`Next page`} disabled={current >= frames.length - 1} onClick={() => onStep(1)} className="absolute top-1/2 right-[0.4em] z-20 grid size-[2em] -translate-y-1/2 place-items-center rounded-full bg-card/90 shadow ring-1 ring-border disabled:opacity-40">
        <ChevronRight className="size-[1.1em]" />
      </button>
    </div>
  )
}

/** c: the same quiz page on a tablet and on a phone; under a narrow card the phone is dropped. */
export function Devices({ state, quiz, picked, onPick }: { state: ReaderQuizState; quiz?: Quiz; picked?: number | null; onPick?: (index: number) => void }) {
  const real = !!quiz && (state === "real" || state === "answered")
  const page = (interactive: boolean) => (
    <ReaderQuizPage
      state={real ? (picked == null ? "real" : "answered") : state}
      question={quiz?.question}
      options={quiz?.options.map((option) => option.text)}
      answerIndex={quiz?.answerIndex}
      explanations={quiz?.options.map((option) => option.explanation)}
      picked={picked}
      onPick={interactive ? onPick : undefined}
    />
  )
  return (
    <div className="absolute inset-0 flex items-end justify-center gap-[1.2em] bg-muted/40 px-[1em] pt-[2.8em] pb-[1em] [container-type:size]">
      <div className="h-[92cqh] max-w-[78cqw] overflow-hidden rounded-[1.2em] border-[0.45em] border-zinc-800 bg-white shadow-lg" style={{ aspectRatio: "16 / 11" }}>
        {page(true)}
      </div>
      <div className="h-[80cqh] overflow-hidden rounded-[1em] border-[0.4em] border-zinc-800 bg-white shadow-lg @max-[300px]:hidden" style={{ aspectRatio: "9 / 19" }}>
        {page(false)}
      </div>
    </div>
  )
}
