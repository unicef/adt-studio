import { Trans } from "@lingui/react/macro"
import { initialOf } from "@/components/publication-feedback/lib/initial"
import { isPlacedPin, type PagePin } from "@/components/app/screens/pipeline/canvas/comments/PageComments"
import { cn } from "@/lib/utils"

export function AuthorDot({ name, color }: { name: string; color: string }) {
  return (
    <span aria-hidden style={{ backgroundColor: color }} className="grid size-7 shrink-0 place-items-center rounded-full text-[12px] font-semibold text-white">
      {initialOf(name)}
    </span>
  )
}

/** What a comment is on, in develop's words. */
export function PinPlace({ pin, className }: { pin: PagePin; className?: string }) {
  if (!isPlacedPin(pin) && pin.reason === "measuring")
    return <span aria-hidden className="my-0.5 block h-3.5 w-3/4 rounded bg-muted motion-safe:animate-pulse" />
  return (
    <span className={cn("text-[12.5px] text-muted-foreground", className)}>
      <PlaceWords pin={pin} />
    </span>
  )
}

function PlaceWords({ pin }: { pin: PagePin }) {
  if (isPlacedPin(pin)) {
    if (pin.picture)
      return pin.quote ? (
        <Trans>
          On the picture: <span>{pin.quote}</span>
        </Trans>
      ) : (
        <Trans>On a picture</Trans>
      )
    return pin.quote ? (
      <Trans>
        On “<span>{pin.quote}</span>”
      </Trans>
    ) : (
      <Trans>On the marked spot</Trans>
    )
  }
  if (pin.reason === "page-level") return <Trans>On the page as a whole</Trans>
  if (pin.reason === "notShown") return <Trans>Its place can't be shown on this section right now.</Trans>
  if (pin.stale) return <Trans>This spot has changed since version {pin.thread.version}, so it can't be pinned.</Trans>
  return <Trans>What this comment was on isn't on the page any more.</Trans>
}
