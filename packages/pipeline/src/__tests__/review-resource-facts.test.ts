import { describe, expect, it } from "vitest"
import { projectReviewDescriptor, scanStylesheetDirectives } from "../review-resource-facts.js"

describe("scanStylesheetDirectives", () => {
  it("reads directives the way a stylesheet is tokenized", () => {
    const css = '/* @import "ignored"; */\n.a::after { content: "@source \\"x\\""; }\n@import "tailwindcss" layer(x);\n@source inline("p-1");\n@tailwind utilities;'
    expect(scanStylesheetDirectives(css).map(directive => [directive.name, directive.params.trim()])).toEqual([
      ["import", '"tailwindcss" layer(x)'],
      ["source", 'inline("p-1")'],
      ["tailwind", "utilities"],
    ])
  })
})

describe("projectReviewDescriptor", () => {
  it("is a pure function of names, hashes, membership and toolchain", () => {
    const facts = {
      entries: [
        { role: "asset" as const, name: "b.js", sha256: "b".repeat(64), bytes: 2 },
        { role: "asset" as const, name: "a.js", sha256: null, bytes: 0 },
      ],
      namespaces: [{ name: "runtime-source", entries: ["z.ts", "a.ts"] }],
      toolchain: { tailwindcss: "4.0.0", postcss: "8.0.0" },
      gaps: [],
      reviewReuse: { reusable: true as const, identityKind: "shipped-bytes" as const },
    }
    const first = projectReviewDescriptor(facts)
    const reordered = projectReviewDescriptor({
      ...facts,
      entries: [...facts.entries].reverse(),
      namespaces: [{ name: "runtime-source", entries: ["a.ts", "z.ts"] }],
      toolchain: { postcss: "8.0.0", tailwindcss: "4.0.0" },
    })
    expect(reordered).toEqual(first)
    expect(first.entries.map(entry => entry.name)).toEqual(["a.js", "b.js"])
    expect(projectReviewDescriptor({ ...facts, namespaces: [{ name: "runtime-source", entries: ["a.ts"] }] }).digest).not.toBe(first.digest)
    expect(projectReviewDescriptor({ ...facts, toolchain: { ...facts.toolchain, tailwindcss: "4.0.1" } }).digest).not.toBe(first.digest)
    const incomplete = projectReviewDescriptor({ ...facts, gaps: ["unknown", "unknown"] })
    expect(incomplete).toMatchObject({ complete: false, digest: null, gaps: ["unknown"] })
  })
})
