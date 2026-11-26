import { useLayoutEffect, useRef, useState, type ReactNode } from "react"
import { createPortal } from "react-dom"
import { useParams } from "@tanstack/react-router"
import type { LucideIcon } from "lucide-react"
import { PageThumb } from "@/components/app/screens/pipeline/canvas/PageThumb"
import { cn } from "@/lib/utils"
import { AMBER_TEXT, RAIL_INK } from "./RailRow"
import type { RailEntry } from "./railModel"
import { shotWidthFor } from "./railSizes"

export interface RailPreviewAction {
  key: string
  label: string
  icon: LucideIcon
  onClick: () => void
  disabled?: boolean
}

export interface RailPreview {
  /** Replaces the page picture (Storyboard: the built page). */
  picture?: ReactNode
  actions?: RailPreviewAction[]
  /** Shown instead of the card (Storyboard's PDF compare, opened from the card). */
  replace?: ReactNode
}

function cardWidth(viewport: number): number {
  return viewport <= 1280 ? 300 : Math.max(300, Math.min(480, viewport * 0.16))
}

/**
 * The preview card (left-rail design §2.7): beside the row on hover (350 ms rest) and with `Space` on the focused
 * row. Page picture, `Page 4 · Out of date`, the stage's text, up to two actions. `Tab` moves into it, `Esc` closes
 * it and returns to the row. One card for every stage.
 */
export function RailPreviewCard({
  entry,
  anchor,
  stateWord,
  ratio,
  preview,
  leaving,
  onPointerEnter,
  onPointerLeave,
  onClose,
  cardRef,
}: {
  entry: RailEntry
  anchor: DOMRect
  stateWord: string | null
  ratio: number
  preview?: RailPreview | null
  leaving: boolean
  onPointerEnter: () => void
  onPointerLeave: () => void
  onClose: () => void
  cardRef: React.RefObject<HTMLDivElement | null>
}) {
  const { label = "" } = useParams({ strict: false }) as { label?: string }
  const viewport = typeof window === "undefined" ? { width: 1440, height: 900 } : { width: window.innerWidth, height: window.innerHeight }
  const width = cardWidth(viewport.width)
  const pictureWidth = width - 24
  const pictureHeight = Math.min(Math.round(pictureWidth / ratio), Math.round(viewport.height * 0.5))
  const [height, setHeight] = useState(pictureHeight + 120)
  const measure = useRef<HTMLDivElement | null>(null)
  useLayoutEffect(() => {
    if (measure.current) setHeight(measure.current.offsetHeight)
  }, [entry.key, preview])
  const top = Math.max(8, Math.min(anchor.top - 8, viewport.height - height - 8))
  const left = Math.min(anchor.right + 12, viewport.width - width - 8)
  const amber = entry.state === "failed" || entry.state === "stale"

  if (preview?.replace) return createPortal(preview.replace, document.body)

  const thumb = entry.thumb && "pageId" in entry.thumb ? entry.thumb : null
  return createPortal(
    <div
      ref={(node) => {
        measure.current = node
        cardRef.current = node
      }}
      role="group"
      aria-label={stateWord ? `${entry.title} · ${stateWord}` : entry.title}
      onPointerEnter={onPointerEnter}
      onPointerLeave={onPointerLeave}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault()
          event.stopPropagation()
          onClose()
        }
      }}
      className={cn(
        "fixed z-50 flex flex-col gap-2.5 rounded-xl bg-card p-3 shadow-[0_18px_48px_-18px_rgba(15,23,42,0.45)] ring-1 ring-border dark:shadow-[0_18px_48px_-14px_rgba(0,0,0,0.75)] dark:ring-white/10",
        leaving
          ? "translate-y-1 opacity-0 transition-[opacity,translate] duration-[140ms] ease-in motion-reduce:translate-y-0"
          : "translate-y-0 opacity-100 transition-[opacity,translate] duration-[140ms] ease-out starting:translate-y-1 starting:opacity-0 motion-reduce:starting:translate-y-0",
      )}
      style={{ top, left, width }}
    >
      {preview?.picture ?? (
        thumb && (
          <PageThumb
            label={label}
            pageId={thumb.pageId}
            sectionIndex={thumb.sectionIndex}
            cacheKey={typeof thumb.cacheKey === "number" ? thumb.cacheKey : null}
            layered={thumb.layered}
            fit="contain"
            viewport="desktop"
            shotWidth={shotWidthFor(pictureWidth)}
            className="w-full rounded-lg bg-white"
            style={{ height: pictureHeight }}
          />
        )
      )}
      <p className="flex items-baseline gap-1.5 text-[13px] font-semibold text-foreground">
        <span className={RAIL_INK}>{entry.title}</span>
        {stateWord && (
          <>
            <span aria-hidden className="text-muted-foreground">·</span>
            <span className={cn(amber ? AMBER_TEXT : "text-muted-foreground")}>{stateWord}</span>
          </>
        )}
        {entry.countLabel && <span className="ml-auto font-mono text-[11px] font-normal text-muted-foreground">{entry.countLabel}</span>}
      </p>
      {entry.text && <p className="line-clamp-4 text-[12px] leading-relaxed text-muted-foreground">{entry.text}</p>}
      {preview?.actions && preview.actions.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {preview.actions.slice(0, 2).map((action) => (
            <button
              key={action.key}
              type="button"
              disabled={action.disabled}
              onClick={action.onClick}
              className="inline-flex h-7 items-center gap-1.5 rounded-md border bg-card px-2.5 text-[12px] font-semibold text-foreground transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:opacity-50"
            >
              <action.icon aria-hidden className="size-3.5" />
              {action.label}
            </button>
          ))}
        </div>
      )}
    </div>,
    document.body,
  )
}
