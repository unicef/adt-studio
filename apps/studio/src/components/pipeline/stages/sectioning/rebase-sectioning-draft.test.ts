import { describe, expect, it } from "vitest"
import type { ContentNodeData, PageSectioningOutput } from "@adt/types"
import { moveBetweenSections } from "./move-between-sections"
import { rebaseSectioningDraft } from "./rebase-sectioning-draft"

const heading = { nodeId: "bk_p9_h", role: "heading", text: "Original", isPruned: false }
const caption = { ...heading, nodeId: "caption", role: "caption", text: "Caption" }
const panel = { nodeId: "panel", structure: "panel", isPruned: false, children: [caption] }
function page(a: ContentNodeData[], b: ContentNodeData[] = [], c: ContentNodeData[] = []): PageSectioningOutput {
  return { reasoning: "", sections: [a,b,c].map((nodes, i) => ({
    sectionId: ["a","b","c"][i], nodes, sectionType: "text", backgroundColor: "#fff",
    textColor: "#000", pageNumber: 1, isPruned: false,
  })) }
}
function move(base: PageSectioningOutput, to: string, parentNodeId: string | null = null) {
  return { ...base, sections: moveBetweenSections(base.sections,
    { sectionId: "a", nodeId: heading.nodeId }, to, { parentNodeId, index: 0 }) }
}

describe("Sectioning move conflict recovery", () => {
  it.each(["draft", "latest"] as const)("resolves competing slots in the same destination: %s", prefer => {
    const base = page([heading], [caption])
    const draft = move(base, "b")
    const latest = page([], [caption, heading])
    const result = rebaseSectioningDraft(base, draft, latest, prefer)
    expect(result.conflicts.length).toBeGreaterThan(0)
    expect(result.value).toEqual(prefer === "draft" ? draft : latest)
  })

  it.each(["draft", "latest"] as const)("resolves an in-section reorder versus a move to another section: %s", prefer => {
    const base = page([heading, caption])
    const draft = page([caption, heading])
    const latest = move(base, "b")
    const result = rebaseSectioningDraft(base, draft, latest, prefer)
    expect(result.conflicts.length).toBeGreaterThan(0)
    expect(result.value).toEqual(prefer === "draft" ? draft : latest)
  })

  it("keeps an incoming child inside a group concurrently moved to another section", () => {
    const base = page([panel], [], [heading])
    const transfer = (from: string, id: string, to: string, parentNodeId: string | null) => ({
      ...base, sections: moveBetweenSections(base.sections, { sectionId: from, nodeId: id }, to, { parentNodeId, index: 0 }),
    })
    const draft = transfer("a", "panel", "b", null)
    const latest = transfer("c", heading.nodeId, "a", "panel")
    for (const preference of ["draft", "latest"] as const) {
      expect(rebaseSectioningDraft(base, draft, latest, preference)).toEqual({
        conflicts: [], value: page([], [{ ...panel, children: [heading, caption] }]),
      })
    }
  })

  it("preserves the order of independent insertions on either side of an existing sibling", () => {
    const base = page([heading], [caption])
    const extra = { ...heading, nodeId: "extra" }
    expect(rebaseSectioningDraft(base, move(base, "b"), page([heading], [caption, extra]))).toEqual({
      value: page([], [heading, caption, extra]), conflicts: [],
    })
  })

  it("requires a choice when two legacy occurrences cannot be identified across moves", () => {
    const base = page([heading], [heading])
    const draft = move(base, "c")
    const latest = { ...base, sections: moveBetweenSections(base.sections,
      { sectionId: "b", nodeId: heading.nodeId }, "c", { parentNodeId: null, index: 0 }) }
    for (const prefer of ["draft", "latest"] as const) {
      const result = rebaseSectioningDraft(base, draft, latest, prefer)
      expect(result.conflicts.length).toBeGreaterThan(0)
      expect(result.value).toEqual(prefer === "draft" ? draft : latest)
    }
  })

  it("resolves mutually dependent group moves without creating a cycle or losing their contents", () => {
    const group = { ...panel, nodeId: "other", children: [heading] }
    const base = page([panel], [group])
    const draft = { ...base, sections: moveBetweenSections(base.sections,
      { sectionId: "a", nodeId: "panel" }, "b", { parentNodeId: "other", index: 0 }) }
    const latest = { ...base, sections: moveBetweenSections(base.sections,
      { sectionId: "b", nodeId: "other" }, "a", { parentNodeId: "panel", index: 0 }) }
    for (const prefer of ["draft", "latest"] as const) {
      const result = rebaseSectioningDraft(base, draft, latest, prefer)
      expect(result.conflicts.length).toBeGreaterThan(0)
      expect(result.value).toEqual(prefer === "draft" ? draft : latest)
    }
  })

  it("preserves the recorded source-page order of an untouched section", () => {
    const base = page([heading])
    const extra = { ...base.sections[0], sectionId: "extra", nodes: [{ ...caption, nodeId: "p1_t" }, { ...caption, nodeId: "p2_t" }], sourcePageIds: ["p2", "p1"] }
    base.sections.push(extra)
    const result = rebaseSectioningDraft(base, move(base, "b"), move(base, "c"))
    expect(result.value.sections[3]).toEqual(extra)
  })

  it("retains a legacy occurrence in a fourth section when resolving competing moves", () => {
    const base = page([heading])
    const repeated = { ...base.sections[0], sectionId: "fourth", nodes: [{ ...heading, text: "Other occurrence" }] }
    base.sections.push(repeated)
    const draft = move(base, "b")
    const latest = move(base, "c")
    for (const prefer of ["draft", "latest"] as const) {
      const result = rebaseSectioningDraft(base, draft, latest, prefer)
      expect(result.conflicts.length).toBeGreaterThan(0)
      expect(result.value).toEqual(prefer === "draft" ? draft : latest)
    }
  })

  it.each(["draft", "latest"] as const)("keeps independent edits to a moved heading and its placement with %s", prefer => {
    const base = page([heading], [panel])
    base.sections[0].viewport = { width: 800, height: 1000 }
    base.sections[0].placement = { [heading.nodeId]: { opacity: 1 } }
    base.sections[0].sourcePageIds = ["bk_p9"]
    const draft = move(base, "b", "panel")
    const saved = move(base, "c")
    saved.sections[2] = { ...saved.sections[2], nodes: [{ ...heading, text: "Revised" }], placement: { [heading.nodeId]: { opacity: 0.5 } } }
    const result = rebaseSectioningDraft(base, draft, saved, prefer)
    expect(result.conflicts).toContain(`/nodes/${heading.nodeId}/location`)
    const winner = prefer === "draft" ? 1 : 2
    const section = result.value.sections[winner]
    expect(winner === 1 ? section.nodes[0].children : section.nodes).toEqual(
      winner === 1 ? [{ ...heading, text: "Revised" }, caption] : [{ ...heading, text: "Revised" }])
    expect(section.placement?.[heading.nodeId]).toEqual({ opacity: 0.5 })
    expect(section.sourcePageIds).toEqual(["bk_p9"])
    expect(section.viewport).toEqual(base.sections[0].viewport)
    const losingSection = result.value.sections[prefer === "draft" ? 2 : 1]
    expect(losingSection.viewport).toBeUndefined()
    expect(losingSection.placement).toBeUndefined()
    for (const other of result.value.sections.filter(s => s !== section)) {
      expect(other.placement?.[heading.nodeId]).toBeUndefined()
      expect(other.sourcePageIds).toBeUndefined()
    }
  })

  it("combines an uncontested move with a text edit at the original location", () => {
    const base = page([heading])
    const result = rebaseSectioningDraft(base, move(base, "b"), page([{ ...heading, text: "Revised" }]))
    expect(result.conflicts).toEqual([])
    expect(result.value).toEqual(page([], [{ ...heading, text: "Revised" }]))
  })

  it.each(["draft", "latest"] as const)("resolves deletion versus a move without resurrecting the losing copy: %s", prefer => {
    const base = page([heading])
    const draft = move(base, "b")
    const latest = page([])
    const result = rebaseSectioningDraft(base, draft, latest, prefer)
    expect(result.conflicts.length).toBeGreaterThan(0)
    expect(result.value).toEqual(prefer === "draft" ? draft : latest)
  })

  it.each(["draft", "latest"] as const)("resolves a drop target replaced by a text leaf: %s", prefer => {
    const base = page([heading], [panel])
    const draft = move(base, "b", "panel")
    const latest = page([heading], [{ ...caption, nodeId: "panel" }])
    const result = rebaseSectioningDraft(base, draft, latest, prefer)
    expect(result.conflicts.length).toBeGreaterThan(0)
    expect(result.value).toEqual(prefer === "draft" ? draft : latest)
  })

  it.each(["draft", "latest"] as const)("resolves moving into a concurrently deleted group: %s", prefer => {
    const base = page([heading], [panel])
    const draft = move(base, "b", "panel")
    const latest = page([heading])
    const result = rebaseSectioningDraft(base, draft, latest, prefer)
    expect(result.conflicts.length).toBeGreaterThan(0)
    expect(result.value).toEqual(prefer === "draft" ? draft : latest)
  })

  describe("moves inside one section", () => {
    const group = (nodeId: string, ...children: ContentNodeData[]) => ({ ...panel, nodeId, children })
    const base = page([group("g1", heading), group("g2")])
    const intoGroup = page([group("g1"), group("g2", heading)])

    it.each(["draft", "latest"] as const)("keeps one copy when both editors move the same node: %s", prefer => {
      const latest = page([heading, group("g1"), group("g2")])
      const result = rebaseSectioningDraft(base, intoGroup, latest, prefer)
      expect(result.conflicts).toContain(`/nodes/${heading.nodeId}/location`)
      expect(result.value).toEqual(prefer === "draft" ? intoGroup : latest)
    })

    it.each(["draft", "latest"] as const)("keeps unrelated edits when resolving competing moves: %s", prefer => {
      const withCaption = page([group("g1", heading), group("g2"), caption])
      const draft = page([group("g1"), group("g2", heading), caption])
      const revised = { ...caption, text: "Revised" }
      const latest = page([heading, group("g1"), group("g2"), revised])
      const result = rebaseSectioningDraft(withCaption, draft, latest, prefer)
      expect(result.conflicts).toEqual([`/nodes/${heading.nodeId}/location`])
      expect(result.value).toEqual(prefer === "draft" ? page([group("g1"), group("g2", heading), revised]) : latest)
    })

    it("combines an uncontested move with a text edit at the original location", () => {
      const revised = { ...heading, text: "Revised" }
      expect(rebaseSectioningDraft(base, intoGroup, page([group("g1", revised), group("g2")]))).toEqual({
        conflicts: [], value: page([group("g1"), group("g2", revised)]),
      })
    })

    it("combines a move with a text edit when another section repeats the ID", () => {
      const revised = { ...heading, text: "Revised" }
      const repeated = page([heading, group("g1")], [heading])
      const draft = page([group("g1", heading)], [heading])
      const latest = page([revised, group("g1")], [heading])
      expect(rebaseSectioningDraft(repeated, draft, latest)).toEqual({
        conflicts: [], value: page([group("g1", revised)], [heading]),
      })
    })

    it("keeps an edit on its own copy when the section repeats the moved ID", () => {
      const revised = { ...heading, text: "Revised" }
      const repeated = page([group("g1", heading), heading, group("g2")])
      const draft = page([group("g1"), heading, group("g2", heading)])
      const latest = page([group("g1", heading), revised, group("g2")])
      expect(rebaseSectioningDraft(repeated, draft, latest)).toEqual({
        conflicts: [], value: page([group("g1"), revised, group("g2", heading)]),
      })
    })
  })
})
