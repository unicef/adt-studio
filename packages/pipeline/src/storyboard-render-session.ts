import type { StoryboardAdmission } from "./storyboard-admission.js"
import { assertPreparedStoryboardPage, preparedStoryboardPageFailure, preparedStoryboardPageInput, releasePreparedStoryboardPageInput } from "./storyboard-context-preparation.js"
import type { prepareStoryboardPublication } from "./storyboard-protected-publication.js"
import type { RenderPageInput } from "./web-rendering.js"

type Publication = Awaited<ReturnType<typeof prepareStoryboardPublication>>

/** Internal reflowable payload lifetime. The operation owns the acquisition
 * callback; policy code receives only sources, never the execution controller.
 * Creating this holder performs no reads. Fixed inputs have a separate holder. */
export function createStoryboardRenderSession(admission: StoryboardAdmission,
  acquireStaticInput: (pageId: string) => RenderPageInput, readDesign?: () => RenderPageInput["design"]) {
  const held = new Map<string, { input: RenderPageInput } | { error: unknown }>()
  const compacted = new Set<string>()
  const preparedForExecution = new Set<string>()
  let publication: Publication | undefined
  let disposed = false
  const assertLive = () => {
    if (disposed) throw new Error("Storyboard render inputs have been released")
  }
  const holdPageInput = (pageId: string): RenderPageInput => {
    assertLive()
    if (compacted.has(pageId)) throw new Error("Current Storyboard page inputs cannot be reacquired")
    assertPreparedStoryboardPage(admission, pageId)
    let entry = held.get(pageId)
    if (!entry) {
      try {
        const prepared = preparedStoryboardPageInput(admission, pageId)
        const design = prepared && readDesign?.()
        const input = prepared ? { ...prepared, ...(design && { design }) } : acquireStaticInput(pageId)
        if (input && typeof (input as unknown as { then?: unknown }).then === "function") {
          void Promise.resolve(input).catch(() => undefined)
          throw new TypeError("Storyboard input acquisition must be synchronous")
        }
        if (input.pageId !== pageId) throw new Error("Storyboard input page does not match its admitted scope")
        entry = { input: structuredClone(input) }
      } catch (error) { entry = { error } }
      held.set(pageId, entry)
    }
    if ("error" in entry) throw entry.error
    return structuredClone(entry.input)
  }
  const discardCurrent = (pageId: string) => {
      try { assertPreparedStoryboardPage(admission, pageId) }
      catch (error) {
        // Exclusion grants no execution authority. Retain the scope check but
        // allow dropping a page whose recorded preparation failure was excluded.
        if (error !== preparedStoryboardPageFailure(admission, pageId)) throw error
      }
      held.delete(pageId)
      compacted.add(pageId)
  }

  return {
    sources: Object.freeze({ admission, holdPageInput }),
    /** Called by common wiring only after factory return and needs checks. */
    open(actual: Publication): void {
      assertLive()
      if (actual.admission !== admission || publication && publication !== actual) {
        throw new Error("Storyboard execution must use the original publication")
      }
      publication = actual
    },
    preparePage(pageId: string): RenderPageInput {
      assertLive()
      if (!publication) throw new Error("Storyboard execution started before admission completed")
      publication.assertPageAdmission([pageId])
      const input = holdPageInput(pageId)
      preparedForExecution.add(pageId)
      return input
    },
    /** Common wiring calls this only for a final false/current decision.
     * Compact image witnesses remain owned by the operation, outside this map. */
    forgetDecodedCurrent(pageId: string): void {
      assertLive()
      if (publication) throw new Error("Storyboard current-page decisions are already sealed")
      discardCurrent(pageId)
    },
    /** A targeted caller may discover currentness after factory return, but
     * can never discard an input already handed to executable rendering. */
    forgetUnexecutedCurrent(pageId: string): void {
      assertLive()
      if (preparedForExecution.has(pageId)) throw new Error("Storyboard page was already prepared for execution")
      discardCurrent(pageId)
    },
    dispose(): void {
      if (disposed) return
      disposed = true
      held.clear()
      for (const page of admission.snapshot.pages) releasePreparedStoryboardPageInput(admission, page.pageId)
      compacted.clear()
      preparedForExecution.clear()
      publication = undefined
    },
  }
}
