import { useEffect, useRef, useState } from "react"
import { plural } from "@lingui/core/macro"
import { Trans, useLingui } from "@lingui/react/macro"
import { cn } from "@/lib/utils"
import { SELECTED, STEP_INK } from "../../shared/bookpage/marks"
import { sentenceParts, type WordFound } from "./wordSentences"
import { showNearest } from "@/components/app/screens/pipeline/shared/showNearest"

const FIRST = 8
const MORE = 20

/**
 * "Where it appears": how often the word (and its other forms) is in the book, then each sentence it is in with its
 * page. The sentence whose place the page shows is selected; a click on another one shows that place.
 */
export function WhereItAppears({ found, loading, sentence: current, onPlace }: { found: WordFound; loading: boolean; sentence: number | null; onPlace: (place: number) => void }) {
  const { t } = useLingui()
  const list = useRef<HTMLUListElement>(null)
  const [asked, setAsked] = useState(FIRST)
  // The arrows over the page can go to a sentence that isn't listed yet.
  const limit = Math.max(asked, (current ?? 0) + 1)
  const shown = found.sentences.slice(0, limit)
  const rest = found.sentences.length - shown.length
  useEffect(() => {
    if (current !== null) showNearest(list.current?.querySelector('[aria-current="true"]'))
  }, [current])
  return (
    <section aria-labelledby="glo-where" className="flex flex-col">
      <h3 id="glo-where" className="flex items-baseline gap-2.5 text-[15px] font-semibold text-foreground">
        <Trans>Where it appears</Trans>
        {!loading && (
          <span className="text-[14px] font-normal text-muted-foreground tabular-nums">
            {found.count === 0 ? t`Not in the book's text` : t`${plural(found.count, { one: "# time", other: "# times" })}, ${plural(found.pages, { one: "on # page", other: "on # pages" })}`}
          </span>
        )}
      </h3>
      {loading ? (
        <ul aria-hidden className="mt-2 flex flex-col">
          {Array.from({ length: 3 }, (_, index) => (
            <li key={index} className="flex h-[43px] items-center gap-6">
              <span className="h-3 flex-1 rounded bg-muted-foreground/15" />
              <span className="h-3 w-12 rounded bg-muted-foreground/20" />
            </li>
          ))}
        </ul>
      ) : found.count === 0 ? (
        <p className="mt-1.5 text-[13.5px] text-muted-foreground">
          <Trans>No sentence in the book has this word or its other forms. Add the form the book uses, or hide the word.</Trans>
        </p>
      ) : (
        <>
          <ul ref={list} className="-mx-2.5 mt-1.5 flex scroll-pb-[calc(var(--dock-room)+24px)] flex-col">
            {shown.map((sentence, index) => (
              <li key={`${sentence.pageId}-${index}`}>
                <button
                  type="button"
                  aria-current={index === current ? "true" : undefined}
                  onClick={() => onPlace(sentence.firstPlace)}
                  className={cn(
                    "flex w-full items-baseline gap-6 rounded-lg px-2.5 py-2.5 text-left focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset",
                    index === current ? SELECTED : "hover:bg-muted",
                  )}
                >
                  <span dir="auto" className="min-w-0 flex-1 text-[15.5px] leading-[23px] text-foreground">
                    {sentenceParts(sentence).map((part, at) =>
                      part.match ? (
                        <strong key={at} className={cn("font-semibold", STEP_INK)}>
                          {part.text}
                        </strong>
                      ) : (
                        <span key={at}>{part.text}</span>
                      ),
                    )}
                  </span>
                  <span className="shrink-0 text-[14px] whitespace-nowrap text-muted-foreground tabular-nums">
                    <Trans>Page {sentence.pageNumber}</Trans>
                  </span>
                </button>
              </li>
            ))}
          </ul>
          {rest > 0 && (
            <button
              type="button"
              onClick={() => setAsked(limit + MORE)}
              className="mt-2 self-start rounded text-[13.5px] font-semibold text-foreground underline-offset-4 hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              {t`${plural(Math.min(rest, MORE), { one: "Show # more", other: "Show # more" })}`}
            </button>
          )}
        </>
      )}
    </section>
  )
}
