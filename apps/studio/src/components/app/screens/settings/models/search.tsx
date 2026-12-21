import { Fragment, type ReactNode } from "react"

export function normalizeQuery(query: string): string {
  return query.trim().toLowerCase()
}

export function matchesQuery(query: string, values: Array<string | null | undefined>): boolean {
  if (!query) return true
  return values.some((value) => value?.toLowerCase().includes(query))
}

/** `text` with a line-break opportunity after each underscore, so `book_outline_synthesis` wraps between its words
 * and never inside one. `<wbr>` adds no character: copying the name gives it back unchanged. */
export function underscoreBreaks(text: string): ReactNode {
  if (!text.includes("_")) return text
  return text.split(/(?<=_)/).map((part, index) => (
    <Fragment key={index}>
      {index > 0 && <wbr />}
      {part}
    </Fragment>
  ))
}

export function Highlight({ text, query, breakAtUnderscores = false }: { text: string; query: string; breakAtUnderscores?: boolean }) {
  const show = (part: string) => (breakAtUnderscores ? underscoreBreaks(part) : part)
  const index = query ? text.toLowerCase().indexOf(query) : -1
  if (index < 0) return <>{show(text)}</>
  return (
    <>
      {show(text.slice(0, index))}
      <mark className="rounded-[3px] bg-brand-100 px-px text-inherit dark:bg-brand-500/25">
        {show(text.slice(index, index + query.length))}
      </mark>
      {show(text.slice(index + query.length))}
    </>
  )
}
