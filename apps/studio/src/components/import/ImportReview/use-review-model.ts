import { plural } from "@lingui/core/macro"
import { useLingui } from "@lingui/react/macro"
import {
  AlertCircle,
  Database,
  FileCode2,
  FileText,
  FolderPlus,
  Image,
  ListOrdered,
  Puzzle,
  Scissors,
  ShieldCheck,
  TriangleAlert,
  Type,
  type LucideIcon,
} from "lucide-react"
import type { AnyImportPreview, AdtBundleImportPreview } from "@/api/client"
import { isAdtBundleImportPreview, isPartImportPreview } from "@/api/client"
import { STAGE_LABEL_MESSAGES } from "@/components/pipeline/pipeline-i18n"
import type { FriendlyError } from "@/hooks/use-archive-error"
import { activityReviewKind } from "@/components/import/ActivityClassificationDialog/activity-labels"
import { FEATURES, featureStatus } from "./helpers"

export type Tone = "green" | "amber" | "red" | "blue"
export type CheckState = "ok" | "bad" | "warn" | "off"
export type ReviewMode = "ready" | "activity" | "repair" | "blocked"

/** A key number in the hero band; null marks a value that couldn't be read. */
export interface Stat { value: string | null; label: string; long?: boolean }
export interface Status { tone: Tone; icon: LucideIcon; title: string; text: string }
export interface Check { icon: LucideIcon; label: string; value: string; state: CheckState }
export interface Issue { file: string; text: string; code: string }
/** All the problems of one type: its name, what it means, how many were
 * found, a few examples, and how many more the list leaves out (the repair
 * request includes them all). */
export interface IssueGroup {
  code: string
  name: string
  description: string
  countLabel: string
  examples: Array<{ file: string; detail?: string }>
  moreLabel: string | null
}
/** One line of "Import will": done already, needs you before import, or
 * happens when you import (or later, for a part). */
export interface Step { title: string; text: string; state: "done" | "todo" | "later"; status: string }

export interface ReviewModel {
  mode: ReviewMode
  kind: "adt" | "backup" | "part"
  subtitle: string | null
  stats: Stat[]
  status: Status | null
  checks: Check[]
  issueGroups: IssueGroup[]
  /** In repair mode, the activity pages the import will ask about once the
   * files are fixed: the repair request already includes them. */
  activityNotice: Status | null
  steps: Step[]
  facts: Array<{ label: string; value: string }> | null
}

const STRUCTURE_CODES = new Set([
  "missing-editing-contract", "unsupported-editing-contract", "nested-page", "changed-page-structure",
  "missing-content-root", "multiple-content-roots", "missing-section", "multiple-sections",
  "missing-section-type", "missing-data-id", "duplicate-data-id", "cross-page-duplicate-data-id",
  "image-missing-data-id",
])
const FILE_CODES = new Set([
  "unexpected-bundle-entry", "unlisted-root-page", "remote-asset", "unsafe-asset", "unsupported-stylesheet",
  "unsupported-script", "unsupported-asset-location", "missing-asset",
])

export function languageName(code: string, locale: string): string {
  try {
    return new Intl.DisplayNames([locale], { type: "language" }).of(code) ?? code.toUpperCase()
  } catch {
    return code.toUpperCase()
  }
}

/** Turn any of the three preview kinds into what the review screen shows. */
export function useReviewModel(
  preview: AnyImportPreview,
  unresolvedActivityCount: number,
  validationError: FriendlyError | null,
  /** Activity pages already answered in the dialog. */
  decidedSectionIds: ReadonlySet<string>,
): ReviewModel {
  const { t, i18n } = useLingui()
  const locale = i18n?.locale ?? "en"

  /** A short name for each problem type: the heading of its group. */
  const issueNames: Record<string, string> = {
    "missing-editing-contract": t`Missing editing contract`,
    "unsupported-editing-contract": t`Unsupported editing contract`,
    "nested-page": t`Page inside a folder`,
    "unexpected-bundle-entry": t`File or folder outside the ADT layout`,
    "unlisted-root-page": t`Page outside the reading order`,
    "changed-page-structure": t`Page ids changed`,
    "interleaved-reading-order": t`Page sections split apart`,
    "missing-content-root": t`Missing #content element`,
    "multiple-content-roots": t`More than one #content element`,
    "missing-section": t`Missing main section`,
    "multiple-sections": t`More than one main section`,
    "missing-section-type": t`Section without a type`,
    "missing-data-id": t`Content without a data-id`,
    "duplicate-data-id": t`Repeated data-id with different content`,
    "cross-page-duplicate-data-id": t`data-id used on more than one page`,
    "image-missing-data-id": t`Image without a data-id`,
    "remote-asset": t`File loaded from the internet`,
    "unsafe-asset": t`File path outside the archive`,
    "unsupported-stylesheet": t`Custom stylesheet`,
    "unsupported-script": t`Unsupported script`,
    "unsupported-asset-location": t`Media outside the images folder`,
    "missing-asset": t`Missing file`,
  }
  /** What each problem type means, under its heading. */
  const issueDescriptions: Record<string, string> = {
    "missing-editing-contract": t`manifest.json has no editing contract, so ADT Studio can’t match pages to the book.`,
    "unsupported-editing-contract": t`manifest.json uses an editing contract version this ADT Studio doesn’t support.`,
    "nested-page": t`Page HTML must stay at the top level of the archive.`,
    "unexpected-bundle-entry": t`The archive contains a folder or file outside the standard ADT layout.`,
    "unlisted-root-page": t`An HTML page at the top of the archive isn’t in the book’s reading order (content/pages.json), so it can’t be imported.`,
    "changed-page-structure": t`The page’s element ids no longer match the page lists in manifest.json and content/pages.json.`,
    "interleaved-reading-order": t`Sections of one page are split apart in the reading order.`,
    "missing-content-root": t`The page is missing its #content element.`,
    "multiple-content-roots": t`The page has more than one #content element.`,
    "missing-section": t`The page is missing its main section.`,
    "multiple-sections": t`The page has more than one main section.`,
    "missing-section-type": t`The main section has no data-section-type.`,
    "missing-data-id": t`Editable content is missing its data-id.`,
    "duplicate-data-id": t`Two elements share a data-id but their content differs.`,
    "cross-page-duplicate-data-id": t`The same data-id is used on more than one page.`,
    "image-missing-data-id": t`An image is missing its data-id.`,
    "remote-asset": t`The page loads a file from the internet.`,
    "unsafe-asset": t`The page points to a file outside the archive.`,
    "unsupported-stylesheet": t`The page uses a custom stylesheet instead of the bundled styles.`,
    "unsupported-script": t`The page uses an unsupported external script.`,
    "unsupported-asset-location": t`Page media is outside the images folder.`,
    "missing-asset": t`The page uses a file that isn’t in the archive.`,
  }
  const problems = (count: number) => count === 0 ? null : t`${count} {count, plural, one {problem} other {problems}}`

  if (isAdtBundleImportPreview(preview)) return adtModel(preview)
  if (isPartImportPreview(preview)) {
    const range = `${preview.range.startPage}–${preview.range.endPage}`
    return {
      mode: "ready",
      kind: "part",
      subtitle: t`Pages ${range} of ${preview.sourceLabel}`,
      stats: [
        // The manifest's pageCount is the whole source PDF; the part is its range.
        { value: String(preview.range.endPage - preview.range.startPage + 1), label: t`Pages in this part` },
        { value: range, label: t`Page range` },
        { value: String(preview.pageCount), label: t`Pages in the full book` },
      ],
      status: { tone: "blue", icon: Scissors, title: t`Imported as its own project`, text: t`Work on these pages on their own, then export the project to merge it back into the full book.` },
      checks: [
        { icon: Scissors, label: t`Part details (part.json)`, value: t`Found`, state: "ok" },
        { icon: FileText, label: t`PDF and settings`, value: t`Found`, state: "ok" },
        { icon: FolderPlus, label: t`New, separate project`, value: t`Yes`, state: "ok" },
      ],
      issueGroups: [],
      activityNotice: null,
      steps: [
        { title: t`Archive checked`, text: t`Part details, PDF and settings found`, state: "done", status: t`Done` },
        { title: t`Create the project`, text: t`Only pages ${range} of the book`, state: "later", status: t`On import` },
        { title: t`Edit and finish`, text: t`Run any stage on these pages`, state: "later", status: t`After import` },
        { title: t`Merge it back`, text: t`Export the part, then merge it into the full book`, state: "later", status: t`When done` },
      ],
      facts: [
        { label: t`Original book`, value: preview.sourceLabel },
        { label: t`Pages`, value: range },
        { label: t`When you’re done`, value: t`Export the part, then merge it into the full book` },
      ],
    }
  }

  const blocked = Boolean(preview.validationError)
  const people = [preview.authors.join(", "), preview.publisher].filter(Boolean).join(" · ")
  return {
    mode: blocked ? "blocked" : "ready",
    kind: "backup",
    subtitle: people || null,
    stats: [
      { value: String(preview.pageCount), label: t`Pages` },
      { value: String(preview.imageCount), label: t`Images` },
      ...(preview.videoCount > 0 ? [{ value: String(preview.videoCount), label: t`Videos` }] : []),
      ...(preview.languageCode ? [{ value: preview.languageCode.toUpperCase(), label: languageName(preview.languageCode, locale) }] : []),
    ],
    status: blocked
      ? { tone: "red", icon: AlertCircle, title: t`This project can’t be imported`, text: validationError?.hint ?? t`Export the project again from ADT Studio, or choose another ZIP.` }
      : null,
    checks: [
      { icon: Database, label: t`Project database`, value: blocked ? t`Has a problem` : t`Found`, state: blocked ? "bad" : "ok" },
      { icon: FileText, label: t`Source PDF`, value: preview.hasSourcePdf ? t`Found` : t`Not included`, state: preview.hasSourcePdf ? "ok" : "off" },
      { icon: FolderPlus, label: t`New, separate project`, value: blocked ? t`Not created` : t`Yes`, state: blocked ? "off" : "ok" },
    ],
    issueGroups: [],
    activityNotice: null,
    steps: [
      { title: t`Archive checked`, text: preview.hasSourcePdf ? t`Project database and PDF found` : t`Project database found`, state: "done", status: t`Done` },
      { title: t`Create the project`, text: t`Separate from your other projects`, state: "later", status: t`On import` },
      { title: t`Restore its work`, text: t`Pages, edits and generated features`, state: "later", status: t`On import` },
      { title: t`Open the book`, text: t`Right after import`, state: "later", status: t`On import` },
    ],
    facts: null,
  }

  function adtSteps(adt: AdtBundleImportPreview): Step[] {
    const imageCount = adt.imageCount ?? 0
    const total = adt.activityReview?.needsReviewCount ?? 0
    const set = Math.max(0, total - unresolvedActivityCount)
    const recovered = FEATURES.filter((feature) => ["recovered", "partial"].includes(featureStatus(adt, feature.slug)))
    const recoveredCount = recovered.length
    // Quizzes included, as in the Activities check; they all have an editor.
    const activities = (adt.activityReview?.activityCount ?? 0) + (adt.activityReview?.quizCount ?? 0)
    const kind = activityReviewKind(adt.activityReview?.items ?? [])
    const withoutEditor = (adt.activityReview?.items ?? []).filter((item) => (
      item.suggestedType !== "activity_quiz" && !item.supportsStudioEditing
    )).length
    return [
      { title: t`Archive checked`, text: t`${plural(adt.pageCount, { one: "# page", other: "# pages" })} and ${plural(imageCount, { one: "# image", other: "# images" })} read`, state: "done", status: t`Done` },
      ...(total > 0 ? [{
        title: kind === "checks" ? t`Confirm activity pages` : kind === "mixed" ? t`Review activity pages` : t`Choose activity types`,
        text: t`Needed before import`,
        state: unresolvedActivityCount > 0 ? "todo" as const : "done" as const,
        status: unresolvedActivityCount > 0 ? t`${set} of ${total}` : t`Done`,
      }] : []),
      { title: t`Create the project`, text: t`Separate from your other projects`, state: "later", status: t`On import` },
      { title: t`Use the exported pages`, text: t`They become the editable source`, state: "later", status: t`On import` },
      ...(activities > 0 ? [{
        title: t`Keep ${activities} {activities, plural, one {activity} other {activities}}`,
        text: withoutEditor > 0
          ? t`${withoutEditor} of them keep their own scripts: Studio’s activity editor can’t edit them`
          : t`All of them can be edited in Studio’s activity editor`,
        state: "later" as const,
        status: t`On import`,
      }] : []),
      ...(recoveredCount > 0 ? [{
        title: t`Recover ${recoveredCount} {recoveredCount, plural, one {feature} other {features}}`,
        // The Features column beside this list already names them.
        text: t`Listed under Features`,
        state: "later" as const,
        status: t`On import`,
      }] : []),
      { title: t`Open the book`, text: t`Right after import`, state: "later", status: t`On import` },
    ]
  }

  function adtModel(adt: AdtBundleImportPreview): ReviewModel {
    const issues = adt.compatibility.issues
    // The report lists a few examples of each type; the counts are the totals.
    const counts = adt.compatibility.issueCounts
    const countOf = (match: (code: string) => boolean) => counts
      ? Object.entries(counts).reduce((sum, [code, count]) => sum + (match(code) ? count ?? 0 : 0), 0)
      : issues.filter((issue) => match(issue.code)).length
    const structure = countOf((code) => STRUCTURE_CODES.has(code))
    const files = countOf((code) => FILE_CODES.has(code))
    const order = countOf((code) => code === "interleaved-reading-order")
    const repair = !adt.compatibility.supported
    const issueCount = countOf(() => true)
    const mode: ReviewMode = repair ? "repair" : unresolvedActivityCount > 0 ? "activity" : "ready"
    const activityTotal = (adt.activityReview?.activityCount ?? 0) + (adt.activityReview?.quizCount ?? 0)
    // Describe only the pages still to answer, as the banner does: once one
    // group is decided, the rest may all need a type or all need confirming.
    const activityKind = activityReviewKind((adt.activityReview?.items ?? []).filter((item) => (
      !decidedSectionIds.has(item.sectionId)
    )))
    const outputs = adt.outputLanguages?.length ?? 0
    const source = languageName(adt.sourceLanguage, locale)
    const speech = i18n._(STAGE_LABEL_MESSAGES.speech)
    const changes: Record<AdtBundleImportPreview["exportComparisonStatus"], { status: Status; value: string; state: CheckState }> = {
      unchanged: { status: { tone: "green", icon: ShieldCheck, title: t`Unchanged since it was exported`, text: t`ADT Studio compared every page with the fingerprints saved at export.` }, value: t`None`, state: "ok" },
      changed: { status: { tone: "amber", icon: AlertCircle, title: t`Changed since it was exported`, text: t`Some pages differ from the export. They become the working source, so check generated features such as ${speech} after import.` }, value: t`Some pages`, state: "warn" },
      unavailable: { status: { tone: "amber", icon: AlertCircle, title: t`This export has no fingerprints`, text: t`ADT Studio can’t tell whether its pages changed. They become the working source, so check generated features after import.` }, value: t`Can’t tell`, state: "warn" },
    }
    const change = changes[adt.exportComparisonStatus]
    const pendingActivities = adt.activityReview?.needsReviewCount ?? 0
    const activityNotice: Status | null = repair && pendingActivities > 0
      ? {
          tone: "amber",
          icon: Puzzle,
          title: t`${pendingActivities} {pendingActivities, plural, one {activity page also needs} other {activity pages also need}} a fix`,
          text: t`Their activity type is missing or unclear, or they fail the accessibility checks for their type. ADT Studio asks about them once these problems are fixed. The repair request includes them, so your AI assistant can fix both at once.`,
        }
      : null
    const status: Status = repair
      ? { tone: "red", icon: TriangleAlert, title: t`${issueCount} {issueCount, plural, one {problem} other {problems}} to fix before import`, text: t`ADT Studio found the book, but these files don’t follow the editing rules. An AI assistant can fix them.` }
      : mode === "activity"
        ? activityKind === "checks"
          ? { tone: "amber", icon: Puzzle, title: t`${unresolvedActivityCount} {unresolvedActivityCount, plural, one {activity page fails} other {activity pages fail}} accessibility checks`, text: t`Their activity type is accepted. Confirm each page to import it as it is, or choose another type.` }
          : activityKind === "mixed"
            ? { tone: "amber", icon: Puzzle, title: t`${unresolvedActivityCount} activity {unresolvedActivityCount, plural, one {page needs} other {pages need}} review`, text: t`Some need an activity type, and others fail accessibility checks for theirs. Review them before import.` }
            : { tone: "amber", icon: Puzzle, title: t`${unresolvedActivityCount} {unresolvedActivityCount, plural, one {activity page needs} other {activity pages need}} a type`, text: t`Choose how ADT Studio should treat them after import, or let your AI assistant classify them.` }
        : change.status
    return {
      mode,
      kind: "adt",
      subtitle: null,
      stats: [
        { value: String(adt.pageCount), label: t`Pages` },
        { value: String(adt.imageCount ?? 0), label: t`Images` },
        { value: String(adt.tocEntryCount ?? 0), label: t`Contents entries` },
        {
          value: adt.sourceLanguage.toUpperCase(),
          label: outputs === 0 ? t`${source} only` : t`${source} + ${outputs} {outputs, plural, one {translation} other {translations}}`,
        },
      ],
      status,
      checks: [
        { icon: FileCode2, label: t`Page structure and element ids`, value: problems(structure) ?? t`OK`, state: structure ? "bad" : "ok" },
        { icon: Image, label: t`Images and other files`, value: problems(files) ?? t`All present`, state: files ? "bad" : "ok" },
        // The font the project will use; fixed-layout books set fonts per element.
        ...(adt.bookFont ? [{
          icon: Type,
          label: t`Book font`,
          value: adt.bookFont.detected
            ? adt.bookFont.family
            : t({ message: `${adt.bookFont.family} (default)`, context: "book font" }),
          state: "ok" as const,
        }] : []),
        { icon: ListOrdered, label: t`Reading order`, value: problems(order) ?? t`Intact`, state: order ? "bad" : "ok" },
        {
          icon: Puzzle,
          label: t`Activities`,
          // "Nothing to classify" alone read the same for a book whose
          // activities were all recognized and for one with none at all.
          value: unresolvedActivityCount > 0
            ? activityKind === "checks"
              ? t`${unresolvedActivityCount} to confirm`
              : activityKind === "mixed"
                ? t`${unresolvedActivityCount} to review`
                : t`${unresolvedActivityCount} {unresolvedActivityCount, plural, one {needs} other {need}} a type`
            : activityTotal > 0 ? t`${activityTotal} found, none to classify` : t`None found`,
          state: unresolvedActivityCount > 0 ? "warn" : "ok",
        },
        { icon: ShieldCheck, label: t`Changes since export`, value: change.value, state: change.state },
        { icon: FolderPlus, label: t`New, separate project`, value: repair ? t`Not yet` : t`Yes`, state: repair ? "off" : "ok" },
      ],
      activityNotice,
      issueGroups: [...new Set(issues.map((issue) => issue.code))].map((code) => {
        const examples = issues.filter((issue) => issue.code === code)
        const count = counts?.[code] ?? examples.length
        const more = count - examples.length
        return {
          code,
          name: issueNames[code] ?? code,
          description: issueDescriptions[code] ?? code,
          countLabel: t`${count} {count, plural, one {issue} other {issues}}`,
          examples: examples.map((issue) => ({
            file: issue.pageHref,
            // A stray entry's detail is its own name: show it once.
            ...(issue.detail && issue.detail !== code && !issue.pageHref.includes(issue.detail)
              ? { detail: issue.detail }
              : {}),
          })),
          moreLabel: more > 0
            ? t`+${more} more not listed here. The repair request includes them all.`
            : null,
        }
      }),
      steps: adtSteps(adt),
      facts: null,
    }
  }
}
