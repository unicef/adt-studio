import { memo } from "react"
import { AlignLeft, EyeOff, Image, TriangleAlert } from "lucide-react"
import { Trans, useLingui } from "@lingui/react/macro"
import { plural } from "@lingui/core/macro"
import { cn } from "@/lib/utils"
import { PageThumb } from "@/components/app/screens/pipeline/canvas/PageThumb"
import { PAGE_CARD_INTERACTIVE } from "../shared/pageCard"
import { isSharedPage } from "../shared/pageMotion"
import type { PipelinePage } from "@/components/app/screens/pipeline/shared/usePipelineState"
import { CARD_SELECTED, NeedsLookTag } from "../shared/oldgrid/NeedsLookTag"
import { useChangedSinceMount } from "../shared/oldgrid/useChangedSinceMount"
import { PictureCheckTag } from "./PictureCheckTag"
import type { PictureCheck } from "./usePictureCheck"
import { usePageWords } from "../shared/list/pageWords"

const CARD_FOCUS = cn(
  "has-[[data-card-open]:focus-visible]:border-[var(--chrome-hex)]",
  "has-[[data-card-open]:focus-visible]:shadow-[0_0_0_1px_var(--chrome-hex),0_0_0_4px_color-mix(in_srgb,var(--chrome-hex)_25%,transparent)]",
)

export const ExtractPageCard = memo(function ExtractPageCard({
  label,
  page,
  onOpen,
  aspect = 3 / 4,
  fit = "cover",
  needsLook: due = false,
  pictureCheck = null,
  selected = false,
}: {
  label: string
  page: PipelinePage
  onOpen: (pageId: string) => void
  aspect?: number
  fit?: "cover" | "contain"
  needsLook?: boolean
  /** The run's check of the pictures; a page with none shows nothing. */
  pictureCheck?: PictureCheck | null
  selected?: boolean
}) {
  const { t } = useLingui()
  const pageWords = usePageWords()
  const where = pageWords.pageInText(page)
  // The same counts as the status line: pictures kept, and left out (OG09).
  const kept = page.keptImageCount ?? page.imageCount
  const leftOut = page.filteredImageCount ?? 0
  // While the pictures are checked, whether the page needs a look is not decided yet.
  const needsLook = due && pictureCheck !== "checking"
  // A tag the card opens with is there in its first frame; only one that appears later fades in.
  const tagAppeared = useChangedSinceMount(needsLook)
  return (
    <div data-page-card={page.pageId} className={cn("relative flex w-full flex-col overflow-hidden rounded-xl border bg-card text-left", PAGE_CARD_INTERACTIVE, CARD_FOCUS, selected && CARD_SELECTED)}>
      {/* The picture the page view grows out of (and back into). */}
      <div data-page-shot={page.pageId} data-shared-shot={isSharedPage(page.pageId) || undefined} className="relative overflow-hidden border-b">
        <PageThumb
          label={label}
          pageId={page.pageId}
          sectionIndex={null}
          className="w-full rounded-none border-0"
          style={{ aspectRatio: aspect }}
          fit={fit}
        />
        {needsLook ? <NeedsLookTag animate={tagAppeared} /> : pictureCheck && kept + leftOut > 0 && <PictureCheckTag key={pictureCheck} check={pictureCheck} />}
      </div>
      <div className="flex flex-col gap-0.5 px-2.5 py-2">
        <div className="flex h-[18px] items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => onOpen(page.pageId)}
            data-card-open
            aria-current={selected || undefined}
            aria-label={needsLook ? t`Open ${where}, needs a look` : t`Open ${where}`}
            className="cursor-pointer text-[12px] font-medium outline-none after:absolute after:inset-0 after:rounded-xl after:content-['']"
          >
            {pageWords.page(page)}
          </button>
          <div className="flex items-center gap-2">
            {page.extractionWarning && (
              <span
                role="img"
                aria-label={t`No embedded text layer — text was recovered from the page image`}
                title={t`No embedded text layer — text was recovered from the page image`}
                className="relative z-10 flex items-center text-amber-600 dark:text-amber-400"
              >
                <TriangleAlert className="size-2.5" aria-hidden="true" />
              </span>
            )}
            {page.wordCount > 0 && (
              <span className="flex items-center gap-0.5 font-mono text-[10px] tabular-nums text-muted-foreground">
                <AlignLeft className="size-2.5" />
                {page.wordCount}
              </span>
            )}
            {kept > 0 && (
              <span title={t`${plural(kept, { one: "# picture kept", other: "# pictures kept" })}`} className="flex items-center gap-0.5 font-mono text-[10px] tabular-nums text-muted-foreground">
                <Image className="size-2.5" aria-hidden />
                {kept}
              </span>
            )}
            {leftOut > 0 && (
              <span title={t`${plural(leftOut, { one: "# picture left out", other: "# pictures left out" })}`} className="flex items-center gap-0.5 font-mono text-[10px] tabular-nums text-muted-foreground">
                <EyeOff className="size-2.5" aria-hidden />
                {leftOut}
              </span>
            )}
          </div>
        </div>
        <p className="line-clamp-2 min-h-[2lh] text-[11px] leading-relaxed text-muted-foreground">
          {page.textPreview?.replace(/\n/g, " ") || t`No text extracted`}
        </p>
      </div>
    </div>
  )
})
