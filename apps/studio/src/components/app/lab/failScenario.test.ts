import { describe, expect, it, vi } from "vitest"
import type { PageSummaryItem } from "@/api/client"

// The root vitest config has no Lingui macro transform: stub the macros the prerequisite table imports.
vi.mock("@lingui/core/macro", () => ({ msg: (strings: TemplateStringsArray) => ({ id: strings.join("") }), plural: () => "" }))

const { failScenario } = await import("./failScenario")

const page = (pageId: string, pictures: number) => ({ pageId, imageCount: pictures, keptImageCount: pictures }) as PageSummaryItem
const PAGES = [page("pg001", 1), page("pg002", 0), page("pg003", 1), page("pg004", 1), page("pg005", 0), page("pg006", 1)]

describe("failScenario (lab failsim)", () => {
  it("fails the stage's last step with the raw text for failed and busy", () => {
    const failed = failScenario("book", "glossary", "failed", PAGES)
    expect(failed?.status.stages).toEqual({ glossary: "error" })
    expect(failed?.status.runStatus).toBe("failed")
    expect(failScenario("book", "glossary", "busy", PAGES)?.status.error).toMatch(/429/)
  })

  it("names three real pages for a partial failure, pages with pictures for Image descriptions", () => {
    const text = failScenario("book", "captions", "partial", PAGES)?.status.error ?? ""
    const ids = text.match(/pg\d{3}/g) ?? []
    expect(ids.length).toBeGreaterThan(0)
    for (const id of ids) expect(["pg001", "pg003", "pg004", "pg006"]).toContain(id)
  })

  it("stops with a cancelled run, finds nothing with an empty output", () => {
    expect(failScenario("book", "quizzes", "stopped", PAGES)?.status.runStatus).toBe("cancelled")
    const nothing = failScenario("book", "toc", "nothing", PAGES)
    expect(nothing?.status.stages).toEqual({ toc: "done" })
    expect(nothing?.emptyOutput).toBe("toc")
  })

  it("sets up the missing AI access and the missing stage before a run", () => {
    expect(failScenario("book", "quizzes", "noai", PAGES)).toMatchObject({ noProviders: true, emptyOutput: "quizzes" })
    const prereq = failScenario("book", "speech", "prereq", PAGES)
    expect(prereq?.status.stages).toEqual({ speech: "idle", translate: "idle" })
    expect(failScenario("book", "captions", "prereq", PAGES)?.noRendering).toBe(true)
  })

  it("runs Accessibility check as the package stage and skips Sign language", () => {
    expect(failScenario("book", "validation", "failed", PAGES)?.status.stages).toEqual({ package: "error" })
    expect(failScenario("book", "sign-language", "failed", PAGES)).toBeNull()
  })
})
