import { useContext, useLayoutEffect, useRef, useState, type CSSProperties } from "react"
import { useLingui } from "@lingui/react/macro"
import { STAGES } from "@/components/pipeline/stage-config"
import { cn } from "@/lib/utils"
import { DOCK_ZONE } from "./geometry"
import { ART, PICTURE_CARDS, pictureArtSrc, pictureSize } from "./pictureFacts"
import { KeptImage } from "@/components/app/ui/KeptImage"
import { NrOutcomeContext } from "./outcomeModel"

/**
 * The not-run picture side (Figma "Not-run · build spec"): one picture of what the step makes on a
 * card tinted with the stage colour, the headline and one line under it, centred above the dock zone.
 * The picture is decorative; the headline and line are the screen's summary. After a run that found nothing,
 * the words tell that result instead ("Result · 0 pages", what happened, what to change) and the picture fades.
 */
export function PictureCard({ slug, width, height }: { slug: string; width: number; height: number }) {
  const { i18n } = useLingui()
  const facts = PICTURE_CARDS[slug]
  const wordsRef = useRef<HTMLDivElement>(null)
  const [wordsH, setWordsH] = useState(102)
  const { outcome } = useContext(NrOutcomeContext)
  const zero = outcome?.kind === "nothing" ? (outcome.canvas?.zero ?? null) : null
  // The words' height is measured before paint (and again when they rewrap), so the picture never jumps.
  useLayoutEffect(() => {
    const el = wordsRef.current
    if (!el) return
    const update = () => setWordsH(el.offsetHeight)
    update()
    const observer = new ResizeObserver(update)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  if (!facts) return null
  const art = pictureSize(width, height, wordsH, DOCK_ZONE)
  // Dark mode has no -50 tints: the stage colour at 12% over the card.
  const hex = STAGES.find((stage) => stage.slug === slug)?.hex ?? "#4b5563"
  // eslint-disable-next-line lingui/no-unlocalized-strings -- CSS value, not UI text
  const tintStyle = { "--pc-dark": `color-mix(in oklab, ${hex} 12%, var(--card))` } as CSSProperties
  return (
    <div className="absolute inset-x-0 top-0 flex flex-col items-center justify-center px-6" style={{ bottom: DOCK_ZONE, paddingTop: ART.top }}>
      <div className="flex w-full max-w-[760px] flex-col items-center" style={{ gap: ART.gap }}>
        <div
          aria-hidden
          className={cn("shrink-0 rounded-[32px] transition-opacity duration-200 ease-out motion-reduce:transition-none dark:bg-(--pc-dark)", facts.tint, zero && "opacity-45 grayscale")}
          style={{ ...tintStyle, padding: `${ART.padY}px ${ART.padX}px` }}
        >
          {/* Kept decoded (the loader starts it, `NotRunSkeleton`): the picture is there in the card's first frame
              instead of the tinted card showing empty while it loads again. */}
          <KeptImage src={pictureArtSrc(slug) ?? ""} alt="" className="block object-contain" style={{ width: art.w, height: art.h }} />
        </div>
        <div ref={wordsRef} className="flex flex-col items-center gap-3 text-center">
          {zero && (
            <span className="inline-flex h-7 items-center rounded-full bg-foreground/85 px-3 text-[13px] font-semibold text-background">{zero.tag}</span>
          )}
          <h2 className="max-w-[720px] text-[30px] leading-[38px] font-semibold tracking-tight text-balance text-foreground min-[2400px]:text-[34px] min-[2400px]:leading-[42px]">
            {zero && outcome?.canvas ? outcome.canvas.headline : i18n._(facts.headline)}
          </h2>
          <p className="max-w-[560px] text-[17px] leading-[26px] text-pretty text-muted-foreground min-[2400px]:text-[19px] min-[2400px]:leading-[30px]">
            {zero ? zero.body : i18n._(facts.line)}
          </p>
        </div>
      </div>
    </div>
  )
}
