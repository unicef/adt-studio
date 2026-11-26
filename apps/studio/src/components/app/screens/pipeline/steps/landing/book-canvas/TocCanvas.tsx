import { useMemo } from "react"
import { plural } from "@lingui/core/macro"
import { Trans, useLingui } from "@lingui/react/macro"
import { List, Sparkles } from "lucide-react"
import { useBookOutlineAudit } from "@/hooks/use-debug"
import { getSectionTypeLabel } from "@/lib/section-constants"
import { cn } from "@/lib/utils"
import { BuiltPagesWall, TileBadge } from "./BuiltPagesWall"
import { LANDING_TILE, LandingCanvasFrame } from "./LandingCanvasFrame"
import { useKeptSections, type KeptSection } from "./useKeptSections"

const TOC_HEX = "#d97706"

/** Section ids ("pg002_sec001") stand in for a missing title in some API answers; never show them. */
const RAW_SECTION_ID = /^pg\d+_sec\d+$/i

interface TocEntry {
  key: string
  title: string
  level: number
  pageId: string
  pageNumber: number
}

export function useTocEntries(bookLabel: string) {
  const outline = useBookOutlineAudit(bookLabel)
  const entries = useMemo<TocEntry[]>(
    () =>
      (outline.data?.outline.entries ?? [])
        .map((entry) => ({ key: entry.outlineId, title: entry.title.trim(), level: entry.level, pageId: entry.pageId, pageNumber: entry.pageNumber }))
        .filter((entry) => entry.title && !RAW_SECTION_ID.test(entry.title)),
    [outline.data],
  )
  return { entries, isPending: outline.isPending }
}

/** The first `count` words of a section, as a hint of what the AI-written title will cover. */
export function firstWords(text: string, count = 6): string {
  const words = text.trim().split(/\s+/).filter(Boolean)
  return words.length > count ? `${words.slice(0, count).join(" ")}…` : words.join(" ")
}

/** Shown in a landing canvas when the book has no kept sections yet. */
export function NoSectionsMessage() {
  return (
    <div className="grid h-full min-h-[360px] place-items-center animate-in fade-in duration-300 motion-reduce:animate-none">
      <p className="max-w-sm text-center text-[13px] text-muted-foreground">
        <Trans>Nothing to show yet. Run Storyboard first.</Trans>
      </p>
    </div>
  )
}

const ROWS_FADE = "animate-in fade-in-0 duration-150 motion-reduce:animate-none"

function TocRow({ title, pageNumber, level = 1 }: { title: string; pageNumber: number; level?: number }) {
  return (
    <li className="flex items-baseline gap-2 py-1 text-[13px] leading-snug" style={{ paddingLeft: `${Math.max(0, level - 1) * 16}px` }}>
      <span className={cn("min-w-0 truncate", level <= 1 ? "font-medium text-foreground" : "text-foreground/85")}>{title}</span>
      <span aria-hidden className="mb-1 min-w-4 flex-1 self-end border-b border-dotted border-muted-foreground/40" />
      <span className="shrink-0 font-mono text-[12px] text-muted-foreground tabular-nums">{pageNumber}</span>
    </li>
  )
}

/** Dynamic mode: one row per part of the book, its title still to be written by the AI. */
function AiTitleRow({ excerpt, pageNumber }: { excerpt: string; pageNumber: number }) {
  const { t } = useLingui()
  return (
    <li className="flex items-end gap-2 py-1.5 leading-snug">
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="inline-flex items-center gap-1 self-start rounded bg-amber-500/12 px-1.5 py-px text-[12px] font-medium text-amber-800/80 dark:text-amber-200/80">
          <Sparkles className="size-3 shrink-0" strokeWidth={2} />
          {t`Title written by AI`}
        </span>
        {excerpt && <span className="truncate text-[11.5px] text-muted-foreground italic">{excerpt}</span>}
      </span>
      <span aria-hidden className="mb-1 min-w-4 flex-1 self-end border-b border-dotted border-muted-foreground/40" />
      <span className="shrink-0 font-mono text-[12px] text-muted-foreground tabular-nums">{t`p. ${pageNumber}`}</span>
    </li>
  )
}

function ContentsSheet({ entries, sections, dynamic }: { entries: readonly TocEntry[]; sections: readonly KeptSection[]; dynamic: boolean }) {
  const { t } = useLingui()
  const parts = useMemo(
    () => sections.map((section) => ({ key: section.key, excerpt: firstWords(section.textPreview), pageNumber: section.pageNumber })),
    [sections],
  )
  return (
    <div className={cn(LANDING_TILE, "mx-auto max-w-[520px] p-6 animate-in fade-in zoom-in-95 duration-500 motion-reduce:animate-none")}>
      <div className="mb-4 border-b pb-3">
        <h3 className="text-[17px] font-semibold tracking-tight text-foreground">{t`Contents`}</h3>
      </div>
      {dynamic ? (
        <ol key="dynamic" className={ROWS_FADE}>
          {parts.map((part) => (
            <AiTitleRow key={part.key} excerpt={part.excerpt} pageNumber={part.pageNumber} />
          ))}
        </ol>
      ) : entries.length > 0 ? (
        <ol key="headings" className={ROWS_FADE}>
          {entries.map((entry) => (
            <TocRow key={entry.key} title={entry.title} level={entry.level} pageNumber={entry.pageNumber} />
          ))}
        </ol>
      ) : (
        <p key="no-headings" className={cn("text-[12.5px] text-muted-foreground", ROWS_FADE)}>
          {t`No headings found in the book. Choose “Let AI write titles” to give each part a title.`}
        </p>
      )}
    </div>
  )
}

/**
 * Not-run canvas for Table of contents: the draft "Contents" sheet built from the book's headings.
 * `pagesWall` swaps it for the built pages, each badged with its heading (or its section type).
 */
export function TocCanvas({ bookLabel, dynamic, pagesWall = false }: { bookLabel: string; dynamic: boolean; pagesWall?: boolean }) {
  const { t } = useLingui()
  const kept = useKeptSections(bookLabel)
  const { entries, isPending } = useTocEntries(bookLabel)
  const headingByPage = useMemo(() => {
    const map = new Map<string, string>()
    for (const entry of entries) if (!map.has(entry.pageId)) map.set(entry.pageId, entry.title)
    return map
  }, [entries])
  const firstSectionOfPage = useMemo(() => {
    const seen = new Set<string>()
    return new Set(kept.sections.filter((section) => !seen.has(section.pageId) && seen.add(section.pageId)).map((section) => section.key))
  }, [kept.sections])

  const empty = !kept.isPending && kept.sectionCount === 0
  const summary =
    kept.sectionCount === 0
      ? undefined
      : dynamic
        ? t`${plural(kept.sectionCount, { one: "# part will get a title", other: "# parts will get a title" })}`
        : isPending
          ? undefined
          : t`${plural(entries.length, { one: "# heading found", other: "# headings found" })} in ${plural(kept.sectionCount, { one: "# part of the book", other: "# parts of the book" })}`

  return (
    <LandingCanvasFrame summary={summary}>
      {empty ? (
        <NoSectionsMessage />
      ) : pagesWall ? (
        <BuiltPagesWall
          bookLabel={bookLabel}
          sections={kept.sections}
          renderBadge={(section) => {
            const heading = firstSectionOfPage.has(section.key) ? headingByPage.get(section.pageId) : undefined
            const label = heading ?? (section.sectionType ? getSectionTypeLabel(section.sectionType) : "")
            return label ? (
              <TileBadge icon={List} hex={TOC_HEX} dashed={!heading}>
                {label}
              </TileBadge>
            ) : null
          }}
        />
      ) : isPending || kept.isPending ? (
        <div className={cn(LANDING_TILE, "mx-auto h-64 max-w-[520px] bg-muted motion-safe:animate-pulse")} />
      ) : (
        <ContentsSheet entries={entries} sections={kept.sections} dynamic={dynamic} />
      )}
    </LandingCanvasFrame>
  )
}
