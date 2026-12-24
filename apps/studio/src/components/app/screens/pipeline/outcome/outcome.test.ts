import { describe, expect, it, vi } from "vitest"
import { TriangleAlert } from "lucide-react"

// The root vitest config has no Lingui macro transform: stub the macros these modules import.
vi.mock("@lingui/core/macro", () => ({ msg: (strings: TemplateStringsArray) => ({ id: strings.join("") }), plural: () => "" }))
vi.mock("@lingui/react/macro", () => ({ useLingui: () => ({ t: (strings: TemplateStringsArray) => strings.join("") }) }))

const { causeOf, pagesIn, hasItemMarks } = await import("./describeOutcome")
const { looksStopped, outcomePriority } = await import("./outcome")

const pages = [
  { pageId: "pg001", pageNumber: 1 },
  { pageId: "pg008009", pageNumber: 8 },
  { pageId: "pg012013", pageNumber: 12 },
]

describe("causeOf", () => {
  it("reads the cause from the raw text", () => {
    expect(causeOf("429 Too Many Requests (rate_limit_exceeded)")).toBe("busy")
    expect(causeOf("Rate limit reached for model")).toBe("busy")
    expect(causeOf("The PDF is protected by a password")).toBe("pdf")
    expect(causeOf("401 Unauthorized: invalid api key")).toBe("key")
    expect(causeOf("Incorrect API key provided")).toBe("key")
    expect(causeOf("could not parse the response")).toBe("unknown")
  })
})

describe("pagesIn", () => {
  it("names the pages in the text, spreads included, each once", () => {
    const found = pagesIn("pg012013: 429\npg008009: 429\npg012013: again", pages)
    expect(found.ids).toEqual(["pg012013", "pg008009"])
    expect(found.pages.map((page) => page.pageNumber)).toEqual([12, 8])
  })

  it("matches a single page id to the spread that holds it", () => {
    expect(pagesIn("pg009 failed", pages).pages.map((page) => page.pageId)).toEqual(["pg008009"])
  })

  it("keeps cause and scope apart: a 429 that names pages still has its pages (gap 1)", () => {
    const text = "pg001: 429 Too Many Requests"
    expect(causeOf(text)).toBe("busy")
    expect(pagesIn(text, pages).pages).toHaveLength(1)
  })
})

describe("hasItemMarks", () => {
  it("marks only stages that save page by page", () => {
    expect(hasItemMarks("captions")).toBe(true)
    expect(hasItemMarks("storyboard")).toBe(true)
    expect(hasItemMarks("glossary")).toBe(false)
    expect(hasItemMarks("quizzes")).toBe(false)
  })
})

describe("outcomePriority", () => {
  const make = (kind: "setup" | "failed" | "busy" | "partial" | "stopped" | "stale" | "nothing") => ({ kind, icon: TriangleAlert })
  it("picks by the fixed order and counts the rest", () => {
    const { outcome, others } = outcomePriority([make("nothing"), make("stale"), make("partial"), null, make("setup")])
    expect(outcome?.kind).toBe("setup")
    expect(others).toBe(3)
  })

  it("is empty when nothing applies", () => {
    expect(outcomePriority([null, undefined])).toEqual({ outcome: null, others: 0 })
  })

  it("puts a failure before a stop and a stop before nothing-found", () => {
    expect(outcomePriority([make("nothing"), make("stopped")]).outcome?.kind).toBe("stopped")
    expect(outcomePriority([make("stopped"), make("busy")]).outcome?.kind).toBe("busy")
    expect(outcomePriority([make("busy"), make("failed")]).outcome?.kind).toBe("failed")
  })
})

describe("looksStopped", () => {
  const idle = { hasOutput: true, task: false, sourceChanged: false, cancelled: false }
  it("is an idle stage with some results, or one the person cancelled", () => {
    expect(looksStopped(idle)).toBe(true)
    expect(looksStopped({ ...idle, task: true })).toBe(false)
    expect(looksStopped({ ...idle, hasOutput: false, cancelled: true })).toBe(true)
  })

  it("is not a finished stage whose book changed since", () => {
    expect(looksStopped({ ...idle, sourceChanged: true })).toBe(false)
    expect(looksStopped({ ...idle, hasOutput: false, sourceChanged: true, cancelled: true })).toBe(true)
  })
})
