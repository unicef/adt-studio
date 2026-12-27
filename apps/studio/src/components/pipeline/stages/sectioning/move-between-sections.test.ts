import { describe, expect, it } from "vitest"
import type { ContentNodeData, PageSectioningSection } from "@adt/types"
import { moveBetweenSections } from "./move-between-sections"

const image: ContentNodeData = { nodeId: "bk_p9_image", role: "image", isPruned: false }
const group: ContentNodeData = { nodeId: "group", structure: "panel", children: [image], isPruned: true }
const source: PageSectioningSection = {
  sectionId: "first", sectionType: "text", backgroundColor: "#fff", textColor: "#000",
  pageNumber: 1, isPruned: false,
  nodes: [{ nodeId: "parent", structure: "panel", isPruned: false, children: [group] }],
  viewport: { width: 800, height: 1000 },
  sourcePageIds: ["bk_p9"],
  placement: { [image.nodeId]: { opacity: 0.5 }, parent: { opacity: 1 } },
}
const caption = { nodeId: "caption", role: "caption", text: "Caption", isPruned: false }
const panel = { nodeId: "panel", structure: "panel", isPruned: false, children: [caption] }
const destination = { ...source, sectionId: "second", nodes: [panel], sourcePageIds: ["bk_p8"], placement: { caption: { opacity: 1 } } }
const drag = { sectionId: source.sectionId, nodeId: group.nodeId }
const target = { parentNodeId: panel.nodeId, index: 0 }

describe("moveBetweenSections", () => {
  it("inserts a nested group before the selected sibling with its placement and source page", () => {
    const [from, to] = moveBetweenSections([source, destination], drag, destination.sectionId, target)
    expect(from.nodes[0].children).toEqual([])
    expect(from.placement).toEqual({ parent: { opacity: 1 } })
    expect(from.sourcePageIds).toBeUndefined()
    expect(to.nodes[0].children).toEqual([group, caption])
    expect(to.placement).toEqual({ caption: { opacity: 1 }, [image.nodeId]: { opacity: 0.5 } })
    expect(to.sourcePageIds).toEqual(["bk_p8", "bk_p9"])
    expect(source.nodes[0].children).toEqual([group])
    expect(destination.nodes[0].children).toEqual([caption])
  })

  it("leaves ambiguous source and target handles untouched on legacy pages with repeated IDs", () => {
    const ambiguousSource = [{ ...source, nodes: [group, group] }, destination]
    expect(moveBetweenSections(ambiguousSource, drag, destination.sectionId, target)).toBe(ambiguousSource)
    const ambiguousTarget = [source, { ...destination, nodes: [panel, panel] }]
    expect(moveBetweenSections(ambiguousTarget, drag, destination.sectionId, target)).toBe(ambiguousTarget)
  })

  it("keeps placement for an image still used elsewhere in the source section", () => {
    const from = { ...source, nodes: [...source.nodes, image] }
    const [remaining, receiving] = moveBetweenSections([from, destination], drag, destination.sectionId, target)
    expect(remaining.placement?.[image.nodeId]).toEqual({ opacity: 0.5 })
    expect(receiving.placement?.[image.nodeId]).toEqual({ opacity: 0.5 })
  })

  it("keeps both sections intact if a target disappeared or a descendant ID already exists there", () => {
    const sections = [source, destination]
    expect(moveBetweenSections(sections, drag, destination.sectionId, { ...target, parentNodeId: "gone" })).toBe(sections)
    const collision = [source, { ...destination, nodes: [panel, image] }]
    expect(moveBetweenSections(collision, drag, destination.sectionId, target)).toBe(collision)
  })
})
