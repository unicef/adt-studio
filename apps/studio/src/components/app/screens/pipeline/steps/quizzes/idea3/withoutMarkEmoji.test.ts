import { describe, expect, it, vi } from "vitest"

vi.mock("@lingui/react/macro", () => ({ Trans: () => null, useLingui: () => ({ t: String }) }))

const { withoutMarkEmoji } = await import("./QuizCard")

describe("withoutMarkEmoji", () => {
  it("drops the ✅ / ❌ a written explanation starts with", () => {
    expect(withoutMarkEmoji("✅ Isso mesmo!")).toBe("Isso mesmo!")
    expect(withoutMarkEmoji("❌ Não é isso.")).toBe("Não é isso.")
    expect(withoutMarkEmoji("✔️ Right")).toBe("Right")
  })

  it("drops it after a leading space, with a variation selector, or as a plain check", () => {
    expect(withoutMarkEmoji("  ✅ Yes! That is it.")).toBe("Yes! That is it.")
    expect(withoutMarkEmoji("\u2705\uFE0F Yes")).toBe("Yes")
    expect(withoutMarkEmoji("\u2716\uFE0E No")).toBe("No")
    expect(withoutMarkEmoji("❌Not quite.")).toBe("Not quite.")
    expect(withoutMarkEmoji("✓ Right")).toBe("Right")
    expect(withoutMarkEmoji("✗ Wrong")).toBe("Wrong")
  })

  it("matches the lab quiz mock's explanations", () => {
    expect(withoutMarkEmoji("✅ Yes! That is what these pages are about.")).toBe("Yes! That is what these pages are about.")
    expect(withoutMarkEmoji("❌ Not quite. Look again at the pages before this question.")).toBe("Not quite. Look again at the pages before this question.")
  })

  it("leaves other text alone", () => {
    expect(withoutMarkEmoji("Not quite ✅")).toBe("Not quite ✅")
    expect(withoutMarkEmoji("Plain")).toBe("Plain")
  })
})
