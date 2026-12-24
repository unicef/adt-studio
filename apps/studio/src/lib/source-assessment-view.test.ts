import { describe, expect, it } from "vitest"
import type { SourceAssessment, SourceFinding, SourceRecommendation } from "@adt/types"
import type { SourceAssessmentResponse } from "@/api/client"
import type { ExtractRerunStatus } from "@adt/types"
import { bySeverity, groupFindings, settingNote, sourcePanelState, sourceProblems, sourceSidebarMark } from "./source-assessment-view"

const NO_ACTION: SourceRecommendation = { type: "action", action: "none" }
const problem = (kind: SourceFinding["kind"], severity: SourceFinding["severity"], pageIds: string[]): SourceFinding =>
  ({ id: `${kind}:${pageIds.join()}`, kind, severity, pageIds, params: {}, evidence: [], recommendation: NO_ACTION })
/** Two warning findings of one problem, one critical and one info: 2 problems to check, 3 findings. */
const FINDINGS = [
  problem("raster-overlay-split", "warning", ["pg001"]), problem("raster-overlay-split", "warning", ["pg002"]),
  problem("text-layer-empty", "critical", ["pg003"]), problem("blank-page", "info", ["pg004"]),
]
const assessment = (summary: Partial<SourceAssessment["summary"]> = {}, findings: SourceFinding[] = FINDINGS): SourceAssessment => ({
  summary: { counts: { info: 1, warning: 2, critical: 1 }, coverage: "complete", incompletePages: 0, ...summary },
  findings,
}) as unknown as SourceAssessment
const read = (over: Partial<SourceAssessmentResponse> = {}): SourceAssessmentResponse => ({
  version: 1, assessment: assessment(), freshness: "current", assessedWith: { olderRules: false, differentSettings: false }, ...over,
})

describe("sourcePanelState", () => {
  it("is not-assessed for a book without an assessment", () => {
    expect(sourcePanelState({ version: null, assessment: null, freshness: null, assessedWith: null })).toEqual({ kind: "not-assessed" })
  })

  it("AC-43: when the pages changed, that replaces the assessment whatever it was assessed with", () => {
    const state = sourcePanelState(read({ freshness: "pages-changed", assessedWith: { olderRules: true, differentSettings: true } }))
    expect(state.kind).toBe("pages-changed")
    expect(state).not.toHaveProperty("olderRules")
  })

  it("carries what a current assessment was assessed with", () => {
    expect(sourcePanelState(read())).toMatchObject({ kind: "assessed", olderRules: false, differentSettings: false })
    expect(sourcePanelState(read({ assessedWith: { olderRules: true, differentSettings: false } }))).toMatchObject({ olderRules: true, differentSettings: false })
    expect(sourcePanelState(read({ assessedWith: { olderRules: false, differentSettings: true } }))).toMatchObject({ olderRules: false, differentSettings: true })
    // An older server does not send the field: nothing is claimed.
    expect(sourcePanelState(read({ assessedWith: null }))).toMatchObject({ kind: "assessed", olderRules: false, differentSettings: false })
  })
})

describe("sourceProblems", () => {
  it("counts each problem once, with the pages its findings name", () => {
    const book = { ...problem("book-scale", "warning", []), recommendation: NO_ACTION }
    // A second recommendation is a second problem of the same kind.
    const other = { ...problem("raster-overlay-split", "warning", ["pg002", "pg005"]), recommendation: { type: "action", action: "figure-cleanup" } as SourceRecommendation }
    expect(sourceProblems([...FINDINGS, book, other])).toEqual({
      critical: { count: 1, pages: 1 },
      // pg001 and pg002, and pg005: a page two problems name counts once; a book-wide problem names none.
      warning: { count: 3, pages: 3 },
      info: { count: 1, pages: 1 },
    })
    expect(sourceProblems([])).toEqual({ critical: { count: 0, pages: 0 }, warning: { count: 0, pages: 0 }, info: { count: 0, pages: 0 } })
  })
})

describe("sourceSidebarMark", () => {
  it("AC-18: a book whose only finding is shape-flood (information) gets no mark, but partial coverage still shows", () => {
    const flood = [problem("shape-flood", "info", ["pg001"])]
    const counts = { info: 1, warning: 0, critical: 0 }
    // A complex page alone is nothing to check.
    expect(sourceSidebarMark(read({ assessment: assessment({ counts }, flood) }))).toBeNull()
    // Not fully assessed: the mark says so, with no problem counted.
    expect(sourceSidebarMark(read({ assessment: assessment({ counts, coverage: "partial", incompletePages: 4 }, flood) })))
      .toEqual({ count: 0, partialPages: 4, pagesChanged: false })
    // Beside a real warning, the warning is the one problem counted.
    const withWarning = [...flood, problem("raster-overlay-split", "warning", ["pg002"])]
    expect(sourceSidebarMark(read({ assessment: assessment({ counts: { info: 1, warning: 1, critical: 0 } }, withWarning) })))
      .toEqual({ count: 1, partialPages: null, pagesChanged: false })
  })

  it("AC-15: counts the problems to check (warnings and criticals), not the info ones, and each problem once", () => {
    // Three findings, but the warning is one problem on two pages: as many as the panel's rows.
    expect(sourceSidebarMark(read())).toEqual({ count: 2, partialPages: null, pagesChanged: false })
  })

  it("shows nothing while there is no read, no assessment, or nothing to check", () => {
    expect(sourceSidebarMark(undefined)).toBeNull()
    expect(sourceSidebarMark(read({ assessment: null, freshness: null, assessedWith: null }))).toBeNull()
    expect(sourceSidebarMark(read({ assessment: assessment({ counts: { info: 1, warning: 0, critical: 0 } }, FINDINGS.slice(3)) }))).toBeNull()
  })

  it("AC-32: partial coverage is marked with its pages, also with a count of zero", () => {
    expect(sourceSidebarMark(read({ assessment: assessment({ coverage: "partial", incompletePages: 7 }) })))
      .toEqual({ count: 2, partialPages: 7, pagesChanged: false })
    expect(sourceSidebarMark(read({ assessment: assessment({ counts: { info: 0, warning: 0, critical: 0 }, coverage: "partial", incompletePages: 7 }, []) })))
      .toEqual({ count: 0, partialPages: 7, pagesChanged: false })
    // Complete coverage has no marker, whatever the page count says.
    expect(sourceSidebarMark(read({ assessment: assessment({ coverage: "complete", incompletePages: 7 }) })))
      .toEqual({ count: 2, partialPages: null, pagesChanged: false })
  })

  it("AC-43: when the pages changed it shows no count of that version", () => {
    expect(sourceSidebarMark(read({ freshness: "pages-changed", assessment: assessment({ coverage: "partial", incompletePages: 7 }) })))
      .toEqual({ count: null, partialPages: null, pagesChanged: true })
  })
})

describe("severity order", () => {
  it("lists the most severe findings first and keeps the given order within a severity", () => {
    const findings = [
      { id: "a", severity: "info" }, { id: "b", severity: "critical" }, { id: "c", severity: "warning" },
      { id: "d", severity: "critical" }, { id: "e", severity: "info" }, { id: "f", severity: "warning" },
    ] as const
    expect(bySeverity(findings).map((finding) => finding.id)).toEqual(["b", "d", "c", "f", "a", "e"])
    expect(findings.map((finding) => finding.id)).toEqual(["a", "b", "c", "d", "e", "f"])
  })
})

describe("groupFindings", () => {
  const NONE: SourceRecommendation = { type: "action", action: "none" }
  const AUTO: SourceRecommendation = { type: "setting", key: "figure_extraction_mode", value: "auto" }
  const CLEANUP: SourceRecommendation = { type: "action", action: "figure-cleanup" }
  const finding = (id: string, kind: SourceFinding["kind"], severity: SourceFinding["severity"], pageIds: string[], recommendation = NONE): SourceFinding =>
    ({ id, kind, severity, pageIds, params: {}, evidence: [], recommendation })
  const shape = (findings: SourceFinding[]) => groupFindings(findings).map((group) => [group.kind, group.findings.map((item) => item.id), group.pageIds])

  it("AC-14: findings of one kind, severity and recommendation make one group, with every page they name", () => {
    expect(shape([
      finding("a", "raster-overlay-split", "warning", ["pg001"], AUTO),
      finding("b", "figure-render-holes", "warning", ["pg001"], AUTO),
      finding("c", "raster-overlay-split", "warning", ["pg006"], AUTO),
      finding("d", "text-layer-empty", "critical", ["pg001", "pg004"]),
      finding("e", "raster-overlay-split", "warning", ["pg007"], AUTO),
    ])).toEqual([
      // Most severe first; groups of one severity in the order of their first finding.
      ["text-layer-empty", ["d"], ["pg001", "pg004"]],
      ["raster-overlay-split", ["a", "c", "e"], ["pg001", "pg006", "pg007"]],
      ["figure-render-holes", ["b"], ["pg001"]],
    ])
  })

  it("keeps findings apart when the severity or the recommendation differs", () => {
    const groups = groupFindings([
      finding("a", "raster-overlay-split", "warning", ["pg001"], AUTO),
      finding("b", "raster-overlay-split", "warning", ["pg002"], CLEANUP),
      finding("c", "raster-overlay-split", "info", ["pg003"], AUTO),
      finding("d", "raster-overlay-split", "warning", ["pg004"], { type: "setting", key: "figure_extraction_mode", value: "auto" }),
    ])
    expect(groups.map((group) => [group.severity, group.recommendation, group.findings.map((item) => item.id)])).toEqual([
      ["warning", AUTO, ["a", "d"]],
      ["warning", CLEANUP, ["b"]],
      ["info", AUTO, ["c"]],
    ])
    expect(new Set(groups.map((group) => group.key)).size).toBe(3)
  })

  it("names a page once when two findings of a group name it", () => {
    const [group] = groupFindings([
      finding("a", "low-resolution-raster", "info", ["pg002", "pg003"]),
      finding("b", "low-resolution-raster", "info", ["pg003", "pg001"]),
    ])
    expect(group.pageIds).toEqual(["pg002", "pg003", "pg001"])
  })

  it("names a page once when one finding names it twice", () => {
    const [group] = groupFindings([finding("a", "low-resolution-raster", "info", ["pg002", "pg002", "pg004"])])
    expect(group.pageIds).toEqual(["pg002", "pg004"])
  })

  it("is empty for no findings", () => {
    expect(groupFindings([])).toEqual([])
  })
})

describe("settingNote", () => {
  const status = (over: Partial<ExtractRerunStatus>): ExtractRerunStatus => ({ actions: [], attemptId: null, contentToken: null, blockedReason: null, ...over })
  /** The three books of AC-41, as step status describes them. */
  const extractOnly = { extractRerun: status({ actions: ["replace"], contentToken: "t" }), isPart: false }
  const sectioned = { extractRerun: status({ blockedReason: "downstream-output" }), isPart: false }
  const part = { extractRerun: status({ blockedReason: "part-book" }), isPart: true }
  const EXTRACTION = ["figure_extraction_mode", "remove_watermarks"] as const
  const DOWNSTREAM = ["editing_language", "image_filters.segmentation"] as const

  it("AC-41: an extraction setting names Replace, the part's book or a new book", () => {
    for (const key of EXTRACTION) {
      expect(settingNote(key, extractOnly), key).toBe("replace")
      expect(settingNote(key, part), key).toBe("part")
      expect(settingNote(key, sectioned), key).toBe("new-book")
      // The other reasons a book cannot be extracted again need a new book too.
      for (const blockedReason of ["split-coordinator", "unrecognized-content", "extraction-inconsistent", "not-pdf-source"] as const) {
        expect(settingNote(key, { extractRerun: status({ blockedReason }), isPart: false }), blockedReason).toBe("new-book")
      }
      // A part is a part whichever reason step status gives for it, and with unfinished steps.
      for (const over of [{ blockedReason: "downstream-output" }, { blockedReason: "run-active" }, { actions: ["resume"] }] as const) {
        expect(settingNote(key, { extractRerun: status(over as Partial<ExtractRerunStatus>), isPart: true }), JSON.stringify(over)).toBe("part")
      }
      // A replace offered beside a resume is still a replace.
      expect(settingNote(key, { extractRerun: status({ actions: ["resume", "replace"], contentToken: "t" }), isPart: false })).toBe("replace")
    }
  })

  it("AC-41: a downstream setting is saved in place on every book", () => {
    const running = { extractRerun: status({ blockedReason: "run-active" }), isPart: false }
    for (const book of [extractOnly, sectioned, part, running, { extractRerun: undefined, isPart: false }]) {
      expect(settingNote("editing_language", book)).toBe("in-place")
      expect(settingNote("image_filters.segmentation", book)).toBe("in-place-segmentation")
    }
    expect(DOWNSTREAM).toHaveLength(2)
  })

  it("AC-41: an active run is a wait, not a new book", () => {
    for (const key of EXTRACTION) {
      expect(settingNote(key, { extractRerun: status({ blockedReason: "run-active" }), isPart: false }), key).toBe("run-active")
      // When the run ends, the note follows the new step status.
      expect(settingNote(key, extractOnly), key).toBe("replace")
      expect(settingNote(key, sectioned), key).toBe("new-book")
    }
  })

  it("says nothing about an extraction setting until step status is known, except on a part", () => {
    expect(settingNote("figure_extraction_mode", { extractRerun: undefined, isPart: false })).toBeNull()
    expect(settingNote("remove_watermarks", { extractRerun: undefined, isPart: true })).toBe("part")
  })
})
