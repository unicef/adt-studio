import { z } from "zod"

/**
 * Something a step that completed leaves for the user to check (SPEC-0021,
 * §Step warnings).
 *
 * Carried as *data*, like `PackagingWarning`: the steps run in
 * `packages/pipeline` and `apps/api`, which have no access to the Studio's
 * Lingui catalogs, so Studio owns the translated wording. The English
 * rendering the CLI and the server log print is `formatStepWarnings` in
 * `@adt/pipeline`. Adding a kind is a change to the spec's contract.
 *
 * - `pages-skipped` — a page-processing step finished after the user chose to
 *   skip pages that failed.
 * - `pages-unchanged` — Image Segmentation or Image Cropping: the model call
 *   failed for these pages, which kept their extracted images. `error` is one
 *   line of at most 120 code points.
 * - `summary-missing` — Book Summary: the model call failed and no summary was
 *   stored.
 * - `sectioning-unreadable` — Page Sectioning: these input pages could not be
 *   read, so they were not sectioned (#884). `pageIds` holds at most 20 ids in
 *   page order; `total` counts every unreadable page.
 * - `source-assessment` — Extract: the source assessment found warnings or
 *   criticals, or could not evaluate every check (`incompletePages > 0`).
 *   Derived from the latest assessment on read and never persisted.
 * - `source-assessment-outdated` — Extract: the book's pages are no longer the
 *   pages the latest source assessment describes (decision 35). Derived on
 *   read in place of `source-assessment`, never persisted, and without counts.
 */
export const StepWarning = z.discriminatedUnion("kind", [
  // `pageIds` names the skipped pages (AC-30); absent for a skip adapted from an older app's message.
  z.object({ kind: z.literal("pages-skipped"), count: z.number().int().positive(), pageIds: z.array(z.string()).optional() }),
  z.object({
    kind: z.literal("pages-unchanged"),
    pages: z.array(z.object({ pageId: z.string(), error: z.string() })).min(1),
  }),
  z.object({ kind: z.literal("summary-missing"), error: z.string() }),
  z.object({
    kind: z.literal("sectioning-unreadable"),
    pageIds: z.array(z.string()).max(20),
    total: z.number().int().positive(),
  }),
  z.object({
    kind: z.literal("source-assessment"),
    warning: z.number().int().nonnegative(),
    critical: z.number().int().nonnegative(),
    incompletePages: z.number().int().nonnegative(),
  }),
  z.object({ kind: z.literal("source-assessment-outdated") }),
])
export type StepWarning = z.infer<typeof StepWarning>

export const StepWarnings = z.array(StepWarning)

/** Every kind, for exhaustiveness checks (Studio proves each has a message). */
export const STEP_WARNING_KINDS = StepWarning.options.map((option) => option.shape.kind.value)
export type StepWarningKind = StepWarning["kind"]

/**
 * The kinds computed from the latest source assessment on read. They travel on
 * the live event and in `GET step-status`, and are never written to
 * `step_runs`: a stored copy could only go stale.
 */
export const DERIVED_STEP_WARNING_KINDS = ["source-assessment", "source-assessment-outdated"] as const satisfies readonly StepWarningKind[]

/**
 * Read model only, never written: the elements of a stored list this app
 * cannot parse (a kind from a newer app, or a malformed element), counted so a
 * step with them still reads as having warnings.
 */
export const UnrecognizedStepWarning = z.object({ kind: z.literal("unrecognized"), count: z.number().int().positive() })
export type UnrecognizedStepWarning = z.infer<typeof UnrecognizedStepWarning>

/** A done step's warnings as read back: the known ones plus at most one `unrecognized`. */
export const StepWarningView = z.union([StepWarning, UnrecognizedStepWarning])
export type StepWarningView = z.infer<typeof StepWarningView>

/**
 * What `step_runs.warnings` holds: the warnings stamped with the completion
 * they belong to. `completedAt` equals the row's `completed_at` when this app
 * wrote both; any other completion (an older app's) leaves them unequal.
 * `items` is the warning evidence. `legacyParts` is provenance only: the number
 * of parts of an assembled book whose completion was legacy, so their warnings
 * may be incomplete.
 */
export const StoredStepWarnings = z.object({
  completedAt: z.string(),
  items: z.array(z.unknown()),
  legacyParts: z.number().int().positive().optional(),
})
export type StoredStepWarnings = z.infer<typeof StoredStepWarnings>

/**
 * Where a done step's warnings come from: `recorded` by this app (the envelope
 * matches the completion); `legacy`, a completion by an app that does not
 * record them, read through the bounded adapter for its two released messages;
 * or `mixed`, a recorded envelope of an assembled book that counts legacy parts.
 */
export const StepWarningSource = z.enum(["recorded", "legacy", "mixed"])
export type StepWarningSource = z.infer<typeof StepWarningSource>

/**
 * The two warning-bearing messages released apps write on a done row. Frozen:
 * newer outcomes are typed from the start and never matched on text.
 *
 * The skip note of every release before step warnings.
 */
export const LEGACY_SKIP_MESSAGE = /^Completed — ([1-9]\d*) page\(s\) skipped$/
/**
 * The unreadable-input text v0.11.0 stores for a done `page-sectioning` step:
 * at most 20 page ids joined with ", ", then the total. The reader checks the
 * ids and the total against their bounds; the pattern alone is not the match.
 */
export const LEGACY_UNREADABLE_SECTIONING_MESSAGE = /^SECTIONING_INPUT_UNREADABLE: (.+); total=([1-9]\d*)$/
