import { expect, it } from "vitest"
import { STAGES } from "@/components/pipeline/stage-config"
import { readableFill, whiteOn } from "./readableFill"

it("keeps a colour white text already reads on, and darkens the light ones", () => {
  expect(whiteOn("#ea580c")).toBeCloseTo(3.56, 2)
  expect(readableFill("#7c3aed")).toBe("#7c3aed")
  expect(readableFill("#ea580c")).toContain("black")
  expect(readableFill("#65a30d")).toContain("black")
})

it("reads on every step's colour", () => {
  for (const { slug, hex } of STAGES) {
    // Mixing 24% black in oklab scales the luminance by 0.76³.
    const luminance = (1.05 / whiteOn(hex) - 0.05) * (readableFill(hex) === hex ? 1 : 0.76 ** 3)
    expect(1.05 / (luminance + 0.05), slug).toBeGreaterThanOrEqual(4.5)
  }
})
