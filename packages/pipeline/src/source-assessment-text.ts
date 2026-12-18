import type { SourceAssessment, SourceFinding, SourceFindingKind, SourceRecommendation, SourceSeverity } from "@adt/types"

/**
 * English rendering of a source assessment (SPEC-0021, §CLI) for `extract-report`.
 * Studio does not use it: it renders the node through its own Lingui catalogs.
 * The titles are Studio's English ones, so both name a finding alike.
 */
const TITLES: Record<SourceFindingKind, string> = {
  "text-layer-empty": "Pages without a text layer",
  "ink-without-text": "Content without text",
  "blank-page": "Blank page",
  "text-unmapped-glyphs": "Characters that cannot be read",
  "script-mismatch": "Text in another script",
  "hidden-text-layer": "Hidden text layer",
  "mixed-page-types": "Scanned and digital pages mixed",
  "raster-overlay-split": "Picture split into overlapping images",
  "raster-tiles": "Picture cut into tiles",
  "raster-occluded": "Possibly partly covered image",
  "figure-render-holes": "Figure with missing images",
  "whole-page-figure": "Full-page images",
  "low-resolution-raster": "Low-resolution images",
  "needs-convert-colorspace": "Print colors converted",
  "layered-artwork": "Layered artwork",
  "image-decode-failed": "Images that could not be extracted",
  "duplicate-images": "Repeated images",
  "page-geometry": "Page size or orientation varies",
  "spreads-unmarked": "Possible two-page spreads",
  "watermark-detected": "Watermark",
  "pdf-encrypted": "Restricted PDF",
  "optional-content": "PDF layers",
  "pdf-container": "Form or portfolio PDF",
  "book-scale": "Large book",
  "shape-flood": "Very complex page",
}

const ACTIONS: Record<Extract<SourceRecommendation, { type: "action" }>["action"], ((params: Record<string, unknown>) => string) | null> = {
  "get-text-pdf": () => "if you can, get a PDF exported from the original document, with real text",
  "figure-cleanup": () => "check the figures on these pages and correct them by hand where needed",
  "mark-spreads": () => "mark these pages as spreads (spread_pairs in the book's config.yaml, or the spread review in Studio)",
  "normalise-pages": () => "if pages look wrong, get a PDF whose pages all have the same size and orientation",
  "trim-page-range": (params) => `set the page range to ${String(params.start)}–${String(params.end)} (start_page, end_page) to leave this page out`,
  none: null,
}

const SEVERITY_ORDER: Record<SourceSeverity, number> = { critical: 0, warning: 1, info: 2 }
const MAX_LISTED_PAGES = 5

function listPages(pageIds: readonly string[]): string {
  const more = pageIds.length > MAX_LISTED_PAGES ? `, … and ${pageIds.length - MAX_LISTED_PAGES} more` : ""
  return `${pageIds.slice(0, MAX_LISTED_PAGES).join(", ")}${more}`
}

/** The recommendation in words, or null when there is nothing to do. */
export function formatSourceRecommendation(recommendation: SourceRecommendation): string | null {
  if (recommendation.type === "setting") {
    return recommendation.value === undefined
      ? `check ${recommendation.key} in the book's config.yaml`
      : `set ${recommendation.key}: ${String(recommendation.value)} in the book's config.yaml`
  }
  const text = ACTIONS[recommendation.action]
  return text ? text(recommendation.params ?? {}) : null
}

/**
 * "Not fully assessed on N page(s): …", with why and the kinds. Kinds that miss
 * the same input on the same pages share one clause, so a book read without
 * signals gives one list of pages, not one per kind.
 */
export function formatSourceIncomplete(summary: Pick<SourceAssessment["summary"], "incomplete" | "incompletePages">): string {
  const clauses = new Map<string, { reason: string; pageIds: readonly string[]; kinds: SourceFindingKind[] }>()
  for (const entry of summary.incomplete) {
    // A book-scoped entry (pageIds: []) is a document kind whose reads are missing.
    const reason = entry.reason === "budget" ? "work budget" : entry.pageIds.length === 0 ? "no document reads" : "no signals"
    const key = JSON.stringify([reason, entry.pageIds])
    const clause = clauses.get(key) ?? { reason, pageIds: entry.pageIds, kinds: [] }
    clauses.set(key, clause)
    clause.kinds.push(entry.kind)
  }
  const text = [...clauses.values()].map(({ reason, pageIds, kinds }) => {
    const where = pageIds.length > 0 ? ` on ${pageIds.length} page(s) (${listPages(pageIds)})` : ""
    return `${reason}${where} for ${kinds.join(", ")}`
  })
  return `Not fully assessed on ${summary.incompletePages} page(s): ${text.join("; ")}`
}

/**
 * One line per group of findings that share kind, severity and recommendation,
 * as the panel groups them, the most severe first: "! source <severity> <kind>
 * on N page(s) (…): <title> → <recommendation>". A warning or a critical is
 * marked "!", an info "-".
 */
export function formatSourceFindings(findings: readonly SourceFinding[]): string[] {
  const groups = new Map<string, { kind: SourceFindingKind; severity: SourceSeverity; recommendation: SourceRecommendation; pageIds: string[] }>()
  for (const finding of findings) {
    const key = JSON.stringify([finding.kind, finding.severity, finding.recommendation])
    let group = groups.get(key)
    if (!group) {
      group = { kind: finding.kind, severity: finding.severity, recommendation: finding.recommendation, pageIds: [] }
      groups.set(key, group)
    }
    for (const pageId of finding.pageIds) if (!group.pageIds.includes(pageId)) group.pageIds.push(pageId)
  }
  return [...groups.values()]
    .sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity])
    .map((group) => {
      const where = group.pageIds.length > 0 ? ` on ${group.pageIds.length} page(s) (${listPages([...group.pageIds].sort())})` : ""
      const recommendation = formatSourceRecommendation(group.recommendation)
      const title = TITLES[group.kind]
      return `${group.severity === "info" ? "-" : "!"} source ${group.severity} ${group.kind}${where}: ${title}${recommendation ? ` → ${recommendation}` : ""}`
    })
}
