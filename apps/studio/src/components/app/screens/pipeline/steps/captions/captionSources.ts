import type { CaptionEntry } from "@/components/pipeline/stages/captions/lib/types"

export function sameCaption(a: CaptionEntry, b: CaptionEntry): boolean {
  return a.caption === b.caption && (a.decorative === true) === (b.decorative === true)
}

/**
 * The sources to save: an entry equal to the saved copy keeps the saved copy (a change made and then taken
 * back is not an edit); any other entry keeps the source it carries. Edits set "manual" themselves
 * (`setCaption`, `setDecorative`); Undo puts back the entry from before, with its own source, so an AI text
 * restored by Undo is not marked "Edited by you". An entry with no source counts as an edit. A changed entry always
 * says whether it is decorative: the server keeps the old answer when it is left out, so Undo would not take.
 */
export function stampSources(next: readonly CaptionEntry[], server: readonly CaptionEntry[]): CaptionEntry[] {
  const before = new Map(server.map((entry) => [entry.imageId, entry]))
  return next.map((entry) => {
    const original = before.get(entry.imageId)
    if (original && sameCaption(original, entry)) return original
    return { ...entry, source: entry.source ?? "manual", decorative: entry.decorative === true }
  })
}
