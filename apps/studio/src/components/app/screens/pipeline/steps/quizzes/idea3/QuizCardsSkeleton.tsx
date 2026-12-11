/** Quiz cards before the quizzes load (same boxes as `QuizCard`). */
export function QuizCardsSkeleton() {
  return (
    <div data-skeleton="groups" aria-hidden>
      {Array.from({ length: 3 }, (_, card) => (
        <div key={card} className="mb-4 grid grid-cols-[120px_minmax(0,1fr)] gap-5 rounded-2xl border bg-card p-5 @max-[760px]/pbp:grid-cols-1">
          <div className="flex flex-col gap-2">
            <span className="h-2.5 w-20 rounded bg-muted" />
            <span className="h-[118px] w-[88px] rounded-[3px] bg-muted motion-safe:animate-[pulse_1.2s_ease-in-out_infinite]" />
          </div>
          <div className="flex flex-col gap-3">
            <span className="h-8 w-10 rounded bg-muted" />
            <span className="h-4 w-3/4 rounded bg-muted-foreground/15" />
            <div className="grid grid-cols-[repeat(auto-fit,minmax(180px,1fr))] gap-2.5">
              {Array.from({ length: 3 }, (_, answer) => (
                <span key={answer} className="h-20 rounded-xl border bg-card" />
              ))}
            </div>
          </div>
        </div>
      ))}
    </div>
  )
}
