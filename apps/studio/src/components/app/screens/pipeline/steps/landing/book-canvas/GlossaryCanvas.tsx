import { useMemo, type ReactNode } from "react"
import { plural } from "@lingui/core/macro"
import { useLingui } from "@lingui/react/macro"
import { BookOpen } from "lucide-react"
import type { PageSummaryItem } from "@/api/client"
import { cn } from "@/lib/utils"
import { BuiltPagesWall, TileBadge } from "./BuiltPagesWall"
import { LANDING_TILE, LandingCanvasFrame, LandingGrid, PAGE_CHIP, tileEntrance } from "./LandingCanvasFrame"
import { useKeptSections, type KeptSection } from "./useKeptSections"
import { NoSectionsMessage } from "./TocCanvas"

const GLOSSARY_HEX = "#65a30d"

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}

/** Case-insensitive, whole-word matcher for the user's pre-defined terms (and their variations). */
export function termMatcher(terms: readonly string[]): RegExp | null {
  const words = [...new Set(terms.map((term) => term.trim()).filter(Boolean))].sort((a, b) => b.length - a.length)
  if (words.length === 0) return null
  // eslint-disable-next-line lingui/no-unlocalized-strings -- regex source and flags, not UI text
  return new RegExp(`(?<![\\p{L}\\p{N}])(${words.map(escapeRegExp).join("|")})(?![\\p{L}\\p{N}])`, "giu")
}

export function highlight(text: string, matcher: RegExp | null): ReactNode {
  if (!matcher) return text
  // With one capture group, split() puts the matched terms at the odd indexes.
  return text.split(matcher).map((part, index) =>
    index % 2 === 1 ? (
      <mark key={index} className="rounded bg-lime-500/15 px-0.5 text-inherit">
        {part}
      </mark>
    ) : (
      part
    ),
  )
}

/** Approximate words per kept section: each page's word count, shared between its kept sections. */
export function wordsPerSection(pages: readonly PageSummaryItem[], sections: readonly KeptSection[]): Map<string, number> {
  const keptOnPage = new Map<string, number>()
  for (const section of sections) keptOnPage.set(section.pageId, (keptOnPage.get(section.pageId) ?? 0) + 1)
  const wordsOnPage = new Map(pages.map((page) => [page.pageId, page.wordCount]))
  return new Map(
    sections.map((section) => [section.key, Math.round((wordsOnPage.get(section.pageId) ?? 0) / (keptOnPage.get(section.pageId) ?? 1))]),
  )
}

function TextCard({ section, matcher }: { section: KeptSection; matcher: RegExp | null }) {
  const { t } = useLingui()
  const text = section.textPreview.trim()
  return (
    <figure className={cn(LANDING_TILE, "flex flex-col gap-2 p-3.5")}>
      {text ? (
        <p className="line-clamp-[8] text-[12.5px] leading-relaxed whitespace-pre-line text-foreground/85">{highlight(text, matcher)}</p>
      ) : (
        <p className="text-[12.5px] text-muted-foreground italic">{t`No text in this part`}</p>
      )}
      <span className={cn(PAGE_CHIP, "self-start")}>{t`p. ${section.pageNumber}`}</span>
    </figure>
  )
}

/**
 * Not-run canvas for Glossary: the book's text, one card per kept section, with the user's pre-defined
 * terms already marked. `pagesWall` swaps the cards for the built pages with a word-count badge.
 */
export function GlossaryCanvas({
  bookLabel,
  terms,
  note,
  noteKey,
  pagesWall = false,
}: {
  bookLabel: string
  terms: readonly string[]
  note?: string
  noteKey?: string
  pagesWall?: boolean
}) {
  const { t } = useLingui()
  const { pages, sections, sectionCount, isPending } = useKeptSections(bookLabel)
  const matcher = useMemo(() => termMatcher(terms), [terms])
  const words = useMemo(() => wordsPerSection(pages, sections), [pages, sections])
  const totalWords = useMemo(() => {
    const keptPages = new Set(sections.map((section) => section.pageId))
    return pages.filter((page) => keptPages.has(page.pageId)).reduce((sum, page) => sum + page.wordCount, 0)
  }, [pages, sections])
  const empty = !isPending && sectionCount === 0
  const summary =
    sectionCount > 0
      ? t`${plural(totalWords, { one: "~# word", other: "~# words" })} in ${plural(sectionCount, { one: "# part of the book", other: "# parts of the book" })}`
      : undefined

  return (
    <LandingCanvasFrame summary={summary} note={summary ? note : undefined} noteKey={noteKey}>
      {empty ? (
        <NoSectionsMessage />
      ) : pagesWall ? (
        <BuiltPagesWall
          bookLabel={bookLabel}
          sections={sections}
          renderBadge={(section) => {
            const count = words.get(section.key) ?? 0
            return count > 0 ? (
              <TileBadge icon={BookOpen} hex={GLOSSARY_HEX}>
                {t`${plural(count, { one: "~# word", other: "~# words" })}`}
              </TileBadge>
            ) : null
          }}
        />
      ) : (
        <LandingGrid min={220}>
          {sections.map((section, index) => {
            const entrance = tileEntrance(index)
            return (
              <div key={section.key} className={entrance.className} style={entrance.style}>
                <TextCard section={section} matcher={matcher} />
              </div>
            )
          })}
        </LandingGrid>
      )}
    </LandingCanvasFrame>
  )
}
