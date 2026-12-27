import { PageSectioningOutput, type PageRenderOwners, type PageRenderTree, type PageSummarySection } from "@adt/types"

/** The selected raw `fixed-layout-sectioning` row, as `readCurrentNodeRow(s)`
 *  returns it. SQL NULL (an invalidation marker) arrives as `null`. */
type RawRow = { version: number; data: string | null } | null | undefined

type Parsed =
  | { status: "semantic" }
  | { status: "unreadable"; version: number }
  | { status: "positioned"; version: number; tree: PageSectioningOutput }

/**
 * Same decision as `getRenderSectioningSelection` (packages/pipeline
 * render-sectioning.ts), made on the row already read: a missing or JSON-null
 * positioned row means the page renders from its semantic tree; any other
 * positioned row is the render owner, and an unreadable one is never replaced
 * by the semantic tree. Nothing here compares IDs or indexes across the trees.
 */
function parsePositionedRow(row: RawRow): Parsed {
  if (!row || row.data === null || row.data.trim() === "null") return { status: "semantic" }
  let data: unknown
  try { data = JSON.parse(row.data) } catch { return { status: "unreadable", version: row.version } }
  if (data === null) return { status: "semantic" }
  const parsed = PageSectioningOutput.safeParse(data)
  return parsed.success
    ? { status: "positioned", version: row.version, tree: parsed.data }
    : { status: "unreadable", version: row.version }
}

type TextNode = { text?: unknown; children?: unknown }

function collectText(nodes: readonly unknown[]): string {
  const parts: string[] = []
  const walk = (node: TextNode) => {
    if (typeof node.text === "string" && node.text.length > 0) parts.push(node.text)
    if (Array.isArray(node.children)) for (const child of node.children) walk(child as TextNode)
  }
  for (const node of nodes) walk(node as TextNode)
  return parts.join("\n")
}

/** Page-list projection: one summary row per positioned render owner. */
export function projectPageRenderOwners(row: RawRow): PageRenderOwners | null {
  const parsed = parsePositionedRow(row)
  if (parsed.status === "semantic") return null
  if (parsed.status === "unreadable") return { status: "unreadable", version: parsed.version }
  const sections: PageSummarySection[] = parsed.tree.sections.map((section, index) => ({
    sectionId: section.sectionId,
    sectionIndex: index,
    sectionType: section.sectionType,
    isActivity: section.sectionType.startsWith("activity_"),
    isPruned: section.isPruned,
    textPreview: collectText(section.nodes).slice(0, 200),
  }))
  return { status: "positioned", version: parsed.version, sections }
}

/** Page-detail projection: the positioned sections themselves, read-only. */
export function projectPageRenderTree(row: RawRow): PageRenderTree | null {
  const parsed = parsePositionedRow(row)
  if (parsed.status === "semantic") return null
  if (parsed.status === "unreadable") return { status: "unreadable", version: parsed.version }
  return { status: "positioned", version: parsed.version, sections: parsed.tree.sections }
}
