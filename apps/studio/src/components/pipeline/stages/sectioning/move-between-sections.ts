import {
  deleteNode,
  findNode,
  moveNode,
  type ContentNodeData,
  type PageSectioningSection,
} from "@adt/types"
import type { SectionDrag } from "@/components/section-tree-editor/SectionTreeEditor"
import type { DropIntent } from "@/components/section-tree-editor/TreeNode"

function* nodeIds(nodes: ContentNodeData[]): Generator<string> {
  for (const node of nodes) {
    yield node.nodeId
    if (node.children) yield* nodeIds(node.children)
  }
}

export function moveBetweenSections(
  sections: PageSectioningSection[],
  source: SectionDrag,
  destinationId: string,
  target: DropIntent
): PageSectioningSection[] {
  const from = sections.find(section => section.sectionId === source.sectionId)
  const to = sections.find(section => section.sectionId === destinationId)
  if (!from || !to || from === to) return sections
  const node = findNode(from.nodes, source.nodeId)
  if (!node) return sections
  if (target.parentNodeId !== null && !findNode(to.nodes, target.parentNodeId)?.structure) return sections

  if ([...nodeIds(from.nodes)].filter(id => id === source.nodeId).length !== 1) return sections
  const movedIds = [...nodeIds([node])]
  const movedIdSet = new Set(movedIds)
  let targetCount = 0
  for (const id of nodeIds(to.nodes)) {
    if (id === target.parentNodeId) targetCount++
    if (movedIdSet.has(id)) return sections
  }

  if (target.parentNodeId !== null && targetCount !== 1) return sections

  const remaining = { ...from, nodes: deleteNode(from.nodes, source.nodeId) }
  // Append the subtree first so the editor's normal move handles both root
  // and nested insertion slots, with the same index semantics as a local drag.
  const receiving = { ...to, nodes: moveNode([...to.nodes, node], source.nodeId, target) }
  if (from.placement) {
    const entries = Object.entries(from.placement)
    const moved = entries.filter(([id]) => movedIdSet.has(id))
    if (moved.length) {
      const retainedIds = new Set(nodeIds(remaining.nodes))
      remaining.placement = Object.fromEntries(entries.filter(([id]) => !movedIdSet.has(id) || retainedIds.has(id)))
      receiving.placement = { ...to.placement, ...Object.fromEntries(moved) }
      receiving.viewport ??= from.viewport
    }
  }
  // Cross-page merges record the original PDF pages for the renderer.
  const movedPages = from.sourcePageIds?.filter(page =>
    movedIds.some(id => id.startsWith(`${page}_`))
  )
  if (movedPages?.length) {
    receiving.sourcePageIds = [...new Set([...(to.sourcePageIds ?? []), ...movedPages])]
    const keptIds = [...nodeIds(remaining.nodes)]
    remaining.sourcePageIds = from.sourcePageIds?.filter(page =>
      !movedPages.includes(page) || keptIds.some(id => id.startsWith(page + "_"))
    )
    if (!remaining.sourcePageIds?.length) delete remaining.sourcePageIds
  }
  return sections.map(section => section === from ? remaining : section === to ? receiving : section)
}
