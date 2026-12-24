import type { CSSProperties } from "react"
import { cn } from "@/lib/utils"
import { BookPageSkeleton } from "../../shared/bookpage/BookPageScreen"
import { WordListSkeleton } from "./WordList"

/** The words, the page a word is on, the word: in the place of the page list, the page and its texts. */
 
export const GLOSSARY_COLUMNS = "grid h-full min-h-0 grid-cols-[minmax(204px,0.47fr)_minmax(0,1fr)_minmax(0,1.07fr)] gap-x-5 pt-3"

/** The word while the words load. */
export function WordPaneSkeleton() {
  return (
    <div data-skeleton="glossary-pane" aria-hidden className="flex flex-col gap-5 px-2.5 pt-3">
      <span className="h-7 w-40 rounded bg-muted-foreground/20" />
      <span className="h-4 w-4/5 rounded bg-muted-foreground/12" />
      <span className="h-7 w-56 rounded bg-muted" />
    </div>
  )
}

/** The page's column while the words, or the book's texts, load. */
export function WordPageSkeleton() {
  return (
    <>
      <div aria-hidden className="flex h-10 shrink-0 items-center px-2">
        <span className="h-3.5 w-32 rounded bg-muted-foreground/15" />
      </div>
      <BookPageSkeleton />
    </>
  )
}

/** Glossary while it loads (the screen's own loading state and the boot skeleton). */
export function GlossaryBSkeleton() {
  return (
    <div style={{ "--dock-room": "0px" } as CSSProperties} className={cn(GLOSSARY_COLUMNS)}>
      <WordListSkeleton />
      <div className="min-w-0">
        <WordPageSkeleton />
      </div>
      <WordPaneSkeleton />
    </div>
  )
}
