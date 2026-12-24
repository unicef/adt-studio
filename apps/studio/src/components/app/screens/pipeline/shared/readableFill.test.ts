import { expect, it } from "vitest"
import { readableFill, whiteOn } from "./readableFill"

it("keeps a colour white text already reads on, and darkens the light ones", () => {
  expect(whiteOn("#ea580c")).toBeCloseTo(3.56, 2)
  expect(readableFill("#7c3aed")).toBe("#7c3aed")
  expect(readableFill("#ea580c")).toContain("black")
  expect(readableFill("#65a30d")).toContain("black")
})
