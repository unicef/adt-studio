import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react"
import { createPortal } from "react-dom"
import { useLingui } from "@lingui/react/macro"
import { contentRoot, resolveAnchorElement } from "@/components/publication-feedback/lib/anchor-resolution"
import type { PipelinePage } from "@/components/app/screens/pipeline/shared/usePipelineState"
import type { DashThread } from "@/components/pipeline/stages/publish/dashboard/dashboard-data"
import type { CommentLocation } from "@/components/pipeline/stages/publish/dashboard/FeedbackPage"
import { initialOf } from "@/components/pipeline/stages/publish/dashboard/helpers"
import { usePage } from "@/hooks/use-pages"
import { cn, prefersReducedMotion } from "@/lib/utils"

/** Pins follow their words while fonts and pictures settle, and after any resize. */
const MEASURE_MS = 400
const QUOTE_MAX = 90

interface Pin {
  thread: DashThread
  /** The built part of the page it is drawn on. */
  sheet: HTMLElement
  x: number
  y: number
  box: { left: number; top: number; width: number; height: number }
}

function quoteOf(element: Element): { quote: string | null; picture: boolean } {
  if (element.tagName === "IMG") return { quote: element.getAttribute("alt")?.trim() || null, picture: true }
  const text = (element.textContent ?? "").replace(/\s+/g, " ").trim()
  return { quote: text === "" ? null : text.length > QUOTE_MAX ? `${text.slice(0, QUOTE_MAX - 1).trimEnd()}…` : text, picture: false }
}

const same = (a: readonly Pin[], b: readonly Pin[]) =>
  a.length === b.length &&
  a.every((pin, index) => {
    const other = b[index]
    return (
      pin.thread === other.thread &&
      pin.sheet === other.sheet &&
      [pin.x - other.x, pin.y - other.y, pin.box.left - other.box.left, pin.box.top - other.box.top, pin.box.width - other.box.width, pin.box.height - other.box.height].every((gap) => Math.abs(gap) < 0.5)
    )
  })

/**
 * The readers' pins on the page the other steps draw (`BuiltPage`), each on the words or picture it was left on, and a
 * frame around what the open comment is about. The pins are laid over the page's own parts from outside: the page
 * itself knows nothing of comments.
 */
export function PagePins({
  root,
  label,
  page,
  threads,
  selectedId,
  onSelect,
  onLocate,
}: {
  /** Around the page. */
  root: RefObject<HTMLElement | null>
  label: string
  page: PipelinePage
  threads: readonly DashThread[]
  selectedId: string | null
  onSelect: (id: string) => void
  onLocate: (id: string, location: CommentLocation) => void
}) {
  const { t } = useLingui()
  const query = usePage(label, page.pageId)
  /** The page's parts in the order they are drawn: built, and not left out. */
  const parts = useMemo(() => {
    const known = new Map(page.sections.map((section) => [section.sectionIndex, section]))
    return (query.data?.rendering?.sections ?? [])
      .filter((section) => !known.get(section.sectionIndex)?.isPruned && !!section.html)
      // A page built by an older Studio doesn't carry its parts' ids.
      .map((section) => known.get(section.sectionIndex)?.sectionId ?? section.sectionId)
  }, [page.sections, query.data])
  const [pins, setPins] = useState<readonly Pin[]>([])
  const unavailable = query.isError || !page.hasRendering

  const locateRef = useRef(onLocate)
  locateRef.current = onLocate
  const measure = useCallback(() => {
    const locate = locateRef.current
    if (query.isPending && !unavailable) return
    const sheets = [...(root.current?.querySelectorAll<HTMLElement>("[data-page-frames]") ?? [])].map((frames) => frames.parentElement)
    const next: Pin[] = []
    for (const thread of threads) {
      if (!thread.anchor) {
        locate(thread.id, { kind: "page" })
        continue
      }
      if (unavailable) {
        locate(thread.id, { kind: "unavailable" })
        continue
      }
      const at = parts.indexOf(thread.pageSectionId)
      if (at < 0) {
        locate(thread.id, { kind: "moved" })
        continue
      }
      const sheet = sheets[at]
      const iframe = sheet?.querySelector("iframe")
      const doc = iframe?.contentDocument
      const content = contentRoot(doc)
      // Not while its placeholder shows: the frame may still hold the page before it.
      if (!sheet || !iframe || !doc || !content || sheet.querySelector("[data-skeleton]")) continue
      const element = resolveAnchorElement(thread.anchor, content)
      if (!element) {
        locate(thread.id, { kind: "moved" })
        continue
      }
      locate(thread.id, { kind: "placed", ...quoteOf(element) })
      const outer = sheet.getBoundingClientRect()
      const frame = iframe.getBoundingClientRect()
      const scale = frame.width / (doc.documentElement.clientWidth || frame.width || 1)
      const rect = element.getBoundingClientRect()
      const left = frame.left - outer.left - sheet.clientLeft
      const top = frame.top - outer.top - sheet.clientTop
      next.push({
        thread,
        sheet,
        x: left + (rect.left + (rect.width * thread.anchor.xOffsetPct) / 100) * scale,
        y: top + (rect.top + (rect.height * thread.anchor.yOffsetPct) / 100) * scale,
        box: { left: left + rect.left * scale, top: top + rect.top * scale, width: rect.width * scale, height: rect.height * scale },
      })
    }
    setPins((current) => (same(current, next) ? current : next))
  }, [parts, query.isPending, root, threads, unavailable])

  useEffect(() => {
    measure()
    const timer = window.setInterval(measure, MEASURE_MS)
    return () => window.clearInterval(timer)
  }, [measure])

  // The open comment's pin comes into the page's view once: scrolling away afterwards is the person's own.
  const shownFor = useRef<string | null>(null)
  const selected = pins.find((pin) => pin.thread.id === selectedId) ?? null
  useEffect(() => {
    if (!selected || shownFor.current === selected.thread.id) return
    shownFor.current = selected.thread.id
    const scroller = root.current?.querySelector<HTMLElement>("[data-built-page]")
    if (!scroller) return
    const y = selected.sheet.getBoundingClientRect().top - scroller.getBoundingClientRect().top + selected.y
    if (y > 40 && y < scroller.clientHeight - 24) return
    scroller.scrollTo({ top: Math.max(0, scroller.scrollTop + y - scroller.clientHeight / 2), behavior: prefersReducedMotion() ? "auto" : "smooth" })
  }, [root, selected])
  useEffect(() => {
    if (selectedId === null) shownFor.current = null
  }, [selectedId])

  const sheets = [...new Set(pins.map((pin) => pin.sheet))]
  return sheets.map((sheet, index) =>
    createPortal(
      <div data-page-pins="" className="pointer-events-none absolute inset-0 z-20">
        {selected?.sheet === sheet && (
          <span
            aria-hidden
            data-pin-frame={selected.thread.id}
            style={{ left: selected.box.left - 5, top: selected.box.top - 4, width: selected.box.width + 10, height: selected.box.height + 8 }}
            className="absolute rounded-[6px] border-[2.5px] border-[color:var(--step-ink-on-paper)] bg-[color-mix(in_oklab,var(--chrome-hex)_10%,transparent)]"
          />
        )}
        {pins
          .filter((pin) => pin.sheet === sheet)
          .map(({ thread, x, y }) => {
            const on = thread.id === selectedId
            return (
              <button
                key={thread.id}
                type="button"
                aria-label={t`Comment by ${thread.authorName}`}
                aria-current={on || undefined}
                title={thread.authorName}
                onClick={() => onSelect(thread.id)}
                // Kept on the page: a comment at its very top or side still shows whole.
                style={{ left: `clamp(16px, ${x}px, calc(100% - 16px))`, top: Math.max(34, y) }}
                className={cn(
                  "pointer-events-auto absolute grid -translate-x-1/2 -translate-y-full place-items-center rounded-full rounded-bl-none font-semibold text-white shadow-md ring-2 ring-white transition-[background-color] duration-150 outline-none focus-visible:ring-4 focus-visible:ring-indigo-400 motion-reduce:transition-none",
                  on ? "z-10 size-8 bg-[color:var(--step-ink-on-paper)] text-[14px]" : "size-7 bg-zinc-600 text-[12.5px] hover:bg-zinc-800",
                )}
              >
                {initialOf(thread.authorName)}
              </button>
            )
          })}
      </div>,
      sheet,
      `pins-${index}`,
    ),
  )
}
