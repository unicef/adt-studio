import type { BookSummary } from "@/api/client"
import { isImportedAdtStageAvailable } from "@/components/pipeline/stage-config"
import type { DockSlug } from "./plugins"

/** A book made from an exported ADT already has what this step would make (its pages come from the imported HTML). */
export function isStageNotNeeded(book: Pick<BookSummary, "workingSource"> | undefined, slug: DockSlug): boolean {
  return book?.workingSource === "imported-adt" && !isImportedAdtStageAvailable(slug)
}
