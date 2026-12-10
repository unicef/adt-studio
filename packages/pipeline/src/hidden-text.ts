/**
 * Text that is hidden in the section tree must not come back in the rendered
 * HTML (#1080).
 *
 * A node is hidden (`isPruned`) in one of two ways: a person hides it in the
 * Storyboard, or sectioning hides it because its role is in
 * `pruned_role_types` (by default `header`, `footer`, `page_number` and
 * `watermark`). Both are checked, and nothing here tells them apart. On a
 * book processed with the default config, most hidden text is page furniture:
 * running headers and page numbers.
 *
 * A hidden node is left out of the content tree the renderer is given, but the
 * renderer is also given the page image, and the image still shows it. A model
 * can copy the text from the image into the page as decoration: an element
 * with `aria-hidden="true"` and no `data-id`. Sighted readers then see text
 * that is hidden, screen readers do not, and nothing in Studio can find it,
 * because every check there starts from a `data-id`.
 *
 * Two things stop it. The render prompts name the hidden text and say not to
 * reproduce it (`prompts/_hidden_content.liquid`), and `hiddenTextLeakErrors`
 * rejects a rendering that reproduces it anyway. A rejected rendering is
 * retried with the error, and its cached response is discarded, so the leak
 * cannot be replayed from the cache either.
 */
import { parseDocument } from "htmlparser2"
import type { ContentNodeData, PageSectioningSection } from "@adt/types"

/** Fewer letters and digits than this cannot be told apart from a decorative
 * glyph or a list marker ("→", "1.", "(a)"), which a rendering may add. */
const MINIMUM_COMPARABLE_CHARACTERS = 3

/**
 * Text as it is compared: without case, accents, punctuation or spacing. The
 * model reads hidden text from the page image, so those are exactly the
 * details it gets differently from the extracted text.
 */
export function comparableText(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
}

function comparableLength(comparable: string): number {
  return comparable.replace(/ /g, "").length
}

/** Whether `needle` occurs in `haystack` as whole words. Both are comparable text. */
function containsWords(haystack: string, needle: string): boolean {
  return ` ${haystack} `.includes(` ${needle} `)
}

/**
 * The text of every hidden text leaf in a section, in tree order: a leaf that
 * is hidden itself, or that sits under a hidden container. Hidden images have
 * no text and are not listed.
 *
 * Two kinds of hidden text are left out, because a rendering that contains
 * them proves nothing:
 * - text too short to tell from a decorative glyph or a list marker;
 * - text that is also part of the section's visible text. A decoration that
 *   echoes a visible heading would otherwise be reported as a leak.
 */
export function collectHiddenTexts(section: Pick<PageSectioningSection, "nodes">): string[] {
  const hidden: string[] = []
  const visible: string[] = []

  function walk(node: ContentNodeData, underHidden: boolean): void {
    const isHidden = underHidden || !!node.isPruned
    if (node.role && node.role !== "image") {
      const text = (node.text ?? "").trim()
      if (text) (isHidden ? hidden : visible).push(text)
    }
    for (const child of node.children ?? []) walk(child, isHidden)
  }
  for (const node of section.nodes) walk(node, false)

  const visibleText = comparableText(visible.join(" "))
  const seen = new Set<string>()
  return hidden.filter((text) => {
    const comparable = comparableText(text)
    if (comparableLength(comparable) < MINIMUM_COMPARABLE_CHARACTERS) return false
    if (containsWords(visibleText, comparable)) return false
    if (seen.has(comparable)) return false
    seen.add(comparable)
    return true
  })
}

/**
 * Errors for hidden text found in rendered section HTML.
 *
 * Only text that no content element owns is searched. That is the text the
 * other checks let through without a `data-id`: decoration (`aria-hidden`),
 * screen-reader-only labels and bare list markers. Text inside an element
 * that carries a content `data-id` is that element's own text, and the
 * text-match check already compares it with the tree.
 *
 * `containerIds` are the `data-id`s of group and activity wrappers. A wrapper
 * owns no text itself, so decoration placed inside one is still searched.
 */
export function hiddenTextLeakErrors(
  html: string,
  hiddenTexts: readonly string[] | undefined,
  containerIds: readonly string[] = [],
): string[] {
  if (!hiddenTexts?.length) return []
  const containers = new Set(containerIds)
  const unowned: string[] = []

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  function walk(node: any, owned: boolean): void {
    if (node.type === "text") {
      if (!owned) unowned.push(node.data ?? "")
      return
    }
    if (node.type === "script" || node.type === "style") return
    let ownsText = owned
    if (node.type === "tag") {
      const dataId = node.attribs?.["data-id"]
      // A <section>'s data-id names the section, not a piece of content.
      if (dataId !== undefined && node.name !== "section" && !containers.has(dataId)) {
        ownsText = true
      }
    }
    for (const child of node.children ?? []) walk(child, ownsText)
  }
  walk(parseDocument(html), false)

  const unownedText = comparableText(unowned.join(" "))
  if (!unownedText) return []
  return hiddenTexts
    .filter((text) => containsWords(unownedText, comparableText(text)))
    .map((text) =>
      `Hidden content must not be rendered: "${text.slice(0, 80)}" is hidden in this section, ` +
      "but the HTML reproduces it outside any data-id element. Remove that text completely. " +
      'Do not keep it as decoration (aria-hidden="true") or as screen-reader-only text.',
    )
}
