import { useEffect, useRef, type ReactNode } from "react"
import { Trans, useLingui } from "@lingui/react/macro"
import { ArrowRight, ChevronLeft, ChevronRight, Maximize2 } from "lucide-react"
import { cn } from "@/lib/utils"

export interface DecisionChoice {
  key: string
  label: ReactNode
  onClick: () => void
  /** This choice is what was decided (the item stays with the same two buttons; design §2.4). */
  chosen?: boolean
  disabled?: boolean
  /** Keyboard letter shown in the footer and handled while the pane is open. */
  shortcut?: string
}

function isTyping(target: EventTarget | null): boolean {
  const element = target as HTMLElement | null
  return !!element && (element.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(element.tagName))
}

/** The decision's keys (design §2.9): letters for the choices, ⌘ Enter for the next check, Esc back to the list. */
function useDecisionKeys(choices: readonly DecisionChoice[], onNext?: (() => void) | null, onEscape?: () => void) {
  const latest = useRef({ choices, onNext, onEscape })
  latest.current = { choices, onNext, onEscape }
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
        if (!latest.current.onNext) return
        event.preventDefault()
        latest.current.onNext()
        return
      }
      if (isTyping(event.target) || event.metaKey || event.ctrlKey || event.altKey) return
      if (event.key === "Escape" && latest.current.onEscape && (event.target as HTMLElement | null)?.closest?.("[data-decision-pane]")) {
        event.preventDefault()
        latest.current.onEscape()
        return
      }
      const choice = latest.current.choices.find((entry) => entry.shortcut && entry.shortcut.toLowerCase() === event.key.toLowerCase() && !entry.disabled)
      if (!choice) return
      event.preventDefault()
      choice.onClick()
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [])
}

const LABEL = "text-[10.5px] font-semibold tracking-[0.06em] text-muted-foreground uppercase"

export function WhyBlock({ title, children, tall = false }: { title: ReactNode; children: ReactNode; tall?: boolean }) {
  return (
    <div className={cn("flex flex-col gap-1", tall && "[@media(max-height:800px)]:hidden")}>
      <p className={LABEL}>{title}</p>
      <div className="text-[0.92em] leading-relaxed text-foreground">{children}</div>
    </div>
  )
}

/**
 * The pane of one decision (extract-sectioning design §2.4): header 48 (name · chip · ‹ › · Open page) · the page
 * preview · why · two equal 38 px choices · what it changes · footer (`1 of 2 to check` and the keys). The body
 * never scrolls at 1280×720; the "why check it" line drops under 800 px of viewport height.
 */
export function DecisionPane({
  heading,
  chip,
  decided,
  onPrev,
  onNext,
  onOpenPage,
  preview,
  body,
  choices,
  changes,
  position,
  onNextCheck,
  onEscape,
  error,
}: {
  heading: string
  chip?: ReactNode
  /** The decided state's words ("Brought back by you"). */
  decided?: ReactNode
  onPrev?: (() => void) | null
  onNext?: (() => void) | null
  onOpenPage?: () => void
  preview: ReactNode
  body: ReactNode
  choices: DecisionChoice[]
  changes: ReactNode
  /** `1 of 2` to check in this lens. */
  position?: { index: number; total: number } | null
  onNextCheck?: (() => void) | null
  onEscape?: () => void
  error?: string | null
}) {
  const { t } = useLingui()
  useDecisionKeys(choices, onNextCheck, onEscape)
  const shortcuts = choices.filter((choice) => choice.shortcut)
  return (
    <section data-decision-pane="" aria-label={heading} className="flex size-full min-h-0 flex-col overflow-hidden rounded-xl border bg-card">
      <header className="flex h-12 shrink-0 items-center gap-2 border-b px-3.5">
        <h2 data-decision-heading="" tabIndex={-1} className="min-w-0 truncate text-[14px] font-semibold text-foreground outline-none">
          {heading}
        </h2>
        {chip}
        <span className="flex-1" />
        {onPrev !== undefined && (
          <button type="button" aria-label={t`Previous`} disabled={!onPrev} onClick={() => onPrev?.()} className="grid size-7 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-40">
            <ChevronLeft className="size-4" />
          </button>
        )}
        {onNext !== undefined && (
          <button type="button" aria-label={t`Next`} disabled={!onNext} onClick={() => onNext?.()} className="grid size-7 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-40">
            <ChevronRight className="size-4" />
          </button>
        )}
        {onOpenPage && (
          <button type="button" onClick={onOpenPage} className="inline-flex h-7 items-center gap-1 rounded-md border px-2 text-[12px] font-semibold text-foreground hover:bg-muted">
            <Maximize2 aria-hidden className="size-3.5" />
            <span className="@max-[440px]/pane:hidden">
              <Trans>Open page</Trans>
            </span>
          </button>
        )}
      </header>
      <div className="relative min-h-[120px] flex-1 bg-muted/40 p-3">{preview}</div>
      <div className="flex shrink-0 flex-col gap-3 border-t p-4 text-[length:var(--results-fs,14px)]">
        {decided && <p className="text-[0.85em] font-semibold text-muted-foreground">{decided}</p>}
        {body}
        <div className="grid grid-cols-2 gap-2">
          {choices.map((choice, index) => (
            <button
              key={choice.key}
              type="button"
              onClick={choice.onClick}
              disabled={choice.disabled}
              aria-pressed={choice.chosen ?? false}
              className={cn(
                "inline-flex h-[38px] items-center justify-center gap-1.5 rounded-lg border px-3 text-[13px] font-semibold transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:opacity-50",
                index === 0 ? "border-transparent bg-[color:var(--chrome-hex)] text-white hover:opacity-90" : "bg-card text-foreground hover:bg-muted",
                choice.chosen && "ring-2 ring-[color-mix(in_oklab,var(--chrome-hex)_45%,transparent)] ring-offset-1 ring-offset-card",
              )}
            >
              {choice.label}
            </button>
          ))}
        </div>
        <p className="flex items-start gap-1.5 text-[0.85em] leading-relaxed text-[color-mix(in_oklab,var(--chrome-hex)_78%,black)] dark:text-[color-mix(in_oklab,var(--chrome-hex)_62%,white)]">
          <ArrowRight aria-hidden className="mt-[0.2em] size-3.5 shrink-0" />
          <span>{changes}</span>
        </p>
        {error && <p className="text-[0.85em] text-destructive">{error}</p>}
      </div>
      <footer className="flex h-9 shrink-0 items-center gap-3 overflow-hidden border-t px-3.5 text-[11.5px] whitespace-nowrap text-muted-foreground">
        {position && position.total > 0 && <span className="font-mono tabular-nums">{t`${position.index} of ${position.total} to check`}</span>}
        <span className="flex-1" />
        {shortcuts.map((choice) => (
          <span key={choice.key} className="hidden items-center gap-1 @min-[560px]/pane:inline-flex">
            <kbd className="rounded border bg-muted px-1 font-mono text-[10px]">{choice.shortcut}</kbd>
            {choice.label}
          </span>
        ))}
        {onNextCheck && (
          <span className="hidden items-center gap-1 @min-[480px]/pane:inline-flex">
            {/* eslint-disable-next-line lingui/no-unlocalized-strings -- key cap, printed as on the keyboard */}
            <kbd className="rounded border bg-muted px-1 font-mono text-[10px]">⌘ Enter</kbd>
            <Trans>Next to check</Trans>
          </span>
        )}
      </footer>
    </section>
  )
}

/** The page drawn in its real shape, with boxes in percent of the page (picture places). */
export function PageWithBoxes({
  src,
  ratio,
  alt,
  boxes,
}: {
  src: string
  ratio: number
  alt: string
  boxes: Array<{ key: string; left: number; top: number; width: number; height: number; tone: "check" | "kept"; label?: string }>
}) {
  return (
    <div className="absolute inset-3 flex items-center justify-center [container-type:size]">
      <div className="relative max-h-full max-w-full bg-white shadow-sm" style={{ aspectRatio: `${ratio}`, width: `min(100cqw, calc(100cqh * ${ratio}))` }}>
        <img src={src} alt={alt} className="absolute inset-0 size-full object-contain" />
        {boxes.map((box) => (
          <span
            key={box.key}
            aria-hidden
            className={cn(
              "absolute rounded-[2px]",
              box.tone === "check" ? "border-2 border-dashed border-[#f59e0b] bg-[#f59e0b]/10 dark:border-[#fbbf24]" : "border border-[color:var(--chrome-hex)]/70",
            )}
            style={{ left: `${box.left}%`, top: `${box.top}%`, width: `${box.width}%`, height: `${box.height}%` }}
          >
            {box.label && (
              <span className={cn("absolute -top-2.5 -left-2.5 grid size-5 place-items-center rounded-full font-mono text-[10px] font-bold text-white", box.tone === "check" ? "bg-[#d97706]" : "bg-[color:var(--chrome-hex)]")}>
                {box.label}
              </span>
            )}
          </span>
        ))}
      </div>
    </div>
  )
}
