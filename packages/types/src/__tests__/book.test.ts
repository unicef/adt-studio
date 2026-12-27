import { describe, expect, it } from "vitest"
import { BookSummary, parseBookLabel } from "../book.js"

describe("parseBookLabel", () => {
  it("returns valid labels", () => {
    expect(parseBookLabel("valid-book_1.2")).toBe("valid-book_1.2")
  })

  it("includes zod issue details for invalid labels", () => {
    expect(() => parseBookLabel("../escape")).toThrow(
      "Label must be filesystem-safe"
    )
  })
})

describe("BookSummary.sourceReadiness", () => {
  const summary = {
    label: "book",
    title: null,
    authors: [],
    publisher: null,
    languageCode: null,
    pageCount: 3,
    hasSourcePdf: true,
    projectId: "3f2c1e0a-6b7d-4c8e-9f10-a1b2c3d4e5f6",
    sourceKind: "pdf",
    workingSource: "pdf",
    sourceFingerprint: null,
    needsRebuild: false,
    rebuildReason: null,
    completedStages: [],
    createdAt: "2026-11-23T00:00:00.000Z",
    modifiedAt: "2026-11-23T00:00:00.000Z",
    part: null,
    split: null,
  }

  it("stays optional", () => {
    const parsed = BookSummary.parse(summary)
    expect(parsed.sourceReadiness).toBeUndefined()
  })

  it("carries the grade together with its coverage", () => {
    const sourceReadiness = { readiness: "degraded", coverage: "partial" }
    expect(BookSummary.parse({ ...summary, sourceReadiness }).sourceReadiness).toEqual(sourceReadiness)
  })

  it("rejects a grade without coverage, and unknown values", () => {
    expect(BookSummary.safeParse({ ...summary, sourceReadiness: { readiness: "ready" } }).success).toBe(false)
    expect(BookSummary.safeParse({ ...summary, sourceReadiness: { coverage: "complete" } }).success).toBe(false)
    expect(BookSummary.safeParse({ ...summary, sourceReadiness: { readiness: "good", coverage: "complete" } }).success).toBe(false)
    expect(BookSummary.safeParse({ ...summary, sourceReadiness: { readiness: "ready", coverage: "none" } }).success).toBe(false)
  })
})
