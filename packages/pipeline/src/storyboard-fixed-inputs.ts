import type { Storage } from "@adt/storage"
import { PositionedTextOutput } from "@adt/types"

/** First observed fixed source values shared by recipe capture and rendering.
 * Output writes and live asset validation still use the publication storage.
 * Merely creating the holder performs no reads. */
export function createStoryboardFixedInputs(source: Storage, pageIds: readonly string[]) {
  const scope = new Set(pageIds)
  const values = new Map<string, { value: unknown } | { error: unknown }>()
  let disposed = false
  let referenceWidth: number | undefined
  const held = <T>(key: string, read: () => T): T => {
    if (disposed) throw new Error("Fixed Storyboard inputs have been released")
    let entry = values.get(key)
    if (!entry) {
      try { entry = { value: structuredClone(read()) } }
      catch (error) { entry = { error } }
      values.set(key, entry)
    }
    if ("error" in entry) throw entry.error
    return structuredClone(entry.value) as T
  }
  return {
    /** The recipe and renderer use one held active-window geometry basis. */
    referenceWidth(): number {
      if (disposed) throw new Error("Fixed Storyboard inputs have been released")
      if (referenceWidth !== undefined) return referenceWidth
      let width = 0
      for (const id of scope) {
        let row
        try { row = held(JSON.stringify(["positioned-text", id]), () => source.getLatestNodeData("positioned-text", id)) }
        catch (error) { if (!(error instanceof SyntaxError)) throw error; continue }
        const parsed = PositionedTextOutput.safeParse(row?.data)
        if (parsed.success && Number.isFinite(parsed.data.pageWidth) && Number.isFinite(parsed.data.pageHeight)
          && Math.round(parsed.data.pageWidth) > 0 && Math.round(parsed.data.pageHeight) > 0) {
          width = Math.max(width, Math.round(parsed.data.pageWidth))
        }
      }
      return referenceWidth = width
    },
    storage(actual: Storage): Storage {
      return { ...actual,
        getPages: () => held("pages", () => source.getPages().filter(page => scope.has(page.pageId))),
        getLatestNodeData: (node, id) => {
          if (node !== "positioned-text" && node !== "image-filtering") return actual.getLatestNodeData(node, id)
          if (!scope.has(id)) throw new Error("Fixed Storyboard input is outside the admitted window")
          return held(JSON.stringify([node, id]), () => source.getLatestNodeData(node, id))
        },
      }
    },
    dispose() { disposed = true; values.clear() },
  }
}
