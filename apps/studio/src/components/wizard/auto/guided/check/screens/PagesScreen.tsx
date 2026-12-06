import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from "react"
import { useStore } from "@tanstack/react-form"
import { Plural, Trans, useLingui } from "@lingui/react/macro"
import { FileText, Scissors, Users } from "lucide-react"
import { Collapsible } from "@/components/ui/collapsible"
import { PageRangeField } from "@/components/ui/page-range-field"
import { Slider } from "@/components/ui/slider"
import { cn } from "@/lib/utils"
import { getPresetAccent } from "../../../../core/constants"
import { SCOPE_LINK } from "../../../../core/fields/scope"
import { usePageThumb } from "../../../../core/pdf/usePageThumb"
import { useWizardForm } from "../../../../core/wizardForm"
import { orderedRange, settleRange, toPage } from "./pageRange"

/**
 * A chosen end of the range, large enough to tell the pages apart. The frame takes the page's own
 * shape (read from the rendered image), so a landscape book gets landscape frames instead of a strip
 * inside a portrait box; it is portrait until the first image has loaded.
 */
function EndPage({ file, page, label }: { file: File | null; page: number; label: string }) {
  const src = usePageThumb(file, page, 220)
  const [ratio, setRatio] = useState(3 / 4)
  return (
    <figure className="flex shrink-0 flex-col items-center gap-1.5">
      {/* Height fits the window (the step's squeeze) but stays short enough that a wide page keeps to
          about a third of the row, so two of them leave the slider room; the width follows the page.
          Only the width eases: the height is measured at once by the window fit. */}
      <span
        style={{ "--page-ratio": ratio } as CSSProperties}
        className="grid h-(--thumb-h) w-[calc(var(--thumb-h)*var(--page-ratio))] [--thumb-h:min(max(92px,calc(clamp(120px,calc(var(--gd-vh,1vh)*19),180px)-var(--gd-squeeze,0px))),calc(30cqw/var(--page-ratio)))] place-items-center overflow-hidden rounded-[6px] bg-muted shadow-[0_8px_20px_-10px_rgba(15,23,42,0.4)] ring-1 ring-border transition-[width] duration-200 ease-out"
      >
        {src ? (
          <img
            key={src}
            src={src}
            alt=""
            draggable={false}
            onLoad={(e) => {
              const { naturalWidth: w, naturalHeight: h } = e.currentTarget
              if (w > 0 && h > 0) setRatio(w / h)
            }}
            className="size-full object-contain animate-in fade-in duration-200"
          />
        ) : (
          <FileText aria-hidden className="size-5 text-muted-foreground/60" />
        )}
      </span>
      <figcaption className="text-[12px] font-semibold tabular-nums text-muted-foreground">
        {label} <Trans>p. {page}</Trans>
      </figcaption>
    </figure>
  )
}

/**
 * Screen · Pages to convert: the page picker is out from the start. The pages chosen in large type,
 * with From / To inputs beside it (as in the wizard), and the first and last pages either side of
 * a slider. Every page until the user moves them; Split sits underneath for sharing the work. The
 * assistant's line above suggests a few pages for a large book.
 */
export function PagesScreen({ pageCount }: { pageCount: number }) {
  const { t } = useLingui()
  const form = useWizardForm()
  const file = useStore(form.store, (s) => s.values.file)
  const scope = useStore(form.store, (s) => s.values.scope)
  const total = Math.max(1, pageCount)
  const ranged = scope === "range"
  const startPage = useStore(form.store, (s) => s.values.startPage)
  const endPage = useStore(form.store, (s) => s.values.endPage)
  // What the fields show: each end as typed, within the PDF (From may pass To while the user types).
  const typed: [number, number] = ranged ? [toPage(startPage, 1, total), toPage(endPage, total, total)] : [1, total]
  // Everything else (heading, slider, thumbnails, count) shows the range the book gets: the ends in order.
  const range = ranged ? orderedRange(startPage, endPage, total) : { start: 1, end: total }
  const { start, end } = range
  const count = end - start + 1
  const split = scope === "split"
  const whole = !split && count === total

  // Moving either end picks a range; the whole book again is simply every page.
  const setRange = (a: number, b: number) => {
    const lo = Math.max(1, Math.min(a, b, total))
    const hi = Math.min(total, Math.max(a, b, 1))
    form.setFieldValue("startPage", String(lo))
    form.setFieldValue("endPage", String(hi))
    form.setFieldValue("scope", lo === 1 && hi === total ? "whole" : "range")
  }
  // Typing in From or To changes only that end, keystroke by keystroke ("4" on the way to "40"
  // must not move From); the ends are put in order when the field is left (settleRange).
  const setEnd = (key: "startPage" | "endPage", n: number) => {
    const v = Math.min(total, Math.max(1, n))
    const [a, b] = key === "startPage" ? [v, typed[1]] : [typed[0], v]
    form.setFieldValue(key, String(v))
    form.setFieldValue("scope", Math.min(a, b) === 1 && Math.max(a, b) === total ? "whole" : "range")
  }
  // The slider's thumbs never cross: the end being moved stops at the other one (as the inputs do).
  // Which end that is, is known when the drag (or a key) starts; Radix swaps the thumbs on crossing.
  const grab = useRef<0 | 1 | null>(null)
  const onGrab = (e: PointerEvent<HTMLElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    const v = 1 + ((e.clientX - r.left) / Math.max(1, r.width)) * (total - 1)
    grab.current = start === end ? (v > end ? 1 : 0) : Math.abs(v - start) <= Math.abs(v - end) ? 0 : 1
  }
  const onKeyGrab = (e: KeyboardEvent<HTMLElement>) => {
    const thumbs = [...e.currentTarget.querySelectorAll("[role='slider']")]
    const i = thumbs.indexOf(e.target as Element)
    grab.current = i === 0 || i === 1 ? i : null
  }
  const onSlide = ([a, b]: number[]) => {
    if (a === undefined || b === undefined) return
    if (grab.current === 1) return setRange(start, Math.max(start, a === start ? b : a))
    if (grab.current === 0) return setRange(Math.min(end, b === end ? a : b), end)
    setRange(a, b)
  }
  // The button pressed for Split, Convert it here or Use all pages goes away with the change: focus
  // goes to what takes its place (the other of Split / Convert it here, or the pages now chosen).
  const splitButton = useRef<HTMLButtonElement>(null)
  const hereButton = useRef<HTMLButtonElement>(null)
  const chosenText = useRef<HTMLSpanElement>(null)
  const refocus = useRef<"split" | "here" | "chosen" | null>(null)
  useEffect(() => {
    const to = refocus.current
    if (!to) return
    refocus.current = null
    ;(to === "split" ? splitButton : to === "here" ? hereButton : chosenText).current?.focus()
  }, [scope])
  const setScope = (next: "whole" | "split", focus: "split" | "here" | "chosen") => {
    refocus.current = focus
    form.setFieldValue("scope", next)
    form.setFieldValue("startPage", "1")
    form.setFieldValue("endPage", String(total))
  }

  return (
    <div className="lc-surface flex flex-col gap-4 p-4 sm:p-5">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="text-[14px] text-muted-foreground">
            <Plural value={pageCount} one="This PDF has # page." other="This PDF has # pages." />
          </span>
          <span className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <span ref={chosenText} tabIndex={-1} className="text-[22px] font-semibold leading-tight tracking-[-0.01em] outline-none lg:text-[26px]">
              {split ? <Trans>Split into parts</Trans> : whole ? <Plural value={pageCount} one="The only page" other="All # pages" /> : start === end ? <Trans>Page {start}</Trans> : <Trans>Pages {start}–{end}</Trans>}
            </span>
            {split ? (
              <button ref={hereButton} type="button" onClick={() => setScope("whole", "split")} className={cn("shrink-0 text-[13.5px]", SCOPE_LINK)}>
                <Trans>Convert it here instead</Trans>
              </button>
            ) : (
              !whole && (
                <button type="button" onClick={() => setScope("whole", "chosen")} className={cn("shrink-0 text-[13.5px]", SCOPE_LINK)}>
                  <Trans>Use all pages</Trans>
                </button>
              )
            )}
          </span>
        </div>
        {/* From / To, as in the wizard. An end typed past the other swaps with it once the field is left. */}
        {!split && (
          <div className="w-full sm:w-[340px]">
            {/* eslint-disable-next-line lingui/no-unlocalized-strings -- form field names, never shown */}
            <PageRangeField value={typed} min={1} max={total} onChange={([a, b]) => (a !== typed[0] ? setEnd("startPage", a) : setEnd("endPage", b))} onCommit={() => settleRange(form, pageCount)} />
          </div>
        )}
      </div>

      <Collapsible shown={!split}>
        <div inert={split} className="flex flex-col gap-3">
          {/* The range as the pages themselves: the first and last chosen page either side of the slider. */}
          <div className="@container flex items-center gap-3 rounded-2xl bg-muted/40 p-3 sm:gap-5 sm:px-5">
            <EndPage file={file} page={start} label={t`From`} />
            <div className="flex min-w-0 flex-1 flex-col items-center gap-2">
              <Slider aria-label={t`Pages to convert`} thumbLabels={[t`First page`, t`Last page`]} min={1} max={total} step={1} minStepsBetweenThumbs={0} value={[start, end]} onPointerDownCapture={onGrab} onKeyDownCapture={onKeyGrab} onValueChange={onSlide} onValueCommit={() => (grab.current = null)} color={getPresetAccent(null).bg} />
              <span className="text-[12.5px] font-medium tabular-nums text-muted-foreground">
                <Plural value={count} one="# page" other="# pages" />
              </span>
            </div>
            <EndPage file={file} page={end} label={t`To`} />
          </div>
        </div>
      </Collapsible>

      {/* Split into parts: offered as its own card, and once chosen, what happens, step by step. */}
      {split ? (
        <div className="rounded-2xl bg-muted/50 p-4">
          <p className="flex items-center gap-2 text-[14.5px] font-semibold">
            <Users aria-hidden className="size-4 text-[var(--lc-accent-text)]" />
            <Trans>How splitting works</Trans>
          </p>
          <ol className="mt-3 flex flex-col gap-2.5">
            {[
              <Trans key="1">I set the book up here without converting any page.</Trans>,
              <Trans key="2">You open the book and, in Split &amp; merge, export one part per person: a range of pages each.</Trans>,
              <Trans key="3">Each person converts their part in ADT Studio; you merge the finished parts back into this book.</Trans>,
            ].map((text, i) => (
              <li key={i} className="flex gap-3 text-[13.5px] leading-snug">
                <span className="grid size-6 shrink-0 place-items-center rounded-full bg-[var(--lc-accent-soft)] text-[12px] font-semibold text-[var(--lc-accent-text)]">{i + 1}</span>
                <span className="pt-0.5">{text}</span>
              </li>
            ))}
          </ol>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-3 rounded-2xl border border-border p-4">
          <span aria-hidden className="grid size-10 shrink-0 place-items-center rounded-full bg-[var(--lc-accent-soft)] text-[var(--lc-accent-text)]">
            <Users className="size-5" />
          </span>
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="text-[14.5px] font-semibold">
              <Trans>Several people converting this book?</Trans>
            </span>
            <span className="text-[13.5px] leading-snug text-foreground/70">
              <Trans>Split it into parts: each person converts some of the pages, and the parts come back together in this book.</Trans>
            </span>
          </span>
          <button ref={splitButton} type="button" onClick={() => setScope("split", "here")} className="inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-[12px] px-3.5 text-[14px] font-medium ring-1 ring-border transition-colors hover:bg-[var(--lc-bubble)]">
            <Scissors aria-hidden className="size-4" />
            <Trans>Split into parts</Trans>
          </button>
        </div>
      )}
    </div>
  )
}
