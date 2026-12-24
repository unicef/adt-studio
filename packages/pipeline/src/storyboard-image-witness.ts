import type { Storage } from "@adt/storage"
import type { StoryboardImageWitness } from "@adt/types"
import { inputSignature } from "./output-freshness.js"
import { SectioningSafetyError } from "./sectioning-errors.js"

/** First observation is shared by all pages of one operation. Required bytes or compact digests and
 * failures are held, so a later page never silently sees a different file. */
function heldImageReader(storage: Storage) {
  const values = new Map<string, {
    entry: StoryboardImageWitness[number]
    result: { value: string } | { error: unknown } | { compact: true }
  }>()
  let disposed = false
  const read = (kind: "image" | "page", id: string, retainBytes = true) => {
    if (disposed) throw new Error("Storyboard image inputs have been released")
    const key = JSON.stringify([kind, id])
    const previous = values.get(key)
    if (previous) return previous
    let result: { value: string } | { error: unknown } | { compact: true }
    let digest: string | null = null
    try {
      const value = kind === "image" ? storage.getImageBase64(id) : storage.getPageImageBase64(id)
      digest = inputSignature(value)
      result = retainBytes ? { value } : { compact: true }
    } catch (error) { result = { error } }
    const observed = { entry: Object.freeze({ kind, id, digest }), result }
    values.set(key, observed)
    return observed
  }
  return Object.assign(read, { dispose() { disposed = true; values.clear() } })
}

function scopedImageWitness(reader: ReturnType<typeof heldImageReader>) {
  const entries = new Map<string, StoryboardImageWitness[number]>()
  const observe = (kind: "image" | "page", id: string, retainBytes: boolean) => {
    const observed = reader(kind, id, retainBytes)
    // Record this page's consumption even when another page first read it.
    entries.set(JSON.stringify([kind, id]), observed.entry)
    if ("error" in observed.result) throw observed.result.error
    return observed
  }
  const read = (kind: "image" | "page", id: string) => {
    const observed = observe(kind, id, true)
    if (!("value" in observed.result)) throw new Error("Storyboard image was observed as a digest; its bytes cannot be reacquired")
    return observed.result.value
  }
  return {
    image: (id: string) => read("image", id),
    page: (id: string) => read("page", id),
    /** Fixed rendering and its recipe consume the same first digest only.
     * This never discards bytes already held by a byte-consuming reader. */
    digestImage: (id: string): string => observe("image", id, false).entry.digest!,
    snapshot: (): StoryboardImageWitness => Object.freeze([...entries.values()]),
  }
}

/** One page's consumed bytes; retained for existing standalone callers. */
export function createStoryboardImageWitness(storage: Storage) {
  return scopedImageWitness(heldImageReader(storage))
}

/** Operation-owned byte cache with independent per-page acceptance evidence.
 * Merely asking for a facade reads nothing. Preparation and execution must use
 * the same page facade; final guards use the original live storage. */
export function createStoryboardImageWitnesses(storage: Storage) {
  const reader = heldImageReader(storage)
  const makePage = () => {
    const witness = scopedImageWitness(reader)
    return Object.freeze({ ...witness, storage: {
      ...storage, getImageBase64: witness.image, getPageImageBase64: witness.page,
    } as Storage })
  }
  const pages = new Map<string, ReturnType<typeof makePage>>()
  let disposed = false
  return {
    forPage(pageId: string) {
      if (disposed) throw new Error("Storyboard image inputs have been released")
      let page = pages.get(pageId)
      if (!page) { page = makePage(); pages.set(pageId, page) }
      return page
    },
    dispose() { disposed = true; reader.dispose(); pages.clear() },
  }
}

/** Separate live physical-asset guard. The operation's original recipe and
 * prompt/resource handles remain unchanged, including after input release. */
export function assertStoryboardImageWitness(storage: Storage, witness: StoryboardImageWitness): void {
  for (const entry of witness) {
    let actual: string | null = null
    try {
      actual = inputSignature(entry.kind === "image" ? storage.getImageBase64(entry.id) : storage.getPageImageBase64(entry.id))
    } catch { /* A formerly consumed asset becoming unreadable must reject. */ }
    if (actual !== entry.digest) throw new SectioningSafetyError("STORYBOARD_INPUT_CHANGED",
      "Image inputs changed during rendering. Existing output is retained.")
  }
}
