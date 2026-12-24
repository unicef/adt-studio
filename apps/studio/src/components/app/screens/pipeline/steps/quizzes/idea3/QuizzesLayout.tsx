import type { CSSProperties } from "react"
import { cn } from "@/lib/utils"
import { BookPageSkeleton } from "../../shared/bookpage/BookPageScreen"
import { ANSWERS } from "./QuizCard"

/** The quizzes, the page the one being read is shown after, the quizzes with their answers. */
export const QUIZ_COLUMNS = "grid h-full min-h-0 grid-cols-[minmax(180px,0.29fr)_minmax(0,0.63fr)_minmax(0,1fr)] gap-x-4 pt-3"

export function QuizListSkeleton() {
  return (
    <div data-skeleton="quiz-list" aria-hidden className="-ml-2 flex min-h-0 flex-col overflow-hidden">
      <div className="flex h-9 shrink-0 items-center px-2">
        <span className="h-2.5 w-24 rounded bg-muted" />
      </div>
      {Array.from({ length: 6 }, (_, index) => (
        <div key={index} className="flex h-[59px] shrink-0 items-center gap-2.5 px-2">
          <span className="h-12 w-[60px] rounded-[5px] bg-muted" />
          <span className="flex flex-col gap-2">
            <span className="h-3 w-20 rounded bg-muted-foreground/20" />
            <span className="h-2.5 w-6 rounded bg-muted-foreground/12" />
          </span>
        </div>
      ))}
    </div>
  )
}

export function QuizPageSkeleton() {
  return (
    <>
      <div aria-hidden className="flex h-10 shrink-0 items-center px-2">
        <span className="h-3.5 w-40 rounded bg-muted-foreground/15" />
      </div>
      <BookPageSkeleton />
    </>
  )
}

export function QuizCardsSkeleton() {
  return (
    <div data-skeleton="groups" aria-hidden className="flex flex-col gap-2 overflow-hidden">
      {Array.from({ length: 3 }, (_, card) => (
        <div key={card} className="flex flex-col gap-2.5 p-4">
          <span className="h-3 w-28 rounded bg-muted" />
          <span className="h-4 w-3/5 rounded bg-muted-foreground/20" />
          <div className={ANSWERS}>
            {Array.from({ length: 3 }, (_, answer) => (
              <span key={answer} className="h-[118px] rounded-xl border bg-card" />
            ))}
          </div>
        </div>
      ))}
    </div>
  )
}

/** Quizzes while they load (the boot skeleton). */
export function QuizzesSkeleton() {
  return (
    <div style={{ "--dock-room": "0px" } as CSSProperties} className={cn(QUIZ_COLUMNS)}>
      <QuizListSkeleton />
      <div className="min-w-0">
        <QuizPageSkeleton />
      </div>
      <QuizCardsSkeleton />
    </div>
  )
}
