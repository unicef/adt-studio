import type { ReactNode } from "react"
import { Ellipsis } from "lucide-react"
import { useLingui } from "@lingui/react/macro"
import { getStageLabelI18n } from "@/components/pipeline/pipeline-i18n"
import { cn } from "@/lib/utils"
import { CaptionsGroupsSkeleton } from "../../captions/pagebypage/CaptionsPageGroup"
import { EasyReadGroupsSkeleton } from "../../easy-read/pagebypage/EasyReadSkeleton"
import { BookPageColumnsSkeleton } from "../bookpage/BookPageScreen"
import { ReadAloudGroupsSkeleton } from "../../speech/pagebypage/ReadAloudPageGroup"
import { SignLanguageGroupsSkeleton } from "../../sign-language/pagebypage/SignLanguageGroupsSkeleton"
import { QuizCardsSkeleton } from "../../quizzes/idea3/QuizCardsSkeleton"
import { GlossaryBSkeleton } from "../../glossary/ideaB/GlossaryBLayout"
import { ContentsSkeleton } from "../../toc/ideaA/ContentsSkeleton"
import { ResultsFrame } from "../results/ResultsFrame"
import { bookOfPath, rememberedStageNotice } from "@/components/app/screens/pipeline/shared/stageMemory"
import { PageList } from "./PageList"
import { CountPlaceholder } from "./PageByPageHeader"
import { rememberedHeader } from "./headerMemory"
import { LIST_COLUMNS, useRoomy } from "./useRoomy"

const BAR = "rounded bg-muted-foreground/20 dark:bg-muted-foreground/25"

interface Shape {
  groups: () => ReactNode
  /** Chip placeholders (the chips a loaded screen usually shows). */
  chips: number
  /** A picker right after the count (Languages, Read aloud). */
  picker?: boolean
  searchWidth: number
  /** The loaded header folds its search to an icon at the smallest window (Languages, Read aloud in English). */
  foldSearch?: boolean
  /** Widths of the header's action buttons (rerun, version picker…). */
  actions: number[]
  /** The book page look: no count, and buttons without borders. */
  quiet?: boolean
  /** A body other than the page list and groups (Glossary B: word list and word pane). */
  body?: () => ReactNode
}

/** The steps built page by page, with their groups' placeholder and their header's shape. */
const SHAPES: Record<string, Shape> = {
  captions: { groups: () => <CaptionsGroupsSkeleton />, chips: 2, searchWidth: 250, actions: [132] },
  "easy-read": { groups: () => <EasyReadGroupsSkeleton />, chips: 1, searchWidth: 280, actions: [116, 52] },
  translate: { groups: () => null, body: () => <BookPageColumnsSkeleton />, chips: 1, picker: true, quiet: true, searchWidth: 32, actions: [90, 132, 48] },
  speech: { groups: () => <ReadAloudGroupsSkeleton />, chips: 3, picker: true, searchWidth: 200, foldSearch: true, actions: [156, 52] },
  "sign-language": { groups: () => <SignLanguageGroupsSkeleton />, chips: 1, searchWidth: 200, actions: [140] },
  quizzes: { groups: () => <QuizCardsSkeleton />, chips: 1, searchWidth: 250, actions: [104, 120, 52] },
  glossary: { groups: () => null, body: () => <GlossaryBSkeleton />, chips: 0, searchWidth: 200, actions: [106, 152, 41] },
  toc: { groups: () => null, body: () => <ContentsSkeleton />, chips: 0, searchWidth: 200, actions: [118, 108, 116, 41] },
}

export function hasPageByPage(slug: string): boolean {
  return slug in SHAPES
}

/** A page-by-page group header's placeholder (the same 72 px resting row as `PageGroup`). */
export function PageGroupHeaderSkeleton() {
  return (
    <div aria-hidden className="mb-1 flex h-[72px] items-center gap-3">
      <span className="h-[52px] w-10 rounded-[3px] bg-muted" />
      <span className={cn("h-3.5 w-28", BAR)} />
    </div>
  )
}

/**
 * A page-by-page step before its data (boot and step loader): the one-row header, the page list and the
 * step's own groups, in the same boxes as the loaded screen so nothing moves when it arrives.
 */
export function PageByPageSkeleton({ slug, hex }: { slug: string; hex: string }) {
  const { t } = useLingui()
  const shape = SHAPES[slug]
  const folded = !useRoomy()
  if (!shape) return null
  // The notice row ("needs AI access", a failed run, an old version) keeps its place when it was there last time.
  const book = typeof window !== "undefined" ? bookOfPath(window.location.pathname) : ""
  const notice = !!book && rememberedStageNotice(book, slug)
  // The count's width and the number of chips the header showed last time, when known.
  const memory = book ? rememberedHeader(book, slug) : null
  const chipCount = memory ? memory.chips.length : shape.chips
  const header = (
    <div aria-hidden className="@container/pbp-head flex h-12 min-w-0 items-start justify-between gap-6 border-b pb-2">
      <div className="flex h-10 min-w-0 items-center gap-3">
        <div className="flex shrink-0 items-baseline gap-2">
          <span className="text-[20px] leading-7 font-semibold tracking-tight whitespace-nowrap text-foreground">{getStageLabelI18n(slug)}</span>
          {!shape.quiet && <CountPlaceholder text={memory?.count || null} />}
        </div>
        {shape.picker && <span className="h-7 w-28 shrink-0 rounded-md border bg-card" />}
        {chipCount > 0 && <span className="h-5 w-px shrink-0 bg-border" />}
        <div className="flex items-center gap-1.5">
          {Array.from({ length: chipCount }, (_, index) => (
            <span key={index} className="flex h-7 w-24 shrink-0 items-center rounded-md border bg-card px-2.5">
              <span className={cn("h-2.5 w-full", BAR)} />
            </span>
          ))}
        </div>
      </div>
      <div className="flex h-10 shrink-0 items-center gap-2">
        <span className={cn("h-8 shrink-0 rounded-md", shape.quiet ? "bg-muted" : "border bg-card", shape.foldSearch && "@max-[1240px]/pbp-head:w-8!")} style={{ width: shape.searchWidth }} />
        {shape.actions.map((width, index) => (
          <span key={index} className={cn("h-8 shrink-0 rounded-md", shape.quiet ? "bg-muted" : "border bg-background")} style={{ width }} />
        ))}
        <span className="flex h-8 w-[34px] shrink-0 items-center justify-center rounded-md border bg-background text-muted-foreground/60">
          <Ellipsis className="size-4" />
        </span>
      </div>
    </div>
  )
  return (
    <div data-skeleton="page-by-page" role="status" aria-busy className="size-full">
      <span className="sr-only">{t`Loading…`}</span>
      <ResultsFrame oneRow hex={hex} header={header} status={notice ? <div aria-hidden className="h-12 rounded-[10px] border bg-background" /> : null}>
        {shape.body ? (
          shape.body()
        ) : (
          <div className={cn("grid h-full min-h-0 gap-6 pt-2 pb-3.5", LIST_COLUMNS[folded ? "folded" : "open"])}>
            <div className="min-h-0">
              <PageList entries={null} active={null} onGo={() => {}} ariaLabel={t`Loading…`} folded={folded} />
            </div>
            <div className="@container/pbp relative min-h-0 min-w-0 overflow-hidden pr-1">{shape.groups()}</div>
          </div>
        )}
      </ResultsFrame>
    </div>
  )
}
