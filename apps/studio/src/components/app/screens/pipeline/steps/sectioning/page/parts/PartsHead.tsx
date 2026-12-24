import { useState, type ReactNode } from "react"
import { useLingui } from "@lingui/react/macro"
import { ChevronDown, Shapes, Sparkles } from "lucide-react"
import { FOCUS_RING_CLASSES } from "@/components/ui/segmented-control"
import type { PageDetail } from "@/api/client"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { AuthorshipBadge } from "@/components/pipeline/components/AuthorshipBadge"
import { RevertSectioningEdits } from "@/components/pipeline/stages/sectioning/RevertSectioningEdits"
import { VersionPicker } from "@/components/pipeline/components/VersionPicker"
import { cn } from "@/lib/utils"
import { useRestoreLock } from "../../../shared/RestoreLock"
import type { PartsPage } from "../usePartsPage"
import { usePartWords } from "../partWords"

const PICKER_TRIGGER = cn("h-6 gap-1 rounded-md border bg-card px-1.5 text-[11.5px]! font-semibold! text-foreground hover:bg-muted", FOCUS_RING_CLASSES)
const NOOP = () => undefined

/** `v1 ▾`: the page's sectioning versions (design §1.4), as Extract has for its pictures. */
export function PartsVersion({ label, page, data }: { label: string; page: PageDetail; data: PartsPage }) {
  const { t } = useLingui()
  const onRestoringChange = useRestoreLock()
  const version = page.versions.sectioning
  if (version == null) return null
  return (
    <VersionPicker
      step="page-sectioning"
      itemId={page.pageId}
      currentVersion={version}
      saving={data.edits.saving}
      dirty={data.edits.dirty}
      bookLabel={label}
      renderSaveBar={false}
      onRestored={NOOP}
      onRestoringChange={onRestoringChange}
      onDiscard={NOOP}
      triggerClassName={PICKER_TRIGGER}
      triggerLabel={t`Parts version ${version}. Change version`}
    />
  )
}

/** Develop's lasting mark on parts that are not the AI's ("Edited manually", "Legacy · protected"), with its way back to the AI's version. */
export function PartsAuthorship({ label, page, data }: { label: string; page: PageDetail; data: PartsPage }) {
  const { t } = useLingui()
  const onRestoringChange = useRestoreLock()
  const source = page.sectioningTree?.source
  const version = page.versions.sectioning
  if (!page.sectioningTree || source === "ai") return null
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-2" data-parts-authorship="">
      <AuthorshipBadge source={source} />
      {source === "manual" && version != null && (
        <RevertSectioningEdits
          key={`${label}:${page.pageId}:${version}`}
          bookLabel={label}
          pageId={page.pageId}
          pageNumber={page.pageNumber}
          currentVersion={version}
          disabledReason={data.edits.dirty ? t`Save or discard your edits first` : data.edits.saving || data.edits.structuralBusy ? t`Please wait for the current operation to finish` : undefined}
          onBusyChange={onRestoringChange ?? NOOP}
          reasonInTooltip
        />
      )}
    </div>
  )
}

/**
 * "How the AI read it" in plain words (SF22, design gap 4): a short summary built from the parts and the book's
 * settings, in the UI language. The AI's own paragraph (one English text per page, written for developers) is behind
 * "More".
 */
export function usePlainRead(data: PartsPage): string {
  const { t } = useLingui()
  const words = usePartWords()
  const parts = data.parts
  if (parts.length === 0) return t`It found no text or pictures to use on this page.`
  const kinds = [...new Set(parts.map((part) => words.kind(part.section.sectionType)))]
  const read = parts.length === 1 ? t`It read the page as one part: ${kinds[0]}.` : t`It read the page as ${parts.length} parts: ${kinds.join(", ")}.`
  const allOut = parts.every((part) => part.section.isPruned)
  const outBySettings = allOut && parts.every((part) => data.prunedKinds.has(part.section.sectionType))
  const why = outBySettings ? (parts.length === 1 ? t`That kind is left out of the book, so the page is not in it.` : t`Those kinds are left out of the book, so the page is not in it.`) : allOut ? t`It is left out of the book.` : ""
  const seen = data.fix ? t`It also saw ${words.half(data.fix.half)} on it, which can go in on its own.` : ""
  return [read, why, seen].filter(Boolean).join(" ")
}

function AiNotes({ reasoning, open, onToggle }: { reasoning: string; open: boolean; onToggle: () => void }) {
  const { t } = useLingui()
  return (
    <>
      <button type="button" onClick={onToggle} aria-expanded={open} className={cn("flex h-6 w-fit items-center gap-1 rounded-md px-1 text-[12px] font-semibold text-[var(--chrome-hex)] transition-colors duration-150 hover:bg-muted", FOCUS_RING_CLASSES)} data-ai-more="">
        <ChevronDown className={cn("size-3.5 transition-transform duration-200 ease-out motion-reduce:transition-none", open && "rotate-180")} aria-hidden />
        {open ? t`Less` : t`More: the AI's own notes`}
      </button>
      {open && <p className="text-[12px] leading-[18px] text-muted-foreground motion-safe:animate-in motion-safe:fade-in-0 motion-safe:duration-200">{reasoning}</p>}
    </>
  )
}

/** "How the AI read it" behind a link: the plain summary, the AI's own notes behind "More". */
export function AiReadLink({ data, reasoning, short = false }: { data: PartsPage; reasoning: string | undefined; short?: boolean }) {
  const { t } = useLingui()
  const summary = usePlainRead(data)
  const [more, setMore] = useState(false)
  return (
    <Popover onOpenChange={(open) => !open && setMore(false)}>
      <PopoverTrigger asChild>
        <button type="button" className={cn("flex h-6 shrink-0 items-center gap-1 rounded-md px-1.5 text-[12px] font-semibold text-[var(--chrome-hex)] transition-colors duration-150 hover:bg-muted", FOCUS_RING_CLASSES)} data-ai-read="">
          <Sparkles className="size-3.5" aria-hidden />
          {short ? t`AI` : t`How the AI read it`}
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" sideOffset={6} className="flex max-h-[min(60vh,420px)] w-[360px] flex-col gap-1.5 overflow-y-auto p-4">
        <p className="text-[12.5px] font-semibold">{t`How the AI read this page`}</p>
        <p className="text-[12.5px] leading-[18px]">{summary}</p>
        {reasoning && <AiNotes reasoning={reasoning} open={more} onToggle={() => setMore((value) => !value)} />}
      </PopoverContent>
    </Popover>
  )
}

/**
 * The open "How the AI read this page" block (wide windows): the plain summary, the AI's own notes behind "More",
 * closed at every width (SF22): the notes are one English paragraph written for developers.
 */
export function AiReadBlock({ data, reasoning, className }: { data: PartsPage; reasoning: string | undefined; className?: string }) {
  const { t } = useLingui()
  const summary = usePlainRead(data)
  const [more, setMore] = useState(false)
  return (
    <section className={cn("flex shrink-0 flex-col gap-1.5 rounded-[10px] border bg-muted/30 px-3 py-2.5", className)} aria-label={t`How the AI read this page`} data-ai-block="">
      <p className="flex items-center gap-1.5 text-[12px] font-semibold">
        <Sparkles className="size-3.5 text-[var(--chrome-hex)]" aria-hidden />
        {t`How the AI read this page`}
      </p>
      <p className="text-[12.5px] leading-[18px]">{summary}</p>
      {reasoning && <AiNotes reasoning={reasoning} open={more} onToggle={() => setMore((value) => !value)} />}
    </section>
  )
}

/** The side column's head (28 px): `Parts · n` · How the AI read it · v1 ▾. */
export function PartsHead({ count, children }: { count: number; children?: ReactNode }) {
  const { t } = useLingui()
  return (
    <header className="flex h-7 shrink-0 items-center gap-2">
      <Shapes className="size-4 text-muted-foreground" aria-hidden />
      <h2 className="shrink-0 text-[13.5px] font-semibold">{t`Parts · ${count}`}</h2>
      <span className="ml-auto flex min-w-0 items-center gap-1">{children}</span>
    </header>
  )
}
