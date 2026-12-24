import { useId, useState } from "react"
import { useLingui } from "@lingui/react/macro"
import { ChevronDown, Crop, EyeOff, Loader2, RotateCcw, Scissors } from "lucide-react"
import { FOCUS_RING_CLASSES } from "@/components/ui/segmented-control"
import { cn } from "@/lib/utils"
import { humanReason } from "../../page-detail/humanReason"
import { reasonLabel } from "../../prune-review/ReasonChip"
import type { PageDetailData, PageImageEntry } from "../../page-detail/usePageDetailData"
import { Button } from "@/components/ui/button"
import { Collapsible } from "@/components/ui/collapsible"
import { MoreMenu } from "./Decide"
import type { OtherLeftOut, PageCheck } from "../usePageCheck"
import type { Width } from "../types"
import { NUM_BLUE, NUM_GREY, SECTION_LABEL, SmallThumb } from "./CheckCards"

/** Quiet row actions: muted until hovered. */
const GHOST = "font-semibold text-muted-foreground hover:bg-muted hover:text-foreground"
const ROW_ACTIVE = "bg-[color-mix(in_srgb,var(--chrome-hex)_9%,transparent)]"

/** Recrop and Split into parts, for a kept picture or a left-out one, and which picture is being split now. */
function usePictureTools(data: PageDetailData) {
  const { t } = useLingui()
  const blocked = data.storyboardRunning
  const { segment } = data.images
  return {
    recrop: (imageId: string) => ({ label: t`Recrop`, icon: <Crop className="size-3.5" aria-hidden />, onClick: () => data.images.openCrop(imageId), disabled: blocked }),
    split: (imageId: string) => ({ label: t`Split into parts`, icon: <Scissors className="size-3.5" aria-hidden />, onClick: () => segment.mutate(imageId), disabled: blocked || segment.isPending || !data.hasProvider }),
    splitting: (imageId: string) => segment.isPending && segment.variables === imageId,
  }
}

/** The small line under a picture's name: its size and ID, or that it is being split. */
function PictureLine({ entry, splitting }: { entry: PageImageEntry; splitting: boolean }) {
  const { t } = useLingui()
  if (splitting)
    return (
      <small role="status" className="flex items-center gap-1 text-[11px] text-foreground">
        <Loader2 aria-hidden className="size-3 animate-spin motion-reduce:animate-none" />
        {t`Splitting…`}
      </small>
    )
  const size = entry.width && entry.height ? `${entry.width} × ${entry.height}` : null
  return (
    <small className="block font-mono text-[11px] text-muted-foreground tabular-nums">
      {size && <span className="block truncate">{size}</span>}
      <span className="block truncate" title={entry.imageId}>
        {entry.imageId}
      </span>
    </small>
  )
}

/** Kept · n — 44 px rows with Recrop and Leave out on the row (design §3, 2.4). */
export function KeptList({
  label,
  data,
  check,
  width,
  activeId,
  setHoverId,
  large = false,
}: {
  label: string
  data: PageDetailData
  check: PageCheck
  width: Width
  activeId: string | null
  setHoverId: (id: string | null) => void
  /** 1920+ with nothing to check: larger pictures, so the column shows what the page keeps (EP09). */
  large?: boolean
}) {
  const { t } = useLingui()
  const blocked = data.storyboardRunning
  const tools = usePictureTools(data)
  const compact = width === "compact"
  const roomy = width === "wide" || width === "huge"
  return (
    <section className="flex shrink-0 flex-col gap-1" aria-label={t`Kept pictures`}>
      <h3 className={cn(SECTION_LABEL, "flex h-6 items-center")}>{t`Kept · ${check.kept.length}`}</h3>
      {check.kept.length === 0 ? (
        <p className="text-[12px] text-muted-foreground">{t`Nothing from this page is used as a picture.`}</p>
      ) : (
        check.kept.map((entry: PageImageEntry) => (
          <div
            key={entry.imageId}
            className={cn("flex items-center gap-2.5 rounded-lg pr-1 pl-1 transition-colors", large ? "h-[104px]" : "h-[52px]", activeId === entry.imageId && ROW_ACTIVE)}
            onMouseEnter={() => setHoverId(entry.imageId)}
            onMouseLeave={() => setHoverId(null)}
            data-kept-row={entry.number}
          >
            <SmallThumb label={label} imageId={entry.imageId} className={large ? "size-24" : "size-11"} />
            <span className={NUM_BLUE}>{entry.number}</span>
            <span className="min-w-0 flex-1 leading-4">
              <b className="block truncate text-[12.5px] font-semibold">{t`Picture ${entry.number}`}</b>
              <PictureLine entry={entry} splitting={tools.splitting(entry.imageId)} />
            </span>
            {!compact && (
              <Button
                variant="ghost"
                size={roomy ? "xs" : "icon-xs"}
                onClick={() => data.images.openCrop(entry.imageId)}
                disabled={blocked}
                title={t`Recrop`}
                aria-label={roomy ? undefined : t`Recrop picture ${entry.number}`}
                className={GHOST}
              >
                <Crop aria-hidden />
                {roomy && t`Recrop`}
              </Button>
            )}
            <Button variant="ghost" size="xs" onClick={() => check.leaveOutKept(entry)} disabled={blocked} className={GHOST} data-kept-leave-out>
              <EyeOff aria-hidden />
              {t`Leave out`}
            </Button>
            <MoreMenu
              size="sm"
              label={t`More for picture ${entry.number}`}
              items={[
                ...(compact ? [tools.recrop(entry.imageId)] : []),
                tools.split(entry.imageId),
              ]}
            />
          </div>
        ))
      )}
    </section>
  )
}

export function useOtherReason() {
  const { i18n } = useLingui()
  return (other: OtherLeftOut) => {
    const reason = other.item?.reason ?? humanReason(other.entry.reason)
    return { label: reasonLabel((descriptor) => i18n._(descriptor), reason), explain: reason.explain ? i18n._(reason.explain) : undefined }
  }
}

/**
 * Left out, looks right · n — one 44 px line with up to 4 thumbnails; opens to 40 px rows with Keep on hover. At 1920+
 * with nothing to check it starts open (larger rows at 3840), so the column shows what the page left out (EP09).
 */
export function OthersFold({
  label,
  data,
  check,
  activeId,
  setHoverId,
  defaultOpen = false,
  large = false,
}: {
  label: string
  data: PageDetailData
  check: PageCheck
  activeId: string | null
  setHoverId: (id: string | null) => void
  /** Starts open (1920+ with nothing to check, when the rows fit). */
  defaultOpen?: boolean
  /** 76 px rows (3840 with nothing to check). */
  large?: boolean
}) {
  const { t } = useLingui()
  const [open, setOpen] = useState<boolean | null>(null)
  const reasonOf = useOtherReason()
  const tools = usePictureTools(data)
  const bodyId = useId()
  if (check.others.length === 0) return null
  const isOpen = open ?? defaultOpen
  const expanded = isOpen || check.others.some((other) => other.entry.imageId === activeId)
  return (
    <section className="flex shrink-0 flex-col rounded-[10px] border" aria-label={t`Left out, looks right`}>
      <button type="button" aria-expanded={expanded} aria-controls={bodyId} onClick={() => setOpen(!isOpen)} className={cn("flex h-11 items-center gap-2 rounded-[10px] px-2.5 text-left transition-colors hover:bg-muted/50", FOCUS_RING_CLASSES, "focus-visible:ring-offset-0")}>
        <span className={cn(SECTION_LABEL, "min-w-0 flex-1 truncate")}>{t`Left out, looks right · ${check.others.length}`}</span>
        {check.others.slice(0, 4).map((other, index) => (
          <SmallThumb key={other.entry.imageId} label={label} imageId={other.entry.imageId} className={cn("h-6 w-8 border", index === 3 && "max-[1799px]:hidden")} />
        ))}
        <ChevronDown className={cn("size-4 shrink-0 text-muted-foreground transition-transform duration-200 ease-out motion-reduce:transition-none", expanded && "rotate-180")} aria-hidden />
      </button>
      <Collapsible shown={expanded} id={bodyId} className="duration-200">
        <div className="flex flex-col border-t px-1.5 py-1">
          {check.others.map((other) => {
            const reason = reasonOf(other)
            return (
              <div
                key={other.entry.imageId}
                className={cn("group flex items-center gap-2.5 rounded-md px-1", large ? "h-[76px]" : "h-11", activeId === other.entry.imageId && ROW_ACTIVE)}
                onMouseEnter={() => setHoverId(other.entry.imageId)}
                onMouseLeave={() => setHoverId(null)}
              >
                <SmallThumb label={label} imageId={other.entry.imageId} className={large ? "h-16 w-[88px]" : "h-8 w-11"} />
                <span className={NUM_GREY}>{other.entry.number}</span>
                <span className="min-w-0 flex-1 leading-4">
                  <b className="block truncate text-[12px] font-semibold" title={reason.explain}>
                    {reason.label}
                  </b>
                  <PictureLine entry={other.entry} splitting={tools.splitting(other.entry.imageId)} />
                </span>
                <Button
                  variant="ghost"
                  size="xs"
                  onClick={() => check.keepOther(other)}
                  disabled={check.blocked}
                  className={cn(GHOST, "opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 focus-visible:opacity-100")}
                >
                  <RotateCcw aria-hidden />
                  {t`Keep`}
                </Button>
                <MoreMenu size="sm" label={t`More for picture ${other.entry.number}`} items={[tools.recrop(other.entry.imageId), tools.split(other.entry.imageId)]} />
              </div>
            )
          })}
        </div>
      </Collapsible>
    </section>
  )
}
