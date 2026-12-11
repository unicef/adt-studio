import { useState } from "react"
import { getPageThumbnailUrl } from "@/api/client"
import { cn } from "@/lib/utils"

const SIZE = {
  list: "h-9 w-7",
  header: "h-7 w-[22px]",
} as const

/**
 * A page's small thumbnail; a plain page drawing when the page has no picture (or the thumbnail fails),
 * so text-only pages never show a broken or blank image. Decorative: the row or header names the page.
 */
export function PageThumb({ label, pageId, hasPicture, size = "list" }: { label: string; pageId: string; hasPicture: boolean; size?: keyof typeof SIZE }) {
  const [failed, setFailed] = useState(false)
  if (!hasPicture || failed) return <PlainPage size={size} />
  return (
    <img
      aria-hidden
      alt=""
      src={getPageThumbnailUrl(label, pageId, 96)}
      loading="lazy"
      draggable={false}
      onError={() => setFailed(true)}
      className={cn(SIZE[size], "shrink-0 rounded-[3px] border bg-white object-cover")}
    />
  )
}

/** A white page with three grey text lines. */
export function PlainPage({ size = "list", className }: { size?: keyof typeof SIZE; className?: string }) {
  return (
    <span aria-hidden className={cn(SIZE[size], "flex shrink-0 flex-col justify-center gap-[3px] rounded-[3px] border bg-white px-1 dark:bg-zinc-200", className)}>
      <span className="h-px w-full bg-zinc-300" />
      <span className="h-px w-full bg-zinc-300" />
      <span className="h-px w-2/3 bg-zinc-300" />
    </span>
  )
}
