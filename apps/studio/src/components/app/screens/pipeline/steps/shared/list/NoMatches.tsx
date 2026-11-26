import { useEffect, useState, type ReactNode } from "react"
import { Trans } from "@lingui/react/macro"
import { SearchX } from "lucide-react"
import { useVariant } from "@/components/app/lab/variants"
import { StepEmptyHint } from "../ui"

export interface NoMatchesProps {
  query?: string
  noun: string
  /** How many items the list holds before search and filters ("Searched the 19 …"). */
  total?: number
  /** A filter (not search) emptied the list: the filter's own reason ("Every video is on a page."). */
  reason?: ReactNode
  /** A filter is on as well as the search. */
  filtered?: boolean
  onClear: () => void
  clearLabel?: ReactNode
}

/**
 * The one "filter or search with no results" (failed-empty design §2.5), used by every list. Lab
 * `failview` a/b draws it as a panel that fills the list area (dashed outline, type scales with the
 * container); "current" keeps today's one-line hint.
 */
export function NoMatches(props: NoMatchesProps) {
  const view = useVariant("failview")
  if (view === "current") return <LegacyNoMatches query={props.query ?? ""} noun={props.noun} onClear={props.onClear} />
  return <NoMatchesPanel {...props} />
}

function LegacyNoMatches({ query, noun, onClear }: { query: string; noun: string; onClear: () => void }) {
  const text = query.trim()
  return (
    <StepEmptyHint>
      <span className="flex flex-col items-center gap-2">
        {text ? <Trans>No {noun} match “{text}”</Trans> : <Trans>No {noun} to show</Trans>}
        {text && (
          <button type="button" onClick={onClear} className="font-medium text-foreground underline-offset-4 hover:underline">
            <Trans>Clear search</Trans>
          </button>
        )}
      </span>
    </StepEmptyHint>
  )
}

/** The title, announced once the typing settles (500 ms). */
function useSettled<T>(value: T, ms = 500): T {
  const [settled, setSettled] = useState(value)
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(value), ms)
    return () => window.clearTimeout(timer)
  }, [value, ms])
  return settled
}

function NoMatchesPanel({ query = "", noun, total, reason, filtered = false, onClear, clearLabel }: NoMatchesProps) {
  const text = query.trim()
  const title = text ? <Trans>No {noun} match “{text}”</Trans> : <Trans>No {noun} here</Trans>
  const settled = useSettled(text)
  const line = text ? (
    total != null ? (
      <Trans>
        Searched the {total} {noun} in this book. Check the spelling, or try a shorter word.
      </Trans>
    ) : (
      <Trans>Check the spelling, or try a shorter word.</Trans>
    )
  ) : (
    reason
  )
  const button = clearLabel ?? (text ? filtered ? <Trans>Clear search and filters</Trans> : <Trans>Clear search</Trans> : <Trans>Show all</Trans>)
  return (
    <div className="@container/nomatch flex min-h-[max(280px,calc(100dvh-420px))] w-full flex-col items-center justify-center gap-3 rounded-2xl border-[1.5px] border-dashed px-6 py-10 text-center animate-in fade-in duration-150 motion-reduce:animate-none">
      <span aria-hidden className="grid size-11 place-items-center rounded-xl bg-muted text-muted-foreground">
        <SearchX className="size-5" />
      </span>
      <p className="text-[clamp(14px,1.3cqw,20px)] font-semibold text-foreground">{title}</p>
      {/* Announced once the typing settles, not on every key. */}
      <span role="status" className="sr-only">
        {settled ? <Trans>No {noun} match “{settled}”</Trans> : <Trans>No {noun} here</Trans>}
      </span>
      {line && <p className="max-w-[56ch] text-pretty text-[clamp(12.5px,1.1cqw,17px)] leading-relaxed text-muted-foreground">{line}</p>}
      <button
        type="button"
        onClick={onClear}
        className="mt-1 h-8 rounded-lg border bg-card px-3 text-[12.5px] font-medium text-foreground transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none min-[2400px]:h-10 min-[2400px]:text-[14px]"
      >
        {button}
      </button>
    </div>
  )
}
