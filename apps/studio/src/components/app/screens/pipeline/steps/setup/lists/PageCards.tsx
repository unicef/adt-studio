import type { ReactNode } from "react"
import { Trans, useLingui } from "@lingui/react/macro"
import { cn } from "@/lib/utils"
import { PAGE_CARD } from "../../shared/results/ItemCard"
import { SELECTED_ITEM } from "../../shared/results/ResultsFrame"

/** A mark on a card, always with words (design §2.5: dashed is never the only signal). */
export interface CardMark {
  key: string
  label: ReactNode
  tone: "check" | "quiet"
}

const BAR = "rounded bg-muted-foreground/20 dark:bg-muted-foreground/25 motion-safe:animate-[pulse_1.2s_ease-in-out_infinite]"

/**
 * A page card of the Pages and Text lenses (extract-sectioning design §3.2): the page, its name (`Page 2`, a joined
 * page `Pages 6–7`), counts in words (`14 words · 1 picture`), the first words, and marks (`Text to check`,
 * `Spread?`, `1 left out to check`). Same geometry as the Review desk's page card, so the grid fit and the skeleton
 * are the same.
 */
export function SetupPageCard({
  src,
  title,
  stat,
  text,
  marks = [],
  selected = false,
  tone = "plain",
  textLines = 2,
  skeleton = false,
}: {
  src?: string | null
  title?: ReactNode
  stat?: ReactNode
  text?: ReactNode
  marks?: CardMark[]
  selected?: boolean
  /** check: dashed amber (to check) · outside: dashed, hatched (not in the book). */
  tone?: "plain" | "check" | "outside"
  textLines?: 2 | 3
  skeleton?: boolean
}) {
  return (
    <div
      className={cn(
        "flex size-full flex-col overflow-hidden rounded-xl border bg-card transition-[border-color] duration-100 hover:border-foreground/20 motion-reduce:transition-none",
        tone === "check" && "border-dashed border-[#f59e0b] dark:border-[#fbbf24]",
        tone === "outside" && "border-dashed bg-[repeating-linear-gradient(135deg,transparent_0_7px,color-mix(in_oklab,var(--foreground)_5%,transparent)_7px_8px)]",
        selected && SELECTED_ITEM,
      )}
    >
      <div className="relative min-h-0 flex-[0_0_auto] overflow-hidden bg-muted" style={{ height: `calc(100% - ${PAGE_CARD.footerEm}em)` }}>
        {!skeleton && src && (
          <>
            <img aria-hidden src={src} alt="" loading="lazy" className="absolute inset-0 size-full scale-110 object-cover opacity-40 blur-md" />
            <img src={src} alt="" loading="lazy" className={cn("absolute inset-0 size-full object-contain p-[6%]", tone === "outside" && "opacity-50 grayscale")} />
          </>
        )}
        {marks.length > 0 && (
          <span className="absolute inset-x-[0.5em] top-[0.5em] flex flex-wrap gap-[0.3em]">
            {marks.map((mark) => (
              <span
                key={mark.key}
                className={cn(
                  "rounded-full px-[0.55em] py-[0.1em] text-[0.72em] font-semibold whitespace-nowrap",
                  mark.tone === "check" ? "bg-[#fef3c7] text-[#b45309] dark:bg-[#f59e0b]/25 dark:text-[#fbbf24]" : "bg-card/90 text-muted-foreground",
                )}
              >
                {mark.label}
              </span>
            ))}
          </span>
        )}
      </div>
      <div className="flex flex-col gap-[0.25em] border-t px-[0.75em] py-[0.55em]" style={{ height: `${PAGE_CARD.footerEm}em` }}>
        {skeleton ? (
          <>
            <span className={cn(BAR, "h-[0.85em] w-[45%]")} />
            <span className={cn(BAR, "h-[0.7em] w-full opacity-70")} />
            <span className={cn(BAR, "h-[0.7em] w-[70%] opacity-70")} />
          </>
        ) : (
          <>
            <span className="flex items-center gap-[0.5em] text-[0.92em] leading-tight">
              <span className="shrink-0 font-semibold text-foreground">{title}</span>
              <span className="min-w-0 flex-1 truncate text-[0.88em] text-muted-foreground">{stat}</span>
            </span>
            <span className={cn("text-[0.85em] leading-snug text-foreground/80", textLines === 3 ? "line-clamp-3" : "line-clamp-2")}>{text}</span>
          </>
        )}
      </div>
    </div>
  )
}

/** `Page 6` or a joined page's `Pages 6–7` (design §2.5). */
export function PageName({ numbers }: { numbers: [number, number | null] }) {
  const [first, second] = numbers
  return second != null ? <Trans>Pages {first}–{second}</Trans> : <Trans>Page {first}</Trans>
}

/**
 * PDF pages outside the range in use (design §3.2): dashed, hatched, `Not in the book`, with a way back. More than six
 * pages become one card.
 */
export function OutOfRangeCard({ label, from, to, src, selected, onAdd }: { label: string; from: number; to: number; src: string | null; selected: boolean; onAdd: () => void }) {
  const { t } = useLingui()
  void label
  return (
    <SetupPageCard
      src={src}
      tone="outside"
      selected={selected}
      title={from === to ? t`PDF page ${from}` : t`PDF pages ${from}–${to}`}
      stat={<Trans>Not in the book</Trans>}
      text={
        <button
          type="button"
          tabIndex={-1}
          onClick={(event) => {
            event.stopPropagation()
            onAdd()
          }}
          className="font-semibold text-foreground underline-offset-2 hover:underline"
        >
          <Trans>Add it to the book</Trans>
        </button>
      }
    />
  )
}
