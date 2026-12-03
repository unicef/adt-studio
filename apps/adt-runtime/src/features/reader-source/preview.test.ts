// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest"
import { sourceOfComponentStack } from "./preview"

afterEach(() => {
  globalThis.__adtSources = undefined
})

describe("reader source preview", () => {
  it("maps a component stack to the innermost tagged component", () => {
    globalThis.__adtSources = { Dock: { path: "features/dock/components/Dock.tsx", line: 12 } }
    expect(sourceOfComponentStack("\n    at Broken (x.js:1:1)\n    at Dock (x.js:2:2)\n    at ChromeRoot (x.js:3:3)")).toEqual({
      component: "Dock",
      path: "features/dock/components/Dock.tsx",
      line: 12,
    })
    expect(sourceOfComponentStack("\n    at Unknown (x.js:1:1)")).toBeNull()
  })
})
