import type { Storage } from "@adt/storage"

/** First-observed raw metadata shared by narrow evidence collection and the
 * mode-specific executable projection. No reads at construction, no policy,
 * and no authority: publication always validates against the original storage. */
export function createStoryboardSourceObservations(source: Storage) {
  const values = new Map<string, { value: unknown } | { error: unknown }>()
  let disposed = false
  const compacted = new Set<string>()
  let positionedScanClosed = false
  const hold = <T>(key: readonly unknown[], read: () => T): T => {
    if (disposed) throw new Error("Storyboard source observations have been released")
    const id = JSON.stringify(key)
    let observed = values.get(id)
    if (!observed) {
      try { observed = { value: structuredClone(read()) } }
      catch (error) { observed = { error } }
      values.set(id, observed)
    }
    if ("error" in observed) throw observed.error
    return structuredClone(observed.value) as T
  }
  return {
    storage(images: Pick<Storage, "getImageBase64" | "getPageImageBase64">): Storage {
      return { ...source, ...images,
        getLatestNodeData: (node, id) => {
          if (node === "positioned-text" && positionedScanClosed ||
              (node === "page-sectioning" || node === "image-filtering") && compacted.has(id)) {
            throw new Error("Storyboard source observations have been compacted")
          }
          return hold(["node", node, id], () => source.getLatestNodeData(node, id))
        },
        getPages: () => hold(["pages"], () => source.getPages()),
        getPageImages: (id, stored) => {
          if (compacted.has(id)) throw new Error("Storyboard source observations have been compacted")
          return hold(["images", id, !!stored], () => source.getPageImages(id, stored))
        },
        getImageDimensions: id => hold(["dimensions", id], () => source.getImageDimensions(id)),
      }
    },
    forgetPage(pageId: string) {
      compacted.add(pageId)
      for (const node of ["page-sectioning", "image-filtering"]) values.delete(JSON.stringify(["node", node, pageId]))
      for (const stored of [false, true]) values.delete(JSON.stringify(["images", pageId, stored]))
    },
    /** The reflowable typography fallback consumes positioned rows once into
     * the held shared typography. They are not later page execution inputs. */
    finishTypographyScan() {
      positionedScanClosed = true
      for (const key of values.keys()) if (JSON.parse(key)[0] === "node" && JSON.parse(key)[1] === "positioned-text") values.delete(key)
    },
    dispose() { disposed = true; values.clear(); compacted.clear() },
  }
}
