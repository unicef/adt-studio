import type { ReactNode } from "react"
import { BookOpen, Check, ChevronDown, ImageOff, Pause } from "lucide-react"
import { useState } from "react"

/** The tablet's shape, bezel included (landscape). */
const DEVICE_RATIO = 4 / 3

/** The tablet's size inside a box: as large as fits, never wider than 1.6 × the box height. */
export function deviceSize(width: number, height: number): { w: number; h: number; font: number } {
  const w = Math.max(0, Math.min(width, height * DEVICE_RATIO))
  const h = w / DEVICE_RATIO
  return { w, h, font: Math.max(10, w / 46) }
}

/**
 * A landscape tablet showing a page of the finished book (showcase art, reader kind). The screen is
 * always a light page, as readers see it, in both app themes. `bar` holds the reader's own controls
 * (the feature switched on), `foot` a player bar or the page arrows.
 */
export function ReaderDevice({
  width,
  height,
  title,
  bar,
  foot,
  note,
  children,
}: {
  width: number
  height: number
  title: string
  bar?: ReactNode
  foot?: ReactNode
  /** One short line above the tablet ("Page 4 of your book, as readers will see it"). */
  note?: ReactNode
  children: ReactNode
}) {
  const noteH = note ? 26 : 0
  const { w, h, font } = deviceSize(width, height - noteH)
  return (
    <div className="absolute inset-0 flex flex-col items-center justify-center">
      {note && (
        <p className="flex shrink-0 items-center truncate text-[12.5px] text-muted-foreground" style={{ height: noteH, width: w }}>
          {note}
        </p>
      )}
      <div
        className="relative shrink-0 rounded-[1.6em] bg-zinc-900 p-[0.9em] shadow-[0_24px_48px_-24px_rgba(15,23,42,0.55)] ring-1 ring-black/20 dark:bg-zinc-950 dark:ring-white/15"
        style={{ width: w, height: h, fontSize: font }}
      >
        <div className="flex size-full flex-col overflow-hidden rounded-[0.8em] bg-[#fffdf8] text-zinc-900">
          <div className="flex h-[3em] shrink-0 items-center justify-between gap-[1em] border-b border-zinc-200/80 px-[1.2em]">
            <span className="flex min-w-0 items-center gap-[0.5em] text-[0.95em] font-semibold text-zinc-700">
              <BookOpen aria-hidden className="size-[1.1em] shrink-0 text-[color:var(--nr-hex)]" />
              <span className="truncate">{title}</span>
            </span>
            {bar && <span className="flex shrink-0 items-center gap-[0.6em]">{bar}</span>}
          </div>
          <div className="relative min-h-0 flex-1">{children}</div>
          {foot && <div className="shrink-0 px-[1em] pb-[0.9em]">{foot}</div>}
        </div>
      </div>
    </div>
  )
}

/**
 * A reader page: the page's picture beside its text, the way the finished book lays out a story page.
 * `picture` false: a text-only page. `src` undefined while the picture is on its way (the box pulses).
 */
export function ReaderPage({ picture = true, src, pictureOverlay, children }: { picture?: boolean; src?: string; pictureOverlay?: ReactNode; children: ReactNode }) {
  const [failed, setFailed] = useState<string | null>(null)
  return (
    <div className="absolute inset-0 flex items-center gap-[1.8em] px-[2.2em] py-[1.4em]">
      {picture && (
        <div className="relative aspect-square h-full max-h-[22em] max-w-[46%] shrink-0 overflow-hidden rounded-[0.9em] bg-zinc-100 shadow-[0_8px_20px_-12px_rgba(0,0,0,0.35)]">
          {src && failed !== src ? (
            <img src={src} alt="" decoding="async" onError={() => setFailed(src)} className="size-full object-cover" />
          ) : src ? (
            <span className="grid size-full place-items-center text-zinc-400">
              <ImageOff aria-hidden className="size-[2em]" />
            </span>
          ) : (
            <span className="block size-full motion-safe:animate-pulse" />
          )}
          {pictureOverlay}
        </div>
      )}
      <div className="flex min-w-0 flex-1 flex-col justify-center gap-[0.8em] overflow-hidden">{children}</div>
    </div>
  )
}

/** The short text beside the tablet: what readers get (one bold line), then how it is made. */
export function ReaderAside({ title, children }: { title: ReactNode; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-3">
      <p className="text-[20px] leading-[1.2] font-semibold tracking-[-0.01em] text-balance text-foreground">{title}</p>
      <p className="text-muted-foreground">{children}</p>
    </div>
  )
}

/** A reader switch drawn on, in the stage colour (the feature this step adds). */
export function ReaderSwitch({ label, on = true }: { label: string; on?: boolean }) {
  return (
    <span className="flex items-center gap-[0.55em] rounded-full bg-[color:color-mix(in_oklab,var(--nr-hex)_12%,white)] py-[0.3em] pr-[0.35em] pl-[0.8em] text-[0.9em] font-semibold text-[color:var(--nr-hex)] ring-1 ring-[color:color-mix(in_oklab,var(--nr-hex)_30%,white)]">
      {label}
      <span aria-hidden className={`relative h-[1.25em] w-[2.2em] rounded-full ${on ? "bg-[color:var(--nr-hex)]" : "bg-zinc-300"}`}>
        <span className={`absolute top-[0.15em] size-[0.95em] rounded-full bg-white shadow-sm ${on ? "right-[0.15em]" : "left-[0.15em]"}`} />
      </span>
    </span>
  )
}

/** A callout inside the tablet pointing up at a reader control (top right), saying what it does. */
export function ControlCallout({ children }: { children: ReactNode }) {
  return (
    <div className="absolute top-[0.7em] right-[1em] z-10 w-[17em] rounded-[0.8em] bg-zinc-900 px-[1em] py-[0.75em] text-[0.92em] leading-[1.4] text-white shadow-[0_12px_24px_-12px_rgba(0,0,0,0.5)]">
      <span aria-hidden className="absolute -top-[0.4em] right-[2.2em] size-[0.8em] rotate-45 bg-zinc-900" />
      {children}
    </div>
  )
}

/** The "Sample" tag on whatever the run has not made yet. */
export function SampleTag({ children }: { children: ReactNode }) {
  return (
    <span className="inline-flex w-fit items-center gap-[0.35em] rounded-full bg-[color:color-mix(in_oklab,var(--nr-hex)_12%,white)] px-[0.7em] py-[0.2em] text-[0.78em] font-semibold text-[color:var(--nr-hex)]">
      {children}
    </span>
  )
}

/** The reader's audio bar: play, a progress track, and a tag while the voice is only a sample. */
export function PlayerBar({ tag }: { tag?: ReactNode }) {
  return (
    <div className="flex items-center gap-[0.9em] rounded-[1em] bg-white px-[0.7em] py-[0.55em] shadow-[0_4px_14px_-8px_rgba(0,0,0,0.3)] ring-1 ring-zinc-200">
      <span aria-hidden className="grid size-[2.3em] shrink-0 place-items-center rounded-full bg-[color:var(--nr-hex)] text-white">
        <Pause className="size-[1em]" fill="currentColor" strokeWidth={0} />
      </span>
      <span aria-hidden className="relative h-[0.32em] min-w-0 flex-1 rounded-full bg-zinc-200">
        <span className="absolute inset-y-0 left-0 w-[38%] rounded-full bg-[color:var(--nr-hex)]" />
        <span className="absolute top-1/2 left-[38%] size-[0.95em] -translate-x-1/2 -translate-y-1/2 rounded-full bg-white ring-2 ring-[color:var(--nr-hex)]" />
      </span>
      {tag}
    </div>
  )
}

/** A reader button in the top bar (a language picker, a contents button): its label and a chevron. */
export function ReaderButton({ icon, label, open = false }: { icon: ReactNode; label: string; open?: boolean }) {
  return (
    <span
      className={`flex items-center gap-[0.45em] rounded-full py-[0.3em] pr-[0.6em] pl-[0.75em] text-[0.9em] font-semibold ring-1 ${
        open
          ? "bg-[color:color-mix(in_oklab,var(--nr-hex)_12%,white)] text-[color:var(--nr-hex)] ring-[color:color-mix(in_oklab,var(--nr-hex)_30%,white)]"
          : "bg-white text-zinc-700 ring-zinc-200"
      }`}
    >
      <span aria-hidden className="flex size-[1.05em] items-center [&>svg]:size-full">{icon}</span>
      <span className="max-w-[12em] truncate">{label}</span>
      <ChevronDown aria-hidden className={`size-[0.95em] transition-transform ${open ? "rotate-180" : ""}`} strokeWidth={2.4} />
    </span>
  )
}

/** A menu open under a reader button (top right): one row per choice, the current one checked. */
export function ReaderMenu({ rows, foot }: { rows: ReadonlyArray<{ key: string; label: string; current?: boolean; dashed?: boolean }>; foot?: ReactNode }) {
  return (
    <div className="absolute top-[0.6em] right-[1em] z-10 w-[15em] overflow-hidden rounded-[0.8em] bg-white py-[0.35em] shadow-[0_16px_32px_-14px_rgba(0,0,0,0.4)] ring-1 ring-zinc-200">
      {rows.map((row) => (
        <span
          key={row.key}
          className={`mx-[0.35em] flex items-center justify-between gap-[0.6em] rounded-[0.5em] px-[0.7em] py-[0.5em] text-[0.95em] ${
            row.current ? "bg-zinc-100 font-semibold text-zinc-900" : row.dashed ? "text-[color:var(--nr-hex)] italic" : "text-zinc-800"
          }`}
        >
          <span className="truncate">{row.label}</span>
          {row.current && <Check aria-hidden className="size-[1em] shrink-0 text-[color:var(--nr-hex)]" strokeWidth={2.6} />}
        </span>
      ))}
      {foot && <p className="mx-[0.35em] mt-[0.25em] border-t border-zinc-100 px-[0.7em] pt-[0.5em] pb-[0.25em] text-[0.82em] leading-[1.35] text-zinc-500">{foot}</p>}
    </div>
  )
}
