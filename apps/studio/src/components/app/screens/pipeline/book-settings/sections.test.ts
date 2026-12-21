import { describe, expect, it } from "vitest"
import { resolveBookSettingsSection } from "./sections"

describe("Book settings sections", () => {
  it("follows links to sections that moved", () => {
    expect(resolveBookSettingsSection("api-keys")).toBe("models")
    expect(resolveBookSettingsSection("history")).toBe("book-file")
  })

  it("opens the first section for a name it does not know", () => {
    expect(resolveBookSettingsSection("nope")).toBe("information")
    expect(resolveBookSettingsSection("languages")).toBe("languages")
  })
})
