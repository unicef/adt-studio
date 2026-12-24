import { describe, expect, it } from "vitest"
import type { ContentNode } from "@/api/client"
import { blocksOf, likelySeam, makesPage, suggestedFix, type PartSection } from "./partModel"

const text = (nodeId: string, value: string, role = "text"): ContentNode => ({ nodeId, role, text: value, isPruned: false }) as ContentNode
const group = (nodeId: string, children: ContentNode[], structure = "group"): ContentNode => ({ nodeId, structure, children, isPruned: false }) as ContentNode

/** Pages 4–5 of lab-triste: publisher details, then the title page (chapter title + picture) in one part. */
const spread: PartSection = {
  sectionId: "pg004005_sec001",
  sectionType: "inside_cover",
  isPruned: true,
  nodes: [
    group("n1", [text("n2", "Copyright © 2022"), text("n3", "Todos os direitos reservados")]),
    group("n4", [text("n5", "Responsabilidade editorial")]),
    group("n6", [{ nodeId: "im1", role: "image", isPruned: false } as ContentNode, text("n7", "TRISTE FIM", "chapter_title"), text("n8", "LIMA BARRETO", "book_metadata")], "image_group"),
  ],
}

const part = (section: PartSection) => ({ index: 0, section, blocks: blocksOf(section), seam: likelySeam(section) })

describe("suggestedFix", () => {
  it("splits at the title page and puts it in as a Chapter opener", () => {
    expect(suggestedFix([part(spread)], () => false)).toEqual({ partIndex: 0, before: 2, kind: "separator", half: "title" })
  })

  it("never picks a kind the book leaves out", () => {
    const fix = suggestedFix([part(spread)], (kind) => kind === "separator")
    expect(fix?.kind).toBe("text_and_single_image")
  })

  it("is not offered for a part already in the book", () => {
    expect(suggestedFix([part({ ...spread, isPruned: false })], () => false)).toBeNull()
  })

  it("is not offered when the half after the seam has neither a title nor a picture", () => {
    const plain: PartSection = { ...spread, nodes: [group("p1", [{ nodeId: "im2", role: "image", isPruned: false } as ContentNode]), text("p2", "Words")] }
    expect(suggestedFix([part(plain)], () => false)).toBeNull()
  })

  it("names a picture-only half", () => {
    const picture: PartSection = { ...spread, nodes: [text("q1", "Words"), group("q2", [{ nodeId: "im3", role: "image", isPruned: false } as ContentNode], "image_group")] }
    expect(suggestedFix([part(picture)], () => false)).toMatchObject({ half: "picture", kind: "images_only" })
  })
})

describe("makesPage", () => {
  const text = { nodeId: "a", role: "text", text: "Hi", isPruned: false }
  const part = (nodes: object[], isPruned = false) => ({ sectionId: "s", sectionType: "text_only", isPruned, nodes }) as unknown as Parameters<typeof makesPage>[0]
  it("skips a part that is empty, left out, or holds only left-out blocks", () => {
    expect(makesPage(part([text]))).toBe(true)
    expect(makesPage(part([{ nodeId: "g", structure: "list", isPruned: false, children: [text] }]))).toBe(true)
    expect([part([]), part([text], true), part([{ ...text, isPruned: true }]), part([{ nodeId: "g", structure: "list", isPruned: false, children: [{ ...text, isPruned: true }] }])].map(makesPage)).toEqual([false, false, false, false])
  })
})
