import { describe, expect, it, vi } from "vitest"
import { DEFAULT_READER_COLORS, type ReaderColorToken } from "@adt/types"

vi.mock("@lingui/core/macro", () => ({ msg: (strings: TemplateStringsArray) => ({ id: strings[0] }) }))
import { contrastRatio, toHex } from "./color"
import { READER_THEME_PRESETS, type ReaderThemePreset } from "./presets"
import { READER_CONTRAST_PAIRS } from "./token-groups"

const MODES = ["light", "dark"] as const

function color(preset: ReaderThemePreset, mode: (typeof MODES)[number], token: ReaderColorToken): string {
  return preset[mode][token] ?? DEFAULT_READER_COLORS[mode][token]
}

function rgbDistance(a: string, b: string): number {
  const channels = (hex: string) => [1, 3, 5].map((i) => Number.parseInt(toHex(hex).slice(i, i + 2), 16))
  const [x, y] = [channels(a), channels(b)]
  return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2])
}

describe("reader theme presets", () => {
  it.each(READER_THEME_PRESETS.flatMap((preset) => MODES.map((mode) => [preset.id, mode, preset] as const)))(
    "%s in %s mode meets WCAG AA for every pair the editor checks",
    (_id, mode, preset) => {
      for (const [fg, bg] of READER_CONTRAST_PAIRS) {
        expect(contrastRatio(color(preset, mode, fg), color(preset, mode, bg)), `${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5)
      }
    },
  )

  it.each(READER_THEME_PRESETS.filter((preset) => preset.id !== "neutral").map((preset) => [preset.id, preset] as const))(
    "%s gives the dock its own surface in light mode",
    (_id, preset) => {
      const surface = color(preset, "light", "popover")
      expect(rgbDistance(surface, DEFAULT_READER_COLORS.light.popover)).toBeGreaterThanOrEqual(30)
      expect(rgbDistance(color(preset, "light", "accent"), surface)).toBeGreaterThanOrEqual(30)
    },
  )
})
