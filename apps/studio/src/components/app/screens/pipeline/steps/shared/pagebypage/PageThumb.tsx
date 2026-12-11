import { useState, type CSSProperties } from "react"
import { getPageThumbnailUrl } from "@/api/client"
import { expectedRunRatio, isSpreadPageId } from "@/components/app/screens/pipeline/shared/usePageAspect"
import { cn } from "@/lib/utils"
import { KeptImage } from "@/components/app/ui/KeptImage"

/**
 * Thumbnail heights. The place the thumbnail sits in can set `--pt-h` to resize it (the folded rail's mini
 * pages, the page header that shrinks when it sticks), so one thumbnail node fits every place.
 */
const HEIGHT = {
  list: "h-[var(--pt-h,52px)]",
  header: "h-[var(--pt-h,28px)]",
} as const

type Size = keyof typeof HEIGHT

/**
 * A page's small thumbnail, in the book's page shape (a spread is twice as wide); a plain page drawing
 * when the page has no picture (or the thumbnail fails), so text-only pages never show a broken or blank
 * image. Decorative: the row or header names the page.
 */
export function PageThumb({ label, pageId, hasPicture, size = "list" }: { label: string; pageId: string; hasPicture: boolean; size?: Size }) {
  const [failed, setFailed] = useState(false)
  const ratio = expectedRunRatio(label, isSpreadPageId(pageId))
  if (!hasPicture || failed) return <PlainPage size={size} ratio={ratio} />
  // Kept decoded in the image pool, so a stage change back to this list draws it in its first frame.
  return (
    <KeptImage
      alt=""
      src={getPageThumbnailUrl(label, pageId, 160)}
      loading="lazy"
      onError={() => setFailed(true)}
      style={{ aspectRatio: ratio } as CSSProperties}
      className={cn(HEIGHT[size], "w-auto shrink-0 rounded-[3px] border bg-white object-cover")}
    />
  )
}

/** A white page with three grey text lines. */
export function PlainPage({ size = "list", ratio = 0.75, className }: { size?: Size; ratio?: number; className?: string }) {
  return (
    <span
      aria-hidden
      style={{ aspectRatio: ratio } as CSSProperties}
      className={cn(HEIGHT[size], "flex w-auto shrink-0 flex-col justify-center gap-[12%] rounded-[3px] border bg-white px-[12%] dark:bg-zinc-200", className)}
    >
      <span className="h-px w-full bg-zinc-300" />
      <span className="h-px w-full bg-zinc-300" />
      <span className="h-px w-2/3 bg-zinc-300" />
    </span>
  )
}
