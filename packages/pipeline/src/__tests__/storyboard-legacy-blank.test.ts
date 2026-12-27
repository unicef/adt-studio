import { expect, it } from "vitest"
import { classifyStoryboardLegacyBlank } from "../storyboard-legacy-blank.js"
const source = (isPruned = false) => ({ reasoning: "fixture", sections: [{ backgroundColor: "white", textColor: "black", sectionId: "p1_s1", sectionType: "text", pageNumber: 1, isPruned, nodes: [{ nodeId: "p1_n1", role: "text", text: "Words", isPruned: false }] }] })
it("only untracked empty rendering with included source is fillable", () => {
  expect(classifyStoryboardLegacyBlank({ sections: [] }, source())).toBe("fillable")
  for (const output of [{ source: "manual", sections: [] }, { source: "ai", imported: true, sections: [] }, { sections: [{ html: "" }] }, { sections: "invalid" }]) {
    expect(classifyStoryboardLegacyBlank(output, source())).toBe("none")
  }
  expect(classifyStoryboardLegacyBlank({ sections: [] }, undefined)).toBe("none")
  expect(classifyStoryboardLegacyBlank({ sections: [] }, { sections: "invalid" })).toBe("none")
})
it("distinguishes pruned, nested-pruned and empty source without assuming assets prove no content", () => {
  expect(classifyStoryboardLegacyBlank({ sections: [] }, source(true))).toBe("no-content")
  expect(classifyStoryboardLegacyBlank({ sections: [] }, { reasoning: "fixture", sections: [] })).toBe("no-content")
  const nested = source()
  nested.sections[0].nodes = [{ nodeId: "group", children: [{ nodeId: "leaf", role: "text", text: "Words", isPruned: true }], isPruned: false }] as unknown as (typeof nested.sections)[number]["nodes"]
  expect(classifyStoryboardLegacyBlank({ sections: [] }, nested)).toBe("no-content")
  const image = source()
  image.sections[0].nodes = [{ nodeId: "unavailable-image", role: "image", isPruned: false }] as unknown as (typeof image.sections)[number]["nodes"]
  expect(classifyStoryboardLegacyBlank({ sections: [] }, image)).toBe("fillable")
})
