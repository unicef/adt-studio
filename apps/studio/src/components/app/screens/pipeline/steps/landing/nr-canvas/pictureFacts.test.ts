import { describe, expect, it, vi } from "vitest"

vi.mock("@lingui/core/macro", () => ({
  msg: (strings: TemplateStringsArray) => ({ id: strings.join("") }),
}))

import { STAGES } from "@/components/pipeline/stage-config"
import { ART, PICTURE_CARDS, pictureSize } from "./pictureFacts"

describe("pictureSize", () => {
  it("is 600 × 400 when the canvas has room", () => {
    expect(pictureSize(1024, 900, 102, 104)).toEqual({ w: 600, h: 400 })
  })

  it("shrinks to fit a short canvas, keeping 3:2", () => {
    // 1280 × 720 window: the canvas is about 600 px tall.
    const size = pictureSize(840, 600, 128, 104)
    expect(size.w).toBeLessThan(ART.w)
    expect(size.w / size.h).toBeCloseTo(1.5)
    expect(size.h + ART.padY * 2 + ART.gap + 128 + 104 + ART.top).toBeLessThanOrEqual(600 + 0.001)
  })

  it("shrinks to fit a narrow canvas", () => {
    expect(pictureSize(500, 900, 102, 104).w).toBe(500 - 48 - ART.padX * 2)
  })

  it("never goes negative", () => {
    expect(pictureSize(100, 100, 300, 104)).toEqual({ w: 0, h: 0 })
  })
})

describe("PICTURE_CARDS", () => {
  it("covers every step with a not-run screen", () => {
    const steps = ["extract", "sectioning", "storyboard", "captions", "toc", "easy-read", "sign-language", "quizzes", "glossary", "translate", "speech", "validation"]
    for (const slug of steps) {
      expect(PICTURE_CARDS[slug], slug).toBeDefined()
      expect(STAGES.some((stage) => stage.slug === slug), slug).toBe(true)
    }
  })
})
