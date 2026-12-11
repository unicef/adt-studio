import { useMemo, useState } from "react"
import { plural } from "@lingui/core/macro"
import { Trans, useLingui } from "@lingui/react/macro"
import { findWordSentences, sentenceParts, type BookText } from "./wordSentences"

const FIRST = 4
const MORE = 20

/**
 * "Where it appears" (Glossary B ④–⑥): how often the word (and its other forms) is in the book, then each
 * sentence it is in with the word underlined and a link to its page; "Show N more" opens the rest in steps.
 */
export function WhereItAppears({ forms, texts, loading, onOpenPage }: { forms: readonly string[]; texts: readonly BookText[]; loading: boolean; onOpenPage: (pageId: string) => void }) {
  const { t, i18n } = useLingui()
  const found = useMemo(() => findWordSentences(texts, forms, i18n.locale), [texts, forms, i18n.locale])
  const [limit, setLimit] = useState(FIRST)
  const shown = found.sentences.slice(0, limit)
  const rest = found.sentences.length - shown.length
  return (
    <section aria-labelledby="glo-where" className="flex flex-col">
      <h3 id="glo-where" className="flex items-baseline gap-2.5 text-[15px] font-semibold text-foreground">
        <Trans>Where it appears</Trans>
        {!loading && (
          <span className="text-[13px] font-normal text-muted-foreground tabular-nums">
            {found.count === 0 ? t`Not in the book's text` : t`${plural(found.count, { one: "# time", other: "# times" })}, ${plural(found.pages, { one: "on # page", other: "on # pages" })}`}
          </span>
        )}
      </h3>
      {loading ? (
        <ul aria-hidden className="mt-3 flex flex-col">
          {Array.from({ length: 3 }, (_, index) => (
            <li key={index} className="flex h-12 items-center gap-6 border-b">
              <span className="h-3 flex-1 rounded bg-muted-foreground/15" />
              <span className="h-3 w-12 rounded bg-muted-foreground/20" />
            </li>
          ))}
        </ul>
      ) : found.count === 0 ? (
        <p className="mt-2 text-[13px] text-muted-foreground">
          <Trans>No sentence in the book has this word or its other forms. Add the form the book uses, or hide the word.</Trans>
        </p>
      ) : (
        <>
          <ul className="mt-2 flex flex-col">
            {shown.map((sentence, index) => (
              <li key={`${sentence.pageId}-${index}`} className="flex items-baseline gap-6 border-b py-3">
                <p className="min-w-0 flex-1 font-serif text-[16.5px] leading-[1.5] text-foreground">
                  {sentenceParts(sentence).map((part, at) =>
                    part.match ? (
                      <strong key={at} className="font-semibold underline decoration-1 underline-offset-[3px]">
                        {part.text}
                      </strong>
                    ) : (
                      <span key={at}>{part.text}</span>
                    ),
                  )}
                </p>
                <button
                  type="button"
                  onClick={() => onOpenPage(sentence.pageId)}
                  className="shrink-0 rounded text-[13px] font-medium whitespace-nowrap text-foreground underline underline-offset-2 hover:text-[color:var(--chrome-hex)] focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                >
                  <Trans>Page {sentence.pageNumber}</Trans>
                </button>
              </li>
            ))}
          </ul>
          {rest > 0 && (
            <button
              type="button"
              onClick={() => setLimit((current) => current + MORE)}
              className="mt-3 self-start rounded text-[13px] font-medium text-foreground underline underline-offset-2 hover:text-[color:var(--chrome-hex)] focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              {t`Show ${Math.min(rest, MORE)} more`}
            </button>
          )}
        </>
      )}
    </section>
  )
}
