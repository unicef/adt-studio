import { useEffect, useRef, type RefObject } from "react"
import type { AssistantId } from "@/hooks/use-assistant-prefs"
import { Face, LIVE, livePictures } from "./face"
import { stopAnimating } from "./loop"

/**
 * A character's live face, drawn into `svgRef` and rebuilt when `id` changes. Read it from the returned
 * ref in effects declared after this hook (they run after it).
 */
export function useFace(svgRef: RefObject<SVGSVGElement | null>, id: AssistantId): RefObject<Face | null> {
  const faceRef = useRef<Face | null>(null)
  useEffect(() => {
    const svg = svgRef.current
    if (!svg) return
    svg.replaceChildren()
    const face = new Face(svg, LIVE[id])
    faceRef.current = face
    return () => {
      stopAnimating(face)
      faceRef.current = null
    }
  }, [svgRef, id])
  return faceRef
}

/** The character's layers, filling their box: the faceless painting, the live face, and what sits in front of the face (Emo's fringe). */
export function BuddyLayers({ id, svgRef }: { id: AssistantId; svgRef: RefObject<SVGSVGElement | null> }) {
  const { face, front } = livePictures(id)
  return (
    <>
      <img src={face} alt="" draggable={false} className="absolute inset-0 size-full object-contain" />
      <svg ref={svgRef} className="absolute inset-0 size-full" />
      {front && <img src={front} alt="" draggable={false} className="absolute inset-0 size-full object-contain" />}
    </>
  )
}
