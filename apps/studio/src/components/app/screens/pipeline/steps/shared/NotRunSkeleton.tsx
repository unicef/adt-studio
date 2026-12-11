import { useEffect, type CSSProperties } from "react"
import { useLingui } from "@lingui/react/macro"
import { cn } from "@/lib/utils"
import { LANDING_ASIDE, LANDING_ASIDE_BOTTOM, LANDING_CARD } from "../landing/StepLandingLayout"
import { SKELETON_BAR, SKELETON_LINE } from "./StepLoadingSkeleton"
import { useVariant } from "@/components/app/lab/variants"
import { poolThumbnail } from "../../shared/page-thumbnail/thumbnailPool"
import { pictureArtSrc } from "../landing/nr-canvas/pictureFacts"

/** Stages whose not-run canvas is a marked-up page (lab `nrart` showcase). */
const MARKUP_SLUGS = new Set(["extract", "sectioning"])
/** Stages with a hands-on toy (lab `nrart` hands), with the width / height of their resting page. */
const TOY_RATIOS: Record<string, number> = { extract: 0.75, storyboard: 1.55, glossary: 1.7, speech: 1.55 }

/**
 * The loader of a stage that never ran: the not-run frame itself (one card: settings column + picture
 * side) with bars, built on the same card, column width and footer heights as `StepLandingLayout`, so
 * the real screen replaces it without anything moving.
 */
export function NotRunSkeleton({ hex, announce = true, slug, canvas }: { hex?: string; announce?: boolean; slug?: string; canvas?: "grid" }) {
  const { t } = useLingui()
  const art = useVariant("nrart")
  const toyRatio = art === "hands" && slug ? TOY_RATIOS[slug] : undefined
  const markup = art !== "today" && art !== "card" && !toyRatio && !!slug && MARKUP_SLUGS.has(slug)
  // The landing's picture is a static file: load and decode it while this placeholder is up, so the landing shows it
  // in its first frame (`KeptImage` in `PictureCard`) instead of an empty tinted card.
  const artSrc = art === "card" && slug ? pictureArtSrc(slug) : null
  useEffect(() => {
    if (artSrc) poolThumbnail(new URL(artSrc, window.location.href).href)
  }, [artSrc])
  return (
    <div data-skeleton="not-run"
      role={announce ? "status" : undefined}
      aria-busy
      style={{ "--landing-aside": LANDING_ASIDE } as CSSProperties}
      data-landing-card=""
      className="relative h-full w-full overflow-hidden bg-muted"
    >
      {announce && <span className="sr-only">{t`Loading…`}</span>}
      <div aria-hidden className={LANDING_CARD}>
        <div className={cn("absolute inset-y-0 left-0 z-10 flex w-(--landing-aside) flex-col px-7 pt-7 motion-safe:animate-pulse min-[2400px]:px-9", LANDING_ASIDE_BOTTOM)}>
          <div className="relative flex shrink-0 flex-col gap-2 pr-11">
            <div className="flex items-center gap-3.5">
              <div className="size-11 rounded-xl opacity-60" style={{ background: hex ?? "var(--muted)" }} />
              <div className={`h-6 w-36 ${SKELETON_BAR}`} />
            </div>
            <div className="flex flex-col gap-2 py-1">
              <div className={`h-3 w-full ${SKELETON_LINE}`} />
              <div className={`h-3 w-3/5 ${SKELETON_LINE}`} />
            </div>
            <div className="absolute top-1.5 right-0 size-8 rounded-lg border" />
          </div>
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden pt-6">
            {[0, 1, 2].map((field) => (
              <div key={field} className="flex flex-col gap-2.5 border-b py-5 first:pt-0">
                <div className={`h-3 w-28 ${SKELETON_BAR}`} />
                <div className="h-10 rounded-lg bg-muted" />
                <div className={`h-2.5 w-2/3 ${SKELETON_LINE}`} />
              </div>
            ))}
          </div>
          <div className="shrink-0 border-t pt-4">
            <div className="flex h-[88px] flex-col items-center gap-2.5">
              <div className="h-11 w-full rounded-lg bg-muted min-[2400px]:h-12" />
              <div className={`h-2.5 w-1/2 ${SKELETON_LINE}`} />
            </div>
          </div>
        </div>
        <div className="absolute top-6 bottom-6 left-(--landing-aside) z-10 w-px bg-border" />
        <div className="absolute inset-y-0 right-0 left-(--landing-aside) overflow-hidden motion-safe:animate-pulse">
          {canvas === "grid" ? (
            // Picked chrome loader (Extract): the page grid the results open on, in the not-run card.
            <div className="grid grid-cols-3 content-start gap-4 px-7 pt-9 pb-[104px]">
              {Array.from({ length: 9 }, (_, index) => (
                <div key={index} className="flex flex-col overflow-hidden rounded-lg border bg-card">
                  <div className="aspect-[4/3] bg-muted" />
                  <div className="flex flex-col gap-2 border-t px-2 py-2.5">
                    <div className="flex justify-between">
                      <div className={`h-2 w-10 ${SKELETON_BAR}`} />
                      <div className={`h-2 w-6 ${SKELETON_LINE}`} />
                    </div>
                    <div className={`h-2 w-full ${SKELETON_LINE}`} />
                    <div className={`h-2 w-3/4 ${SKELETON_LINE}`} />
                  </div>
                </div>
              ))}
            </div>
          ) : art === "card" ? (
            // The picture card and its two lines of words (the picture itself is a static file).
            <div className="absolute inset-x-0 top-0 bottom-[104px] flex flex-col items-center justify-center gap-7 px-6 pt-6">
              <div className="aspect-[680/464] max-h-[calc(100%-130px)] w-full max-w-[680px] rounded-[32px] bg-foreground/[0.05]" />
              <div className="flex w-full flex-col items-center gap-3">
                <div className={`h-7 w-[min(560px,80%)] ${SKELETON_BAR}`} />
                <div className={`h-3.5 w-[min(460px,70%)] ${SKELETON_LINE}`} />
                <div className={`h-3.5 w-[min(380px,60%)] ${SKELETON_LINE}`} />
              </div>
            </div>
          ) : toyRatio ? (
            // The toy's page alone, with its one caption line under it (lab nrart hands).
            <div className="flex h-full flex-col items-center px-[clamp(16px,2.5vw,40px)] pt-[clamp(16px,2.5vw,40px)] pb-[104px]">
              <div className="flex min-h-0 w-full flex-1 items-center justify-center">
                <div className="max-h-[94%] max-w-[80%] rounded-[10px] bg-foreground/[0.07]" style={{ aspectRatio: toyRatio, height: "94%" }} />
              </div>
              <div className="flex h-[44px] shrink-0 items-center">
                <div className={`h-3 w-[min(420px,50vw)] ${SKELETON_LINE}`} />
              </div>
            </div>
          ) : markup ? (
            // The marked-up page alone (no headline, no strip): one page-shaped block with its notes beside it.
            <div className="flex h-full items-center justify-center gap-10 px-[clamp(16px,2.5vw,40px)] pt-[clamp(16px,2.5vw,40px)] pb-[104px]">
              <div className="aspect-[3/4] h-[94%] rounded-[2px] bg-foreground/[0.07] ring-1 ring-foreground/5" />
              <div className="flex w-[clamp(120px,14vw,200px)] flex-col gap-10">
                {[0, 1, 2].map((note) => (
                  <div key={note} className="flex flex-col gap-1.5">
                    <div className={`h-3 w-3/4 ${SKELETON_BAR}`} />
                    <div className={`h-2.5 w-1/2 ${SKELETON_LINE}`} />
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <div className="flex h-full flex-col gap-[clamp(14px,2.4vh,40px)] px-[clamp(24px,3vw,80px)] pt-[clamp(24px,3vh,64px)] pb-[104px]">
              <div className="flex flex-col gap-2">
                <div className={`h-6 w-3/5 ${SKELETON_BAR}`} />
                <div className={`h-3 w-2/5 ${SKELETON_LINE}`} />
              </div>
              <div className="grid min-h-0 flex-1 grid-cols-[1fr_clamp(36px,5vw,96px)_1fr]">
                <div className="rounded-2xl border bg-card" />
                <div />
                <div className="rounded-2xl border-2 border-dashed bg-card/60" />
              </div>
              <div className="flex h-[clamp(64px,11vh,112px)] gap-2.5">
                {Array.from({ length: 8 }, (_, index) => (
                  <div key={index} className="aspect-square h-full rounded-lg border bg-card" />
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
