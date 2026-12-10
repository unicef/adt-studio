import { useEffect, useLayoutEffect, useRef } from "react"
import { useLingui } from "@lingui/react/macro"
import { Check, EyeOff, Undo2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { FOCUS_RING_CLASSES } from "@/components/ui/segmented-control"
import { overlayOpen } from "../../../shared/usePageDetailKeys"
import { typing } from "../../../extract/prune-review/step/useReviewSession"
import { extractedImageUrl } from "../../../extract/useExtractImages"
import { Kbd } from "../../../shared/page-view/DecideParts"
import { SECTION_LABEL } from "../parts/PartDecision"
import type { PageQuestion, PartsPage } from "../usePartsPage"
import { usePartWords } from "../partWords"

type Outcome = "skip" | "whole" | "half"

/**
 * "Not in the book" as up to three ways the page can end up (design §6): Skip these pages (as it is) · Show the whole
 * page · Show only the title page (when a likely split exists: it splits and puts that half in the book with a reading
 * kind, in one undoable step — named after what the half is, SF06). Choosing one answers the check; Undo beside the
 * heading. `1` `2` `3` choose.
 */
export function OutcomeTiles({ label, question, data, pageInText, lowSrc, compact }: { label: string; question: PageQuestion; data: PartsPage; pageInText: string; lowSrc: string | null; compact: boolean }) {
  const { t } = useLingui()
  const words = usePartWords()
  const parts = data.parts
  const fix = data.fix
  const fixPart = fix ? parts[fix.partIndex] : null
  const halfPicture = fix && fixPart ? (fixPart.blocks.slice(fix.before).flatMap((block) => block.pictures)[0] ?? null) : null
  const decided = question.state !== "open"
  const inBook = parts.filter((part) => !part.section.isPruned).length
  const chosen: Outcome | null = question.state === "kept" ? "skip" : question.state === "fixed" ? (inBook === parts.length ? "whole" : "half") : null
  const busy = data.saving || data.edits.structuralBusy || !!data.lock

  const choose = (outcome: "skip" | "whole") => {
    if (decided || busy) return
    if (outcome === "skip") data.actions.keepAsIs("out")
    else data.actions.putAllIn()
  }
  // Split, then the title page (or picture) half goes in with a reading kind: one undoable step (usePartsPage).
  const chooseHalf = () => {
    if (decided || busy || !fix) return
    data.actions.splitIntoBook()
  }
  const tiles: { id: Outcome; title: string; sub: string; preview: React.ReactNode; run: () => void }[] = [
    {
      id: "skip",
      title: t`Skip ${pageInText}`,
      sub: t`As it is: the reader never sees it.`,
      preview: (
        <span className="grid size-full place-items-center rounded-[3px] border border-dashed border-zinc-400 text-muted-foreground">
          <EyeOff className="size-3.5" aria-hidden />
        </span>
      ),
      run: () => choose("skip"),
    },
    {
      id: "whole",
      title: t`Show the whole page`,
      sub: t`One book page with everything on it.`,
      preview: <img src={lowSrc ?? undefined} alt="" className="size-full rounded-[3px] border bg-white object-cover object-top" />,
      run: () => choose("whole"),
    },
    ...(fix
      ? [
          {
            id: "half" as const,
            title: t`Show only ${words.half(fix.half)}`,
            sub: t`In the book as ${words.kind(fix.kind)}.`,
            preview: halfPicture ? (
              <img src={extractedImageUrl(label, halfPicture)} alt="" className="size-full rounded-[3px] border bg-white object-contain" />
            ) : (
              <img src={lowSrc ?? undefined} alt="" className="size-full rounded-[3px] border bg-white object-cover object-right" />
            ),
            run: chooseHalf,
          },
        ]
      : []),
  ]

  const state = useRef(tiles)
  useLayoutEffect(() => {
    state.current = tiles
  })
  useEffect(() => {
    if (decided || compact) return
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.altKey || event.metaKey || event.ctrlKey || typing(event.target) || overlayOpen()) return
      const tile = state.current[Number(event.key) - 1]
      if (!tile) return
      event.preventDefault()
      tile.run()
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [decided, compact])

  const undo = question.state === "kept" ? () => data.actions.reopen("out") : (data.recent?.undo ?? null)
  return (
    <section className="flex shrink-0 flex-col gap-2" aria-label={t`How this page ends up`} data-outcomes="">
      <header className="flex h-7 items-center gap-2">
        <h3 className={cn(SECTION_LABEL, "min-w-0 flex-1 truncate")}>{decided ? t`Chosen by you` : t`This page is not in the book. Choose how it ends up`}</h3>
        {decided && undo && (
          <Button variant="ghost" size="xs" onClick={undo} disabled={data.edits.structuralBusy} title={question.state === "kept" ? t`Opens the question again` : words.undoRestores} className="text-muted-foreground hover:bg-muted hover:text-foreground" data-decide="undo">
            <Undo2 aria-hidden />
            {t`Undo`}
          </Button>
        )}
      </header>
      <div role="radiogroup" className={cn("grid gap-2.5", tiles.length === 3 ? "grid-cols-3" : "grid-cols-2")}>
        {tiles.map((tile, index) => {
          const on = chosen === tile.id
          return (
            <button
              key={tile.id}
              type="button"
              role="radio"
              aria-checked={on}
              onClick={tile.run}
              disabled={(decided && !on) || busy}
              data-outcome={tile.id}
              className={cn(
                FOCUS_RING_CLASSES,
                "flex min-w-0 items-center gap-2.5 rounded-xl border-[1.5px] p-2.5 text-left transition-[border-color,background-color,scale] duration-150 ease-out active:not-disabled:scale-[0.98] disabled:opacity-50 motion-reduce:transition-none",
                on ? "border-emerald-500/60 bg-emerald-500/8 opacity-100!" : "hover:border-[color-mix(in_srgb,var(--chrome-hex)_50%,transparent)] hover:bg-muted/40",
                compact ? "min-h-[60px]" : "min-h-[92px]",
              )}
            >
              {!compact && <span className="aspect-[3/4] h-16 shrink-0 overflow-hidden">{tile.preview}</span>}
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <b className="flex items-center gap-1.5 text-[12.5px] font-semibold">
                  {on && <Check className="size-3.5 shrink-0 text-emerald-600" strokeWidth={3} aria-hidden />}
                  <span className="line-clamp-2">{tile.title}</span>
                </b>
                <small className="line-clamp-2 text-[11px] leading-[14px] text-muted-foreground">{tile.sub}</small>
              </span>
              {!compact && !decided && <Kbd className="self-start">{String(index + 1)}</Kbd>}
            </button>
          )
        })}
      </div>
    </section>
  )
}
