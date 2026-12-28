import { JSDOM } from "jsdom"
import type { Storage } from "@adt/storage"
import { PageSectioningOutput, PositionedTextOutput, StoryboardSourceState, WebRenderingOutput, type ContentNodeData, type PageSectioningSection, type StoryboardSourceDifference } from "@adt/types"
import { DomUtils, parseDocument } from "htmlparser2"
import { inputSignature } from "./output-freshness.js"
import { getRenderSectioning, resolveRenderedSection, withLegacyRenderingOwnership } from "./render-sectioning.js"
import { SOURCE_GENERATION_STATE_NODE, sourceGenerationBasis } from "./source-generation-state.js"

const placeholders = /_{2,}|\[placeholder:[^\]]*\]/g
const normalizedText = (text: string) => text.replace(placeholders, "\uFFFC").replace(/\[\[blank:[^\]]+\]\]/g, "\uFFFC").replace(/\s+/g, " ").trim()

function textEditShape(section: PageSectioningSection) {
  const leaves = new Map<string, string>()
  const visit = (node: ContentNodeData): ContentNodeData => {
    if (node.isPruned || node.role === "image") return node
    if (node.role) { leaves.set(node.nodeId, node.text ?? ""); return { ...node, text: undefined } }
    return { ...node, ...(node.children && { children: node.children.map(visit) }) }
  }
  const shape = sourceGenerationBasis("page-sectioning", { reasoning: "", sections: [{ ...section, nodes: section.nodes.map(visit) }] })
  return { signature: inputSignature(shape), leaves }
}

function renderedLeafTexts(html: string) {
  const doc = parseDocument(html)
  for (const element of DomUtils.findAll(element => ["style", "script"].includes(element.name), doc.children)) DomUtils.removeElement(element)
  for (const element of DomUtils.findAll(element => element.name === "textarea" ||
    (element.name === "input" && ["", "text", "number", "search"].includes(element.attribs.type ?? "")), doc.children)) {
    DomUtils.replaceElement(element, parseDocument("\uFFFC").children[0])
  }
  const texts = new Map<string, string | undefined>()
  for (const element of DomUtils.findAll(element => element.name !== "img" && element.attribs["data-id"] !== undefined, doc.children)) {
    const id = element.attribs["data-id"]
    texts.set(id, texts.has(id) ? undefined : normalizedText(DomUtils.textContent(element)))
  }
  return texts
}

export type StoryboardSourceTextMirror =
  | { ok: true; rendering: WebRenderingOutput; changed: boolean }
  | { ok: false; reason: "invalid" | "shape" | "owner" | "leaf" }

/** Construct the source-tree editor's textContent mirror on the server from
 * the selected originals; no client HTML is consulted. Only leaf text changes
 * in content; classification, metadata, answers and untouched sections are
 * retained verbatim, while a touched section's HTML is re-serialized by the
 * browser parser (body.innerHTML), as the editor does. Missing, ambiguous or
 * unsupported targets refuse; there is no fallback. JSDOM's inert DOMParser
 * runs no scripts and loads no external resources. */
export function constructStoryboardSourceTextMirror(previousSource: unknown, nextSource: unknown, previousRendering: unknown): StoryboardSourceTextMirror {
  const before = PageSectioningOutput.safeParse(previousSource), after = PageSectioningOutput.safeParse(nextSource)
  const oldHtml = WebRenderingOutput.safeParse(previousRendering)
  if (!before.success || !after.success || !oldHtml.success) return { ok: false, reason: "invalid" }
  const leaves = (sections: PageSectioningSection[]) => {
    const values = new Map<string, { text: string; sectionId: string }>()
    let valid = true
    const shape = sections.map(section => {
      const visit = (node: ContentNodeData): ContentNodeData => {
        if (node.role && node.role !== "image" && !node.isPruned && !section.isPruned) {
          if (values.has(node.nodeId)) valid = false
          values.set(node.nodeId, { text: node.text ?? "", sectionId: section.sectionId })
          const { text: _text, ...rest } = node
          return rest
        }
        return { ...node, ...(node.children && { children: node.children.map(visit) }) }
      }
      return { ...section, nodes: section.nodes.map(visit) }
    })
    return { values, shape, valid }
  }
  const oldLeaves = leaves(before.data.sections), nextLeaves = leaves(after.data.sections)
  if (!oldLeaves.valid || !nextLeaves.valid || inputSignature(oldLeaves.shape) !== inputSignature(nextLeaves.shape)) return { ok: false, reason: "shape" }
  const changed = [...nextLeaves.values].filter(([id, leaf]) => oldLeaves.values.get(id)?.text !== leaf.text)
  const expected = structuredClone(oldHtml.data)
  if (!changed.length) return { ok: true, rendering: expected, changed: false }
  // A selected fixed rendering is positioned from its own tree, which this
  // command never updates. Modern books keep logical semantic sectioning, so
  // detect fixed output from the selected rendering entry itself, alongside the
  // legacy semantic owner. (renderTreeVersion alone is not proof: stamping
  // retains it across later renderings.)
  const owners: string[] = []
  for (const entry of expected.sections) {
    const owner = resolveRenderedSection(entry, before.data.sections, expected.sections)
    if (!owner || owners.includes(owner.sectionId) || entry.sectionType === "fixed-layout-page" || owner.sectionType === "fixed-layout-page") return { ok: false, reason: "owner" }
    owners.push(owner.sectionId)
  }
  if (changed.some(([, leaf]) => !owners.includes(leaf.sectionId))) return { ok: false, reason: "owner" }
  const browser = new JSDOM("")
  try {
    const parser = new browser.window.DOMParser()
    const docs = expected.sections.map(entry => parser.parseFromString(entry.html, "text/html"))
    const touched = new Set<number>()
    for (const [id, leaf] of changed) {
      // A stable leaf must be unique across the whole page, not just its owner.
      const matches = docs.flatMap((doc, index) => [...doc.querySelectorAll("[data-id]")]
        .filter(element => element.getAttribute("data-id") === id).map(element => ({ element, index })))
      if (matches.length !== 1 || owners[matches[0].index] !== leaf.sectionId) return { ok: false, reason: "leaf" }
      const { element, index } = matches[0], doc = docs[index]
      // Serialization must round-trip through body.innerHTML: content the
      // parser hoists out of <body> (head-only elements, doctype) is unsupported.
      if (doc.head.childNodes.length || doc.childNodes.length !== 1 ||
        ["SCRIPT", "STYLE", "INPUT", "TEXTAREA", "SELECT", "IMG"].includes(element.tagName) ||
        // textContent would erase owned leaves and images nested in the target.
        element.querySelector(".activity-underline-option, [data-activity-item], [data-id], img, input, textarea, select, script, style") ||
        element.textContent !== oldLeaves.values.get(id)?.text) return { ok: false, reason: "leaf" }
      element.textContent = leaf.text
      touched.add(index)
    }
    for (const index of touched) expected.sections[index].html = docs[index].body.innerHTML
  } finally { browser.window.close() }
  return { ok: true, rendering: expected, changed: true }
}

/** A paired editor save may advance source proof only for demonstrably mirrored
 * text changes on an already-current section. The UI flag alone is insufficient
 * (it also covers queued rerenders). Structural changes and existing warnings
 * keep their old proof until actual publication/review. Call in the save txn. */
export function publishSynchronizedStoryboardText(
  storage: Storage, pageId: string, prior: ReturnType<typeof captureStoryboardSource>,
  previousSource: unknown, previousRendering: unknown,
): void {
  if (!prior) return
  const before = PageSectioningOutput.safeParse(previousSource)
  const after = PageSectioningOutput.safeParse(storage.getLatestNodeData("page-sectioning", pageId)?.data)
  const oldHtml = WebRenderingOutput.safeParse(previousRendering)
  const newHtml = WebRenderingOutput.safeParse(storage.getLatestNodeData("web-rendering", pageId)?.data)
  if (!before.success || !after.success || !oldHtml.success || !newHtml.success) return
  const refreshed: string[] = []
  for (const next of after.data.sections) {
    const old = before.data.sections.find(section => section.sectionId === next.sectionId)
    const observed = prior.sections.get(next.sectionId), baseline = prior.baseline?.get(next.sectionId)
    if (!old || next.isPruned || observed?.layout !== "reflowable" ||
      (baseline && (baseline.layout !== observed.layout || baseline.signature !== observed.signature))) continue
    const oldEntry = oldHtml.data.sections.find(entry => resolveRenderedSection(entry, before.data.sections, oldHtml.data.sections) === old)
    const newEntry = newHtml.data.sections.find(entry => resolveRenderedSection(entry, after.data.sections, newHtml.data.sections) === next)
    if (!oldEntry || !newEntry) continue
    const oldShape = textEditShape(old), newShape = textEditShape(next)
    if (oldShape.signature !== newShape.signature) continue
    const changed = [...newShape.leaves].filter(([id, text]) => oldShape.leaves.get(id) !== text)
    if (!changed.length) continue
    const oldTexts = renderedLeafTexts(oldEntry.html), newTexts = renderedLeafTexts(newEntry.html)
    if (changed.every(([id, text]) => {
      const previous = oldShape.leaves.get(id)!
      return inputSignature(previous.match(placeholders)) === inputSignature(text.match(placeholders)) &&
        oldTexts.get(id) === normalizedText(previous) && newTexts.get(id) === normalizedText(text)
    })) refreshed.push(next.sectionId)
  }
  if (refreshed.length) publishStoryboardSource(storage, pageId, { ...prior, baseline: prior.baseline ?? prior.sections }, refreshed)
}

const stateKey = (pageId: string, renderingVersion: number) => JSON.stringify(["web-rendering", pageId, renderingVersion])
function readState(storage: Storage, pageId: string, version: number) {
  try {
    const parsed = StoryboardSourceState.safeParse(storage.getLatestNodeData(SOURCE_GENERATION_STATE_NODE, stateKey(pageId, version))?.data)
    return parsed.success ? new Map(parsed.data.sections.map(section => [section.sectionId, section])) : undefined
  } catch (error) { if (!(error instanceof SyntaxError)) throw error; return undefined }
}
function writeState(storage: Storage, pageId: string, version: number, sections: Map<string, StoryboardSourceState["sections"][number]>) {
  if (!sections.size) return
  const next = { version: 1, sections: [...sections.values()] } satisfies StoryboardSourceState
  // SPEC-0001 B3: repeated equal evidence writes nothing. Only an exactly equal
  // selected record is kept; unreadable JSON or any other record is replaced,
  // and operational read failures propagate.
  let selected: { data: unknown } | null = null
  try { selected = storage.getLatestNodeData(SOURCE_GENERATION_STATE_NODE, stateKey(pageId, version)) }
  catch (error) { if (!(error instanceof SyntaxError)) throw error }
  if (selected && inputSignature(selected.data) === inputSignature(next)) return
  storage.putNodeData(SOURCE_GENERATION_STATE_NODE, stateKey(pageId, version), next)
}

function positionedImages(storage: Storage, pageId: string) {
  const positioned = PositionedTextOutput.safeParse(storage.getLatestNodeData("positioned-text", pageId)?.data)
  const ids = new Set(positioned.success ? positioned.data.drawItems.filter(item => item.kind === "image").map(item => item.imageId) : [])
  return storage.getPageImages(pageId, true).filter(image => ids.has(image.imageId))
}

/** Source evidence is independent of attempts, config preference and HTML
 * styling. Fixed output consumes the positioned page, never semantic indices. */
export function captureStoryboardSource(storage: Storage, pageId: string) {
  try {
    const row = storage.getLatestNodeData("web-rendering", pageId)
    const rendering = WebRenderingOutput.safeParse(row?.data)
    if (!row || !rendering.success) return undefined
    const source = getRenderSectioning(storage, pageId)
    const semantic = PageSectioningOutput.safeParse(storage.getLatestNodeData("page-sectioning", pageId)?.data)
    const projected = withLegacyRenderingOwnership(storage, pageId, rendering.data)
    const sections = new Map<string, StoryboardSourceState["sections"][number]>()
    for (const entry of projected.sections) {
      const owner = resolveRenderedSection(entry, source?.sections, projected.sections)
      if (!owner || owner.isPruned || !entry.html.trim()) continue
      const fixed = owner.sectionType === "fixed-layout-page" && !!owner.viewport && !!owner.placement
      const tree = fixed ? source : semantic.success ? { ...semantic.data, sections: semantic.data.sections.filter(section => section.sectionId === owner.sectionId) } : null
      sections.set(owner.sectionId, {
        sectionId: owner.sectionId,
        layout: fixed ? "fixed" : "reflowable",
        signature: fixed ? "fixed-inputs-v2:" + inputSignature({
          tree: sourceGenerationBasis("fixed-layout-sectioning", tree),
          positioned: storage.getLatestNodeData("positioned-text", pageId)?.data,
          // Only positioned image inputs contribute; later translation/crop
          // products are separate outputs unless the draw sequence uses them.
          images: positionedImages(storage, pageId),
          filtering: storage.getLatestNodeData("image-filtering", pageId)?.data,
        }) : inputSignature(sourceGenerationBasis("page-sectioning", tree)),
      })
    }
    return { version: row.version, sections, baseline: readState(storage, pageId, row.version) }
  } catch (error) { if (!(error instanceof SyntaxError)) throw error; return undefined }
}

/** Observe legacy output immediately before a known source edit/reset. This
 * records no approval/currentness claim and never changes its HTML or version. */
export function rememberStoryboardSource(storage: Storage, pageId: string, observed = captureStoryboardSource(storage, pageId)) {
  if (observed && !observed.baseline) writeState(storage, pageId, observed.version, observed.sections)
}

/** A manual HTML save inherits evidence, never certifies today's source. */
export function inheritStoryboardSource(storage: Storage, pageId: string, previousVersion: number | undefined, nextVersion: number) {
  const prior = previousVersion === undefined ? undefined : readState(storage, pageId, previousVersion)
  if (prior) writeState(storage, pageId, nextVersion, prior)
}

/** Called inside the shared page-pair publication transaction. Untouched
 * sections of a targeted patch keep their old evidence, including warnings. */
export function publishStoryboardSource(storage: Storage, pageId: string, prior: ReturnType<typeof captureStoryboardSource>, refreshedIds?: readonly string[]) {
  const current = captureStoryboardSource(storage, pageId)
  if (!current) return
  const refreshed = refreshedIds && new Set(refreshedIds)
  const sections = new Map<string, StoryboardSourceState["sections"][number]>()
  for (const [id, input] of current.sections) {
    const value = !refreshed || refreshed.has(id) ? input : prior?.baseline?.get(id)
    if (value) sections.set(id, value)
  }
  writeState(storage, pageId, current.version, sections)
}

/** Old proofs hashed the whole image inventory without byte identities. Keep
 * their original comparison until publication records the stronger signature.
 * Removing only known derived products also supports a translation added after
 * that old proof. Never upgrade the stored proof merely because it was read. */
function matchesLegacyFixedSource(storage: Storage, pageId: string, signature: string): boolean {
  if (!/^[a-f0-9]{64}$/.test(signature)) return false
  const images = storage.getPageImages(pageId, true)
  const legacyImage = ({ storedAsset: _storedAsset, ...image }: (typeof images)[number]) => image
  const inputs = {
    tree: sourceGenerationBasis("fixed-layout-sectioning", getRenderSectioning(storage, pageId)),
    positioned: storage.getLatestNodeData("positioned-text", pageId)?.data,
    filtering: storage.getLatestNodeData("image-filtering", pageId)?.data,
  }
  return [images, images.filter(image => image.storedAsset?.source === "extract")]
    .some(inventory => inputSignature({ ...inputs, images: inventory.map(legacyImage) }) === signature)
}

/** Stable owners whose selected rendering's recorded source differs from
 * today's, in page then rendering order. Warning-only: missing/ambiguous
 * output is handled by coverage, and absent baselines (legacy) are unknown. */
export function storyboardSourceDifferences(storage: Storage, pageIds = storage.getPages().map(page => page.pageId)): StoryboardSourceDifference[] {
  return pageIds.flatMap(pageId => {
    const current = captureStoryboardSource(storage, pageId)
    if (!current) return []
    return [...current.sections].flatMap(([sectionId, input]) => {
      const prior = current.baseline?.get(sectionId)
      return prior && (prior.layout !== input.layout || (prior.signature !== input.signature &&
        !(input.layout === "fixed" && matchesLegacyFixedSource(storage, pageId, prior.signature))))
        ? [{ pageId, sectionId, layout: input.layout }] : []
    })
  })
}

/** One page warning per page with any owner difference (package-compatible shape). */
export function storyboardSourceWarningsFrom(differences: readonly StoryboardSourceDifference[]) {
  return [...new Set(differences.map(difference => difference.pageId))].map(pageId => ({ kind: "storyboard-source-changed" as const, pageId }))
}

/** Warning-only projection; missing/ambiguous output is handled by coverage. */
export function storyboardSourceWarnings(storage: Storage, pageIds = storage.getPages().map(page => page.pageId)) {
  return storyboardSourceWarningsFrom(storyboardSourceDifferences(storage, pageIds))
}
