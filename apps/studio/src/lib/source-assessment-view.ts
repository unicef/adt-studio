import { SOURCE_SEVERITY_ORDER, type ExtractRerunStatus, type SourceAssessment, type SourceFinding, type SourceSeverity } from "@adt/types"
import type { SourceAssessmentResponse } from "@/api/client"

/**
 * What the Source quality panel shows for a read of the assessment (SPEC-0021,
 * §Studio). One state replaces the assessment instead of annotating it: when the
 * pages changed, nothing of the stored version is shown as current.
 */
export type SourcePanelState =
  | { kind: "not-assessed" }
  | { kind: "pages-changed"; assessment: SourceAssessment }
  | { kind: "assessed"; assessment: SourceAssessment; olderRules: boolean; differentSettings: boolean }

export function sourcePanelState(read: SourceAssessmentResponse): SourcePanelState {
  if (!read.assessment) return { kind: "not-assessed" }
  if (read.freshness === "pages-changed") return { kind: "pages-changed", assessment: read.assessment }
  return {
    kind: "assessed",
    assessment: read.assessment,
    olderRules: read.assessedWith?.olderRules === true,
    differentSettings: read.assessedWith?.differentSettings === true,
  }
}

/**
 * What the Extract entry of the sidebar shows: the problems that need attention
 * (warnings and criticals, each problem once, as the panel's rows), how many pages were not fully assessed, or only that
 * the pages changed. Null while there is nothing to show from the assessment.
 */
export interface SourceSidebarMark {
  /** Null when the pages changed: no count of that version is shown. */
  count: number | null
  /** Null unless the coverage is partial; it can be set with a count of zero. */
  partialPages: number | null
  pagesChanged: boolean
}

export function sourceSidebarMark(read: SourceAssessmentResponse | undefined): SourceSidebarMark | null {
  const state = read ? sourcePanelState(read) : null
  if (!state || state.kind === "not-assessed") return null
  if (state.kind === "pages-changed") return { count: null, partialPages: null, pagesChanged: true }
  const { coverage, incompletePages } = state.assessment.summary
  const problems = sourceProblems(state.assessment.findings)
  const count = problems.warning.count + problems.critical.count
  const partialPages = coverage === "partial" ? incompletePages : null
  return count === 0 && partialPages === null ? null : { count, partialPages, pagesChanged: false }
}

const rank = (severity: SourceSeverity) => SOURCE_SEVERITY_ORDER.indexOf(severity)

/** The findings with the most severe first; findings of one severity keep the order the assessment gave them (the sort is stable). */
export function bySeverity<T extends Pick<SourceFinding, "severity">>(findings: readonly T[]): T[] {
  return [...findings].sort((a, b) => rank(b.severity) - rank(a.severity))
}

/**
 * The findings that the panel shows as one row: the same kind, the same severity
 * and the same recommendation. The figure rules report one finding per page, so a
 * book can have the same problem on most of its pages; a row per finding would
 * repeat one title and one recommendation for each of them.
 */
export interface SourceFindingGroup {
  key: string
  kind: SourceFinding["kind"]
  severity: SourceSeverity
  recommendation: SourceFinding["recommendation"]
  /** In the order the assessment gave them. */
  findings: SourceFinding[]
  /** Every page the findings name, once each, in the order they first appear. */
  pageIds: string[]
}

/** The findings as groups, the most severe first; groups of one severity keep the order of their first finding. */
export function groupFindings(findings: readonly SourceFinding[]): SourceFindingGroup[] {
  const groups = new Map<string, SourceFindingGroup>()
  for (const finding of bySeverity(findings)) {
    const key = [finding.kind, finding.severity, JSON.stringify(finding.recommendation)].join("|")
    const group = groups.get(key)
    if (group) {
      group.findings.push(finding)
      group.pageIds.push(...finding.pageIds.filter((pageId) => !group.pageIds.includes(pageId)))
    } else {
      groups.set(key, { key, kind: finding.kind, severity: finding.severity, recommendation: finding.recommendation, findings: [finding], pageIds: [...new Set(finding.pageIds)] })
    }
  }
  return [...groups.values()]
}

/** One severity's problems: how many rows the panel shows, and on how many pages (a problem of the whole book names none). */
export interface SourceProblemCount {
  count: number
  pages: number
}

/**
 * The problems of each severity: one per row of the panel (groupFindings), so the
 * cards, the sidebar and the Extract pill all count what the user acts on. The
 * page rules report one finding per page; `summary.counts` counts those.
 */
export function sourceProblems(findings: readonly SourceFinding[]): Record<SourceSeverity, SourceProblemCount> {
  const result: Record<SourceSeverity, { count: number; pages: Set<string> }> = {
    info: { count: 0, pages: new Set() }, warning: { count: 0, pages: new Set() }, critical: { count: 0, pages: new Set() },
  }
  for (const group of groupFindings(findings)) {
    result[group.severity].count += 1
    for (const pageId of group.pageIds) result[group.severity].pages.add(pageId)
  }
  const out = (severity: SourceSeverity) => ({ count: result[severity].count, pages: result[severity].pages.size })
  return { info: out("info"), warning: out("warning"), critical: out("critical") }
}

type SettingKey = Extract<SourceFinding["recommendation"], { type: "setting" }>["key"]

/**
 * How a recommended setting is applied (decision 33, AC-41):
 * - `replace`: the book can be extracted again with the new setting;
 * - `part`: the setting is fixed by the book this part was split from;
 * - `run-active`: a run is in progress, and what the book allows is known when it ends;
 * - `new-book`: the book can no longer be extracted again;
 * - `in-place`, `in-place-segmentation`: the setting is saved on this book, whatever it holds.
 */
export type SettingNote = "replace" | "part" | "run-active" | "new-book" | "in-place" | "in-place-segmentation"

/** Settings the rules read that are saved without an extraction. Every other setting takes effect only when the book is extracted again. */
const IN_PLACE: Partial<Record<SettingKey, SettingNote>> = {
  editing_language: "in-place",
  "image_filters.segmentation": "in-place-segmentation",
}

/**
 * The note for a `setting` recommendation: chosen by the setting first, and only
 * then by the book. Null while step status has not said what the book allows.
 */
export function settingNote(key: SettingKey, book: { extractRerun: ExtractRerunStatus | undefined; isPart: boolean }): SettingNote | null {
  const inPlace = IN_PLACE[key]
  if (inPlace) return inPlace
  if (book.extractRerun?.actions.includes("replace")) return "replace"
  if (book.isPart) return "part"
  if (!book.extractRerun) return null
  return book.extractRerun.blockedReason === "run-active" ? "run-active" : "new-book"
}
