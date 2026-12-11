import type { ReactNode } from "react"
import { WordListSkeleton } from "./WordList"

/** Glossary B's body: the word list beside the word pane, each scrolling on its own. */
export function GlossaryBLayout({ list, pane }: { list: ReactNode; pane: ReactNode }) {
  return (
    <div className="grid h-full min-h-0 grid-cols-[minmax(300px,2fr)_minmax(0,3fr)] pt-3 pb-3.5">
      <div className="min-h-0 overflow-y-auto overscroll-contain pr-4 pb-24 [scrollbar-width:thin]">{list}</div>
      <div className="min-h-0 overflow-y-auto overscroll-contain border-l pr-1 pb-[30vh] pl-6 [scrollbar-width:thin]">{pane}</div>
    </div>
  )
}

/** The word pane while the words load. */
export function WordPaneSkeleton() {
  return (
    <div data-skeleton="glossary-pane" aria-hidden className="flex flex-col gap-5">
      <span className="h-8 w-14 rounded-md border bg-card" />
      <span className="h-8 w-56 rounded bg-muted-foreground/20" />
      <span className="h-12 rounded-lg border bg-card" />
    </div>
  )
}

/** Glossary B while it loads (the screen's own loading state and the boot skeleton). */
export function GlossaryBSkeleton() {
  return <GlossaryBLayout list={<WordListSkeleton />} pane={<WordPaneSkeleton />} />
}
