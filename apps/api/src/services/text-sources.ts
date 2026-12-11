/** Who wrote a text: the model, or a person in Studio ("Edited by you"). Missing means the model. */
export type TextSource = "ai" | "manual"

/**
 * The sources to store with a saved list of texts. A text equal to the stored one keeps the stored source (a
 * change made and taken back is not an edit). A changed text keeps the source the client sent: Studio marks
 * its own edits "manual", and Undo sends back the earlier entry with its own source, so restoring the model's
 * text is not marked as an edit. A changed text with no source counts as a person's edit. A rerun stores
 * fresh entries with no source, which clears the mark.
 */
export function stampTextSources<T extends { text: string; source?: TextSource }>(
  next: readonly T[],
  previous: readonly T[] | null | undefined,
  keyOf: (entry: T) => string,
): T[] {
  const before = new Map((previous ?? []).map((entry) => [keyOf(entry), entry]))
  return next.map((entry) => {
    const stored = before.get(keyOf(entry))
    if (stored && stored.text === entry.text) {
      if (stored.source === entry.source) return entry
      const { source: _drop, ...rest } = entry
      return (stored.source ? { ...rest, source: stored.source } : rest) as T
    }
    return entry.source ? entry : { ...entry, source: "manual" }
  })
}
