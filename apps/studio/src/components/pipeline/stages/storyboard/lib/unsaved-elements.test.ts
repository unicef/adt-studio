// @vitest-environment jsdom
import { describe, expect, it } from "vitest"
import type { ContentNodeData } from "@adt/types"
import { unsavedElements } from "./unsaved-elements"

const picture = (nodeId: string) => ({ nodeId, role: "image" }) as unknown as ContentNodeData

describe("unsavedElements", () => {
  it("finds changed text with its saved words, and nothing in what stayed", () => {
    const saved = { html: '<p data-id="a">One</p><p data-id="b">Two</p>' }
    expect(unsavedElements(saved, { html: '<p data-id="a">Uno</p><p data-id="b" class="x">Two</p>' })).toEqual([{ dataId: "a", originalText: "One" }])
    expect(unsavedElements(saved, saved)).toEqual([])
  })

  it("finds a picture with another file, and one that is new in the section, once each", () => {
    expect(unsavedElements({ html: '<img data-id="i" src="1.png">' }, { html: '<img data-id="i" src="2.png">' })).toEqual([{ dataId: "i" }])
    expect(unsavedElements({ nodes: [picture("old")] }, { nodes: [picture("old"), picture("new")] })).toEqual([{ dataId: "new" }])
  })

  it("compares nothing before the saved section is in", () => {
    expect(unsavedElements({}, { html: '<p data-id="a">Uno</p>', nodes: [picture("new")] })).toEqual([])
  })
})
