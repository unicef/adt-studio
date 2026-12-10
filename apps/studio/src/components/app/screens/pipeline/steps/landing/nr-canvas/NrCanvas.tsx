import { useContext, type CSSProperties } from "react"
import { useLingui } from "@lingui/react/macro"
import { LandingCanvasFrame } from "../book-canvas/LandingCanvasFrame"
import type { NrStageModel } from "./model"
import { Spotlight } from "./Spotlight"
import { Showcase } from "./Showcase"
import { ToyStage } from "./Toy"
import { PictureCard } from "./PictureCard"
import { PICTURE_CARDS } from "./pictureFacts"
import { useLandingStage } from "../landingStage"
import { useVariant } from "@/components/app/lab/variants"
import { NrOutcomeContext, useOutcomeModel } from "./outcomeModel"
import { useCanvasSize } from "./useFitGrid"

/** The not-run canvas concept: only A "Spotlight" remains. */
export type NrConcept = "a"

/**
 * A stage's not-run canvas, the "Spotlight".
 * The canvas is a size container (`@container/nr`); nothing is drawn until its size is measured (before
 * the first paint), and every box derives from that size, so nothing jumps while data arrives.
 * The concept is decorative for screen readers; the headline and sub-line are read once as the summary.
 */
export function NrCanvas<T extends { key: string }>({ model: raw }: { model: NrStageModel<T>; concept: NrConcept }) {
  const model = useOutcomeModel(raw)
  const { i18n } = useLingui()
  const { ref, width, height, dpr } = useCanvasSize<HTMLDivElement>()
  const ready = width > 0 && height > 0
  const art = useVariant("nrart")
  const slug = useLandingStage()
  // The build spec: one picture of what the step makes, before, during and after a run (the run itself
  // shows in the settings column's footer).
  const picture = art === "card" && !!slug && !!PICTURE_CARDS[slug]
  // Hands-on before a run; the showcase shows the run and its result.
  const toy = art === "hands" && !!model.toy && !model.live
  const showcase = art !== "today" && !!model.showcase
  // A run that found nothing: the picture card's words become that result, and so does the summary.
  const { outcome } = useContext(NrOutcomeContext)
  const zero = picture && outcome?.kind === "nothing" ? (outcome.canvas?.zero ?? null) : null
  return (
    <LandingCanvasFrame
      fill
      summary={zero && outcome?.canvas ? outcome.canvas.headline : picture && slug ? i18n._(PICTURE_CARDS[slug]!.headline) : model.status === "loading" || model.status === "empty" ? undefined : (model.live?.headline ?? model.headline)}
      note={zero ? zero.body : picture && slug ? i18n._(PICTURE_CARDS[slug]!.line) : model.status === "ready" ? (model.live ? model.live.sub : model.sub) : undefined}
    >
      <div
        ref={ref}
        className="nr-root @container/nr absolute inset-0 [container-type:size]"
        style={{ "--nr-hex": model.hex } as CSSProperties}
      >
        {ready && (picture && slug ? <PictureCard slug={slug} width={width} height={height} /> : toy ? <ToyStage model={model} width={width} height={height} dpr={dpr} /> : showcase ? <Showcase model={model} width={width} height={height} dpr={dpr} /> : <Spotlight model={model} width={width} height={height} dpr={dpr} />)}
      </div>
    </LandingCanvasFrame>
  )
}
