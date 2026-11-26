import type { CSSProperties } from "react"
import { LandingCanvasFrame } from "../book-canvas/LandingCanvasFrame"
import { BookMap } from "./BookMap"
import { FillInBoard } from "./FillIn"
import type { NrStageModel } from "./model"
import { Spotlight } from "./Spotlight"
import { useOutcomeModel } from "./outcomeModel"
import { useCanvasSize } from "./useFitGrid"

export type NrConcept = "a" | "b" | "fill"

/**
 * A stage's not-run canvas in one of the two concepts (lab `nrcanvas`): A "Spotlight" or B "Book map".
 * The canvas is a size container (`@container/nr`); nothing is drawn until its size is measured (before
 * the first paint), and every box derives from that size, so nothing jumps while data arrives.
 * The concept is decorative for screen readers; the headline and sub-line are read once as the summary.
 */
export function NrCanvas<T extends { key: string }>({ model: raw, concept }: { model: NrStageModel<T>; concept: NrConcept }) {
  const model = useOutcomeModel(raw)
  if (concept === "fill") return <FillInBoard model={model} />
  return <ConceptCanvas model={model} concept={concept} />
}

function ConceptCanvas<T extends { key: string }>({ model, concept }: { model: NrStageModel<T>; concept: "a" | "b" }) {
  const { ref, width, height, dpr } = useCanvasSize<HTMLDivElement>()
  const ready = width > 0 && height > 0
  return (
    <LandingCanvasFrame
      fill
      summary={model.status === "loading" || model.status === "empty" ? undefined : (model.live?.headline ?? model.headline)}
      note={model.status === "ready" ? (model.live ? model.live.sub : model.sub) : undefined}
    >
      <div
        ref={ref}
        className="nr-root @container/nr absolute inset-0 [container-type:size]"
        style={{ "--nr-hex": model.hex } as CSSProperties}
      >
        {ready && (concept === "a" ? <Spotlight model={model} width={width} height={height} dpr={dpr} /> : <BookMap model={model} width={width} height={height} dpr={dpr} />)}
      </div>
    </LandingCanvasFrame>
  )
}
