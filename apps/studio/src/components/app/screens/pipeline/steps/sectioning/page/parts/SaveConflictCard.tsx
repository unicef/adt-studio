import { useEffect, useRef } from "react"
import { DraftConflict } from "@/components/pipeline/components/DraftConflict"
import { showNearest } from "@/components/app/screens/pipeline/shared/showNearest"
import type { PartsPage } from "../usePartsPage"
import { focusWhenReady } from "../focusWhenReady"

const FIELDS = ["sections"]

/**
 * Someone else saved this page first (develop's save conflict), above the parts: the parts show the saved page until one
 * side is picked. A refused split or join changed nothing, so it only offers the saved page.
 */
export function SaveConflictCard({ data }: { data: PartsPage }) {
  const { conflict, structuralFailure: failure, saveError, saving } = data.edits
  const shown = !saving && (!!conflict || !!failure)
  const card = useRef<HTMLDivElement>(null)
  // The change may have been made far down the list.
  useEffect(() => {
    if (shown) showNearest(card.current)
  }, [shown])
  if (!shown) return null
  const focusParts = () => focusWhenReady(() => document.querySelector<HTMLElement>("[data-section-page] [data-kind-button]"))
  return (
    <div ref={card} className="shrink-0" data-save-conflict={failure ? "structure" : "fields"}>
      <DraftConflict
        column
        savesItself
        nothingKept={!!failure}
        error={saveError}
        paths={conflict || failure?.changed ? FIELDS : undefined}
        onResolve={(choice) => {
          if (failure) failure.loadLatest()
          else conflict?.resolve(choice)
          focusParts()
        }}
      />
    </div>
  )
}
