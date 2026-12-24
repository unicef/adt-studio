import { describe, expect, it, vi } from "vitest"

vi.mock("@lingui/core/macro", () => ({ msg: (strings: TemplateStringsArray) => ({ id: strings[0] }) }))
vi.mock("@tanstack/react-router", () => ({ useNavigate: () => vi.fn() }))

const { bookRoute } = await import("./use-open-book")

describe("bookRoute", () => {
  it("opens the new screens by default", () => {
    expect(bookRoute("raven", "glossary", "new")).toEqual({ to: "/pipeline/$label/$step", params: { label: "raven", step: "glossary" } })
    expect(bookRoute("raven", "storyboard", "new")).toEqual({ to: "/pipeline/$label", params: { label: "raven" } })
    expect(bookRoute("raven", undefined, "new")).toEqual({ to: "/pipeline/$label", params: { label: "raven" } })
  })

  it("keeps the classic screen when the user picked it, or when the step has no new one", () => {
    expect(bookRoute("raven", "glossary", "classic").to).toBe("/books/$label/$step")
    expect(bookRoute("raven", "publish", "new")).toEqual({ to: "/books/$label/$step", params: { label: "raven", step: "publish" } })
  })
})
