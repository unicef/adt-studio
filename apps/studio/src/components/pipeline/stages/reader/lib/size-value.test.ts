import { describe, expect, it } from "vitest"
import { READER_ICON_PX, READER_TEXT_PX } from "@adt/types"
import { formatSize, parseSize, type SizeScale } from "./size-value"

const text: SizeScale = { presets: READER_TEXT_PX, unit: "px", min: 8, max: 32 }
const icon: SizeScale = { presets: READER_ICON_PX, unit: "px", min: 12, max: 64 }

describe("size values", () => {
  it("shows presets and custom values with their unit", () => {
    expect(formatSize(undefined, text)).toBe("16px")
    expect(formatSize("lg", icon)).toBe("32px")
    expect(formatSize(28, icon)).toBe("28px")
  })

  it("turns typed values into a preset when they match one, else a number", () => {
    expect(parseSize("18px", text)).toBe("lg")
    expect(parseSize(" 17 ", text)).toBe(17)
    expect(parseSize("28px", icon)).toBe(28)
    expect(parseSize("24", icon)).toBe("md")
  })

  it("rejects empty, non-numeric and out-of-range values", () => {
    expect(parseSize("", text)).toBeNull()
    expect(parseSize("big", text)).toBeNull()
    expect(parseSize("40px", text)).toBeNull()
    expect(parseSize("8px", icon)).toBeNull()
  })
})
