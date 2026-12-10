import type { CSSProperties } from "react"
import { Check, X } from "lucide-react"
import { Trans, useLingui } from "@lingui/react/macro"
import { cn } from "@/lib/utils"

/**
 * The quiz page as readers get it with the book's style (quiz-streaming design §2, mirrors `bookQuizTheme` in
 * packages/pipeline/src/packaging/web.ts — G4: keep these numbers in step with it): a rounded card centred on the
 * page, a colour band holding the question, three wide answer buttons (2px accent border, option fill, 0 6px 0 drop),
 * and the submit button under them. Unanswered by default. Sizes are in em of the page's own width (em = width / 34),
 * so it scales like a picture. G2: the book's quiz colours are not exposed to Studio yet, so this uses the pipeline's
 * default palette (accent #2563EB). G3: the submit label comes from the reader runtime, so the button carries a
 * striped bar, not a Studio word.
 */
export type ReaderQuizState = "example" | "working" | "real" | "answered"

const ACCENT = "#2563eb"
/* eslint-disable lingui/no-unlocalized-strings -- CSS colour values, not UI text */
const PAGE_VARS = {
  "--quiz-accent": ACCENT,
  "--quiz-body": "color-mix(in srgb, #2563eb 5%, white)",
  "--quiz-option": "color-mix(in srgb, #2563eb 9%, white)",
  "--quiz-submit": "color-mix(in srgb, #2563eb 70%, white)",
  "--quiz-soft": "rgba(37, 99, 235, 0.16)",
} as CSSProperties
/* eslint-enable lingui/no-unlocalized-strings */

function Stripe({ width, light = false }: { width: number; light?: boolean }) {
  return (
    <span
      aria-hidden
      className={cn("block h-[0.55em] rounded-full", light ? "bg-white/55" : "bg-[color-mix(in_srgb,var(--quiz-accent)_28%,white)]")}
      style={{ width: `${width}%` }}
    />
  )
}

export function ReaderQuizPage({
  state,
  question,
  options,
  answerIndex,
  explanations,
  picked,
  onPick,
  className,
}: {
  state: ReaderQuizState
  question?: string | null
  options?: readonly string[]
  answerIndex?: number
  explanations?: readonly (string | null | undefined)[]
  /** The answer the user picked in the finished hero (`answered`). */
  picked?: number | null
  /** The finished hero only: answers are real buttons. */
  onPick?: (index: number) => void
  className?: string
}) {
  const { t } = useLingui()
  const real = state === "real" || state === "answered"
  const decorative = !real
  const rows = [0, 1, 2]
  return (
    <div
      aria-hidden={decorative || undefined}
      className={cn("relative size-full overflow-hidden bg-white [container-type:size]", className)}
      style={PAGE_VARS}
    >
      <div className="absolute inset-0 grid place-items-center p-[6%] text-[max(3px,calc(100cqw/34))]">
        <div className="flex w-full max-w-[30em] flex-col overflow-hidden rounded-[1.2em] bg-[var(--quiz-body)] shadow-[0_0.5em_1.4em_rgba(0,0,0,0.10)]">
          <div className="flex min-h-[3.2em] flex-col items-center justify-center gap-[0.45em] bg-[var(--quiz-accent)] px-[1.2em] py-[0.9em] text-center">
            {real && question ? (
              <p dir="auto" className="line-clamp-2 text-[1.15em] leading-snug font-bold text-white">
                {question}
              </p>
            ) : (
              <>
                <Stripe width={86} light />
                <Stripe width={58} light />
              </>
            )}
          </div>
          <div className="flex flex-col items-center gap-[0.75em] px-[1.6em] py-[1.3em]">
            {rows.map((index) => {
              const chosen = state === "answered" && picked === index
              const right = index === answerIndex
              const text = real ? options?.[index] : undefined
              const body = text ? (
                <span dir="auto" className="line-clamp-1">
                  {text}
                </span>
              ) : (
                <span className="flex w-full justify-center">
                  <Stripe width={[62, 48, 56][index]} />
                </span>
              )
              const look = cn(
                "flex min-h-[2.4em] w-full items-center justify-center rounded-[0.9em] border-[2px] border-[var(--quiz-accent)] bg-[var(--quiz-option)] px-[1em] text-center text-[1em] font-medium text-[#1f2937] shadow-[0_0.35em_0_rgba(0,0,0,0.10)]",
                index === 2 && "@max-[64px]:hidden",
                chosen && "-translate-y-[0.18em] border-[3px] bg-[var(--quiz-soft)] font-semibold text-[var(--quiz-accent)]",
              )
              return (
                <div key={index} className="flex w-full flex-col items-center gap-[0.4em]">
                  {onPick && real && text ? (
                    <button type="button" onClick={() => onPick(index)} aria-pressed={chosen} className={cn(look, "cursor-pointer focus-visible:outline-[0.2em] focus-visible:outline-offset-[0.15em] focus-visible:outline-[var(--quiz-accent)]")}>
                      {body}
                    </button>
                  ) : (
                    <span className={look}>{body}</span>
                  )}
                  {chosen && (
                    <span
                      role="status"
                      className={cn(
                        "flex w-full items-start gap-[0.45em] rounded-[0.6em] px-[0.8em] py-[0.45em] text-[0.85em] leading-snug",
                        right ? "bg-emerald-600/12 text-emerald-900" : "bg-rose-600/10 text-rose-900",
                      )}
                    >
                      {right ? <Check aria-hidden className="mt-[0.1em] size-[1.1em] shrink-0" strokeWidth={3} /> : <X aria-hidden className="mt-[0.1em] size-[1.1em] shrink-0" strokeWidth={3} />}
                      <span className="min-w-0">
                        <span className="font-semibold">{right ? <Trans>Right answer</Trans> : <Trans>Not the right answer</Trans>}</span>
                        {explanations?.[index] ? (
                          <span dir="auto" className="line-clamp-2">
                            {explanations[index]}
                          </span>
                        ) : null}
                      </span>
                    </span>
                  )}
                </div>
              )
            })}
            {/* G3: the reader runtime names this button in the book's language; Studio draws it without words. */}
            <span aria-label={t`Submit button`} className="mt-[0.3em] flex h-[2.2em] w-[8em] items-center justify-center rounded-[0.8em] bg-[var(--quiz-submit)] opacity-55 @max-[96px]:hidden">
              <span className="block h-[0.55em] w-[55%] rounded-full bg-white/70" />
            </span>
          </div>
        </div>
      </div>
      {state === "working" && (
        <>
          <span aria-hidden className="pointer-events-none absolute inset-y-0 -left-1/2 w-1/2 -skew-x-12 bg-linear-to-r from-transparent via-white/55 to-transparent motion-safe:animate-[shimmer_2.4s_linear_infinite] motion-reduce:hidden" />
          <span className="absolute top-[3%] right-[3%] hidden rounded-full bg-foreground/80 px-[0.6em] py-[0.15em] text-[max(9px,calc(100cqw/40))] font-semibold text-background motion-reduce:block">
            <Trans>Being written</Trans>
          </span>
        </>
      )}
    </div>
  )
}

/** The reader's frame around a page (the Built hero's frame): a thin browser bar and the page under it. */
export function ReaderFrame({ children, bar }: { children: React.ReactNode; bar?: React.ReactNode }) {
  return (
    <div className="absolute inset-0 grid place-items-center bg-muted/50 pt-[2.4em] [container-type:size]">
      <div className="relative flex aspect-[16/10] flex-col overflow-hidden rounded-[0.5em] bg-white shadow-[0_10px_26px_-14px_rgba(0,0,0,0.5)] ring-1 ring-black/10 dark:ring-white/10" style={{ width: "min(90cqw, calc(82cqh * 1.6))" }}>
        <div className="flex h-[1.3em] shrink-0 items-center gap-[0.25em] border-b bg-zinc-100 px-[0.5em] dark:bg-zinc-800">
          {[0, 1, 2].map((dot) => (
            <span key={dot} className="size-[0.4em] rounded-full bg-zinc-300 dark:bg-zinc-600" />
          ))}
          {bar && <span className="ml-auto truncate text-[0.6em] font-medium text-zinc-500 dark:text-zinc-400">{bar}</span>}
        </div>
        <div className="relative min-h-0 flex-1">{children}</div>
      </div>
    </div>
  )
}
