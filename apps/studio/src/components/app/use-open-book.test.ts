import { describe, expect, it, vi } from "vitest"

vi.mock("@lingui/core/macro", () => ({ msg: (strings: TemplateStringsArray) => ({ id: strings[0] }) }))
vi.mock("@tanstack/react-router", () => ({ useNavigate: () => vi.fn() }))

const { bookRoute, sharingRoute } = await import("./use-open-book")

describe("bookRoute", () => {
  it("opens the new screens by default", () => {
    expect(bookRoute("raven", "glossary", "new")).toEqual({ to: "/pipeline/$label/$step", params: { label: "raven", step: "glossary" } })
    expect(bookRoute("raven", "storyboard", "new")).toEqual({ to: "/pipeline/$label", params: { label: "raven" } })
    expect(bookRoute("raven", undefined, "new")).toEqual({ to: "/pipeline/$label", params: { label: "raven" } })
  })

  it("opens the Export window over the book, or the classic Export page", () => {
    expect(bookRoute("raven", "export", "new")).toEqual({ to: "/pipeline/$label/export", params: { label: "raven" } })
    expect(bookRoute("raven", "export", "classic")).toEqual({ to: "/books/$label/$step", params: { label: "raven", step: "export" } })
  })

  it("keeps the classic screen when the user picked it, or when the step has no new one", () => {
    expect(bookRoute("raven", "glossary", "classic").to).toBe("/books/$label/$step")
    expect(bookRoute("raven", "unknown", "new").to).toBe("/books/$label/$step")
  })

  it("opens sharing on the book's own screen, and on the comments when asked", () => {
    expect(bookRoute("raven", "publish", "new")).toEqual({ to: "/pipeline/$label/sharing", params: { label: "raven" }, search: {} })
    expect(sharingRoute("raven", "comments", "new")).toEqual({ to: "/pipeline/$label/sharing", params: { label: "raven" }, search: { tab: "comments" } })
    expect(sharingRoute("raven", "comments", "classic")).toEqual({ to: "/books/$label/$step", params: { label: "raven", step: "publish" } })
  })
})
