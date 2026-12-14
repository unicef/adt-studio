import { describe, expect, it, vi } from "vitest"

vi.mock("@lingui/core/macro", () => ({ msg: (parts: TemplateStringsArray) => ({ id: parts.join("") }) }))
const { BOOK_SETTINGS_SECTION_BY_KEY, bookSettingsWidth } = await import("./nav")

describe("bookSettingsWidth", () => {
  it("gives Models the wide column its table needs, like Settings → Models", () => {
    expect(bookSettingsWidth(BOOK_SETTINGS_SECTION_BY_KEY.models)).toBe("max-w-[1240px]")
  })

  it("keeps the other sections in the reading column", () => {
    for (const key of ["information", "api-keys", "history"]) expect(bookSettingsWidth(BOOK_SETTINGS_SECTION_BY_KEY[key])).toBe("max-w-[860px]")
    expect(bookSettingsWidth(undefined)).toBe("max-w-[860px]")
  })
})
