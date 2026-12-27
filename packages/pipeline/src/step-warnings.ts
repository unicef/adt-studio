import type { StepWarning } from "@adt/types"
import { persistedStepWarnings } from "@adt/storage"

/**
 * English rendering of a step's warnings (SPEC-0021, §Step warnings) for the
 * CLI, the server log and any reader of the plain `message`. Studio does not
 * use it: it renders the typed warnings through its own Lingui catalogs.
 */
// "Completed with …", never "Completed — …": that prefix belongs to the frozen
// legacy skip message, which only an older app's text may match.
const COMPLETED_PREFIX = "Completed with "
const MAX_LISTED_PAGES = 5
const MAX_UNREADABLE_PAGE_IDS = 20

function clause(warning: StepWarning): string {
  switch (warning.kind) {
    case "pages-skipped":
      return `${warning.count} page(s) skipped${warning.pageIds?.length ? `: ${listPages(warning.pageIds)}` : ""}`
    case "pages-unchanged": {
      const listed = warning.pages.slice(0, MAX_LISTED_PAGES).map((page) => `${page.pageId} (${page.error})`)
      const more = warning.pages.length > MAX_LISTED_PAGES ? `, … and ${warning.pages.length - MAX_LISTED_PAGES} more` : ""
      return `${warning.pages.length} page(s) kept their extracted images unchanged after a failure: ${listed.join(", ")}${more}`
    }
    case "summary-missing":
      return `no book summary after a failure: ${warning.error}`
    case "sectioning-unreadable":
      // The page ids follow the sentence, in the text released apps wrote (`releasedUnreadableText`).
      return "unreadable sectioning input"
    case "source-assessment": {
      const partial = warning.incompletePages > 0 ? `, not fully assessed on ${warning.incompletePages} page(s)` : ""
      return `source assessment: ${warning.warning} warning(s), ${warning.critical} critical${partial}`
    }
    case "source-assessment-outdated":
      return "an outdated source assessment (the pages changed after it)"
  }
}

function listPages(pageIds: string[]): string {
  const more = pageIds.length > MAX_LISTED_PAGES ? `, … and ${pageIds.length - MAX_LISTED_PAGES} more` : ""
  return `${pageIds.slice(0, MAX_LISTED_PAGES).join(", ")}${more}`
}

/**
 * The text v0.11.0 wrote as the whole message of a `page-sectioning` step with
 * unreadable input. Scripts and an older Studio find it by searching for the
 * code, so the rendering below still contains it, after a leading sentence
 * that keeps it from matching the anchored legacy pattern.
 */
function releasedUnreadableText(warning: Extract<StepWarning, { kind: "sectioning-unreadable" }>): string {
  return `SECTIONING_INPUT_UNREADABLE: ${warning.pageIds.join(", ")}; total=${warning.total}`
}

/**
 * The warning for a page step that finished after skipping pages, naming them
 * in page order (AC-30). Pages are skipped in the order they fail, so the ids
 * are sorted as text: ids are zero-padded (`pg004`, and `pg002003` for a
 * spread), which makes text order page order below 1,000 pages. A numeric
 * sort would put a spread after every single page.
 */
export function pagesSkippedWarning(skipped: Iterable<string> | undefined): StepWarning | undefined {
  const pageIds = [...(skipped ?? [])].sort()
  return pageIds.length > 0 ? { kind: "pages-skipped", count: pageIds.length, pageIds } : undefined
}

/**
 * The warning for a Page Sectioning step that finished with input pages it
 * could not read (AC-39): the first 20 ids and the full count. The caller
 * passes the ids in the book's page order, which is the order kept.
 */
export function sectioningUnreadableWarning(unreadableInPageOrder: Iterable<string>): StepWarning | undefined {
  const pageIds = [...unreadableInPageOrder]
  return pageIds.length > 0
    ? { kind: "sectioning-unreadable", pageIds: pageIds.slice(0, MAX_UNREADABLE_PAGE_IDS), total: pageIds.length }
    : undefined
}

/** One line for all of a step's warnings, or undefined when it has none. */
export function formatStepWarnings(warnings: StepWarning[] | undefined): string | undefined {
  if (!warnings || warnings.length === 0) return undefined
  const sentence = `${COMPLETED_PREFIX}${warnings.map(clause).join("; ")}.`
  const released = warnings.flatMap((warning) => (warning.kind === "sectioning-unreadable" ? [releasedUnreadableText(warning)] : []))
  return [sentence, ...released].join(" ")
}

/**
 * Record a step's completion in `step_runs`. The CLI DAG and the API runner
 * both persist through this helper, so a completion is stored the same way
 * whoever ran the step: the envelope holds the persisted warnings only, and
 * the stored message renders only those. A derived warning travels on the
 * event and is computed again on read; no stored text carries its counts.
 */
export function persistStepCompletion(
  storage: { markStepCompleted(step: string, message?: string, warnings?: StepWarning[]): void },
  event: { step: string; message?: string; warnings?: StepWarning[] },
): void {
  const persisted = persistedStepWarnings(event.warnings)
  const message = event.warnings?.length ? formatStepWarnings(persisted) : event.message
  storage.markStepCompleted(event.step, message, persisted)
}
