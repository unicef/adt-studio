import { Check } from "lucide-react"
import { Trans } from "@lingui/react/macro"
import { cn } from "@/lib/utils"
import { Ghost } from "../parts/Ghost"

/**
 * The quiz as readers get it in the book (the packaged quiz page, `renderQuizHtml`, and the reader's activity
 * button): the question centred above three answer BUTTONS (rounded, a dark outline, a paper fill and a hard drop
 * shadow), the chosen answer raised and outlined in blue, the feedback that opens under it, and the reader's blue
 * button under the answers. On the not-run canvas the words are placeholder bars (nothing is invented); once the
 * quizzes are written, the first real question and answers. Sizes are in em so it fits the hero cell at every size.
 */
export function ReaderQuiz({
  question,
  options,
  answerIndex,
  explanation,
}: {
  /** `null`: the Example (placeholder bars). */
  question: string | null
  options: readonly (string | null)[]
  answerIndex: number
  explanation?: string | null
}) {
  return (
    <div className="absolute inset-0 flex flex-col items-center justify-[safe_center] gap-[0.65em] overflow-hidden px-[1.2em] pt-[2.6em] pb-[0.9em]">
      {question ? (
        <p dir="auto" className="line-clamp-2 w-full text-center text-[0.95em] leading-snug font-bold text-foreground">
          {question}
        </p>
      ) : (
        <span className="flex w-full flex-col items-center">
          <Ghost lines={2} widths={[88, 60]} className="items-center" gap="0.45em" />
        </span>
      )}
      <div role="presentation" className="flex w-[88%] flex-col gap-[0.5em]">
        {options.slice(0, 3).map((option, index) => {
          const chosen = index === answerIndex
          return (
            <div key={index} className="flex flex-col gap-[0.3em]">
              <span
                className={cn(
                  "flex min-h-[1.9em] items-center justify-center rounded-[0.7em] border-[1.5px] px-[0.7em] py-[0.3em] text-center text-[0.85em] font-medium",
                  chosen
                    ? "-translate-y-[0.12em] border-[2.5px] border-[#1d4ed8] bg-[#3b82f6]/18 text-[#1e3a8a] shadow-[0_0.3em_0_rgba(29,78,216,0.35)] dark:text-[#bfdbfe]"
                    : "border-foreground/85 bg-[#fffaf5] text-foreground shadow-[0_0.22em_0_rgba(0,0,0,0.6)] dark:bg-card",
                )}
              >
                {option ? (
                  <span dir="auto" className="line-clamp-1">
                    {option}
                  </span>
                ) : (
                  <span className="flex w-full justify-center">
                    <Ghost widths={[[62, 48, 56][index]]} className="items-center" />
                  </span>
                )}
              </span>
              {chosen && (
                <span className="flex items-center gap-[0.4em] rounded-[0.4em] bg-emerald-600/10 px-[0.6em] py-[0.25em] text-[0.78em] text-emerald-800 dark:text-emerald-300">
                  <Check aria-hidden className="size-[1.1em] shrink-0" strokeWidth={3} />
                  <span className="shrink-0 font-semibold">
                    <Trans>Correct</Trans>
                  </span>
                  {explanation ? (
                    <span dir="auto" className="min-w-0 truncate">
                      {explanation}
                    </span>
                  ) : explanation === undefined ? (
                    <Ghost widths={[70]} />
                  ) : null}
                </span>
              )}
            </div>
          )
        })}
      </div>
      <span className="mt-[0.2em] rounded-[0.5em] bg-[#2563eb] px-[1.1em] py-[0.35em] text-[0.8em] font-semibold text-white dark:bg-[#3b82f6]">
        <Trans>Next</Trans>
      </span>
    </div>
  )
}
