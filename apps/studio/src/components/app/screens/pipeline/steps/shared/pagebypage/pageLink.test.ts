import { describe, expect, it } from "vitest"
import { pageLinkStep } from "./pageLink"

describe("pageLinkStep — a page link on a page-by-page results screen", () => {
  it("does nothing without a page link", () => {
    expect(pageLinkStep(null, ["pg001"], true)).toBe("none")
  })

  it("waits for the pages, then scrolls to the linked page", () => {
    expect(pageLinkStep("pg008009", null, true)).toBe("wait")
    expect(pageLinkStep("pg008009", ["pg001", "pg008009"], true)).toBe("go")
  })

  it("drops a link to a page the screen doesn't list", () => {
    expect(pageLinkStep("pg099", ["pg001", "pg008009"], true)).toBe("drop")
  })

  it("a screen with no page to land on (Glossary, Quizzes) drops the link at once", () => {
    expect(pageLinkStep("pg008009", null, false)).toBe("drop")
    expect(pageLinkStep("pg008009", ["pg008009"], false)).toBe("drop")
  })
})
