import { describe, expect, it } from "vitest"
import { READER_ICON_PX, READER_TEXT_PERCENT } from "@adt/types"
import { formatSize, parseSize, type SizeScale } from "./size-value"

const text: SizeScale = { presets: READER_TEXT_PERCENT, unit: "%", min: 50, max: 200 }
const icon: SizeScale = { presets: READER_ICON_PX, unit: "px", min: 12, max: 64 }

describe("size values", () => {
  it("shows presets and custom values with their unit", () => {
    expect(formatSize(undefined, text)).toBe("100%")
    expect(formatSize("lg", icon)).toBe("32px")
    expect(formatSize(28, icon)).toBe("28px")
  })

  it("turns typed values into a preset when they match one, else a number", () => {
    expect(parseSize("115%", text)).toBe("lg")
    expect(parseSize(" 120 ", text)).toBe(120)
    expect(parseSize("28px", icon)).toBe(28)
    expect(parseSize("24", icon)).toBe("md")
  })

  it("rejects empty, non-numeric and out-of-range values", () => {
    expect(parseSize("", text)).toBeNull()
    expect(parseSize("big", text)).toBeNull()
    expect(parseSize("500%", text)).toBeNull()
    expect(parseSize("8px", icon)).toBeNull()
  })
})
