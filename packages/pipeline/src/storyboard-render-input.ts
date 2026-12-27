import fs from "node:fs"
import path from "node:path"
import type { Storage } from "@adt/storage"
import { ImageClassificationOutput, PageSectioningOutput, PROJECT_IDENTITY_FILE, ProjectIdentity, type StoryboardRenderRequest } from "@adt/types"
import { assertReflowableSectioning } from "./render-sectioning.js"
import { SectioningSafetyError } from "./sectioning-errors.js"
import { collectReferencedImageIds, collectSourcePageImages, type RenderPageInput } from "./web-rendering.js"

/** SPEC-0002: an intentional ADT import has no source PDF, so its pages never
 * had a page image. That absence is represented as "" — the value an inactive
 * LLM page already carries and the prompt image tag omits — only when the
 * book's durable identity (bound into the Storyboard configuration receipt)
 * is `imported-adt` AND the page-image row itself does not exist. A present row
 * that fails to read, and any missing page image of another book, still fail. */
export function isImportedPageImageAbsent(storage: Storage, pageId: string): boolean {
  if (!storage.bookDir) return false
  const identityFile = path.join(storage.bookDir, PROJECT_IDENTITY_FILE)
  if (!fs.existsSync(identityFile)) return false
  if (ProjectIdentity.parse(JSON.parse(fs.readFileSync(identityFile, "utf8"))).sourceKind !== "imported-adt") return false
  return storage.getImageMeta(`${pageId}_page`) === null
}

/** Read the same initial inputs used by the existing executors. The modes
 * retain their existing differences: CLI requires image-filtering output,
 * stage permits its absence, and targeted editing includes all page images
 * and propagates missing referenced-image errors. No provider work or writes.
 * The caller owns source/output admission and must retain this input for
 * execution after using it to prepare dependency contexts. */
export function readStoryboardRenderPageInput(
  storage: Storage,
  label: string,
  request: Pick<StoryboardRenderRequest, "pageId" | "origin" | "sectionIds">,
  options: {
    mode: "stage" | "targeted" | "cli";
    /** Resolved once for the operation, never scanned again per page. */
    shared: Pick<RenderPageInput, "styleguide" | "bookFonts" | "typography" | "pageDirection">;
    signal?: AbortSignal;
  },
): RenderPageInput {
  const { pageId } = request
  options.signal?.throwIfAborted()
  let tree: ReturnType<Storage["getLatestNodeData"]> = null
  try { tree = storage.getLatestNodeData("page-sectioning", pageId) }
  catch (error) { if (!(error instanceof SyntaxError)) throw error }
  const parsed = PageSectioningOutput.safeParse(tree?.data)
  const missing = () => new SectioningSafetyError("STORYBOARD_PAGE_INPUT_MISSING", `${pageId}; Required page inputs are unavailable. Existing output is retained.`)
  if (!parsed.success) throw missing()
  const sectioning = parsed.data
  assertReflowableSectioning(sectioning)
  const requested = new Set(request.sectionIds)
  if (requested.size !== request.sectionIds.length ||
      (request.origin.scope === "section" && (requested.size === 0 || [...requested].some(id => !sectioning.sections.some(section => section.sectionId === id))))) {
    throw new SectioningSafetyError("STORYBOARD_INPUT_CHANGED", "The requested section scope changed.")
  }

  const pageImages = storage.getPageImages(pageId)
  const dimensions = new Map(pageImages.map(image => [image.imageId, { width: image.width, height: image.height }]))
  let imageIds: string[]
  if (options.mode === "targeted") imageIds = pageImages.map(image => image.imageId)
  else {
    let classification: ReturnType<Storage["getLatestNodeData"]> = null
    try { classification = storage.getLatestNodeData("image-filtering", pageId) }
    catch (error) { if (options.mode !== "cli" || !(error instanceof SyntaxError)) throw error }
    if (options.mode === "cli") {
      const parsedImages = ImageClassificationOutput.safeParse(classification?.data)
      if (!parsedImages.success) throw missing()
      imageIds = parsedImages.data.images.filter(image => !image.isPruned).map(image => image.imageId)
    } else imageIds = classification
      ? ((classification.data as ImageClassificationOutput | null) ?? { images: [] }).images.filter(image => !image.isPruned).map(image => image.imageId)
      : pageImages.map(image => image.imageId)
  }
  const images: RenderPageInput["images"] = new Map()
  for (const imageId of imageIds) {
    options.signal?.throwIfAborted()
    const size = dimensions.get(imageId) ?? storage.getImageDimensions(imageId)
    images.set(imageId, { base64: storage.getImageBase64(imageId), width: size?.width, height: size?.height })
  }
  for (const imageId of collectReferencedImageIds(sectioning.sections)) {
    if (images.has(imageId)) continue
    options.signal?.throwIfAborted()
    try {
      const size = storage.getImageDimensions(imageId)
      images.set(imageId, { base64: storage.getImageBase64(imageId), width: size?.width, height: size?.height })
    } catch (error) {
      options.signal?.throwIfAborted()
      if (options.mode === "targeted") {
        const unavailable = new SectioningSafetyError("STORYBOARD_PAGE_INPUT_MISSING", `${pageId}; A referenced image is unavailable. Existing output is retained.`)
        Object.defineProperty(unavailable, "cause", { value: error })
        throw unavailable
      }
      // Existing stage/CLI behavior leaves missing external images as URLs.
    }
  }
  options.signal?.throwIfAborted()
  const pageImageBase64 = isImportedPageImageAbsent(storage, pageId) ? "" : storage.getPageImageBase64(pageId)
  const sourcePageImages = collectSourcePageImages(sectioning.sections, id => storage.getPageImageBase64(id))
  return {
    label, pageId, pageImageBase64, images, sourcePageImages,
    sectioning: request.origin.scope === "section"
      ? { ...sectioning, sections: sectioning.sections.map(section => requested.has(section.sectionId) ? section : { ...section, isPruned: true }) }
      : sectioning,
    ...options.shared,
    userPrompt: [request.origin.automaticInstruction, request.origin.userInstruction].map(text => text?.trim()).filter(Boolean).join("\n\n") || undefined,
  }
}
