import { describe, expect, it, vi } from "vitest"

vi.mock("@lingui/react/macro", () => ({ Trans: () => null, useLingui: () => ({ t: String }) }))

const { withoutMarkEmoji } = await import("./QuizCard")

describe("withoutMarkEmoji", () => {
  it("drops the ✅ / ❌ a written explanation starts with", () => {
    expect(withoutMarkEmoji("✅ Isso mesmo!")).toBe("Isso mesmo!")
    expect(withoutMarkEmoji("❌ Não é isso.")).toBe("Não é isso.")
    expect(withoutMarkEmoji("✔️ Right")).toBe("Right")
  })

  it("leaves other text alone", () => {
    expect(withoutMarkEmoji("Not quite ✅")).toBe("Not quite ✅")
    expect(withoutMarkEmoji("Plain")).toBe("Plain")
  })
})
