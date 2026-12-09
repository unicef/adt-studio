import {
  DERIVED_STEP_WARNING_KINDS,
  LEGACY_SKIP_MESSAGE,
  LEGACY_UNREADABLE_SECTIONING_MESSAGE,
  StepWarning,
  StoredStepWarnings,
  type StepWarningSource,
  type StepWarningView,
} from "@adt/types"

const DERIVED_KINDS: ReadonlySet<string> = new Set(DERIVED_STEP_WARNING_KINDS)

/**
 * The warnings of a completion that are written to `step_runs` (SPEC-0021,
 * §Step warnings). The derived source-assessment kinds are left out: they are
 * computed from the latest assessment on read, so a stored copy could only go
 * stale. The CLI and the API runner both persist through this filter.
 */
export function persistedStepWarnings(warnings: StepWarning[] | undefined): StepWarning[] {
  return (warnings ?? []).filter((warning) => !DERIVED_KINDS.has(warning.kind))
}

/** The envelope `step_runs.warnings` holds for one completion, stamped with that completion's `completed_at`. */
export function stepWarningsEnvelope(completedAt: string, warnings: StepWarning[] = []): StoredStepWarnings {
  return { completedAt, items: persistedStepWarnings(warnings) }
}

const MAX_LEGACY_UNREADABLE_IDS = 20

/**
 * The bounded adapter for a legacy completion: the two warning-bearing
 * messages released apps store on a done row, and nothing else. Frozen to
 * these literals; it is a compatibility reading, not a message parser.
 */
function adaptLegacyMessage(step: string, message: string | null): StepWarning[] {
  if (message === null) return []
  const skip = message.match(LEGACY_SKIP_MESSAGE)
  if (skip) {
    const count = Number(skip[1])
    return Number.isSafeInteger(count) ? [{ kind: "pages-skipped", count }] : []
  }
  if (step !== "page-sectioning") return []
  const unreadable = message.match(LEGACY_UNREADABLE_SECTIONING_MESSAGE)
  if (!unreadable) return []
  const pageIds = unreadable[1].split(", ")
  const total = Number(unreadable[2])
  const bounded =
    pageIds.length <= MAX_LEGACY_UNREADABLE_IDS &&
    pageIds.every((pageId) => pageId.length > 0 && !/[\s,;]/.test(pageId)) &&
    Number.isSafeInteger(total) &&
    total >= pageIds.length
  return bounded ? [{ kind: "sectioning-unreadable", pageIds, total }] : []
}

export interface StepWarningsRead {
  /** The done step's warnings; null when it has none or is not done. */
  warnings: StepWarningView[] | null
  /** Who recorded them; null when the step is not done. */
  warningSource: StepWarningSource | null
  /** For a `mixed` step, the number of parts an older app completed; null otherwise. */
  legacyParts: number | null
}

/**
 * Read a step's warnings. A done step whose envelope carries its own
 * `completed_at` is `recorded`: each element is parsed on its own, and the ones
 * this app cannot parse are counted into one `unrecognized`. With `legacyParts`
 * on that envelope the step is `mixed`. A stored value that is not an envelope
 * (not JSON, or JSON of another shape) reads as one `unrecognized`, unless it
 * carries another completion's stamp. Anything else was completed by an app
 * that does not write the column (`legacy`): a stale envelope is never
 * revived, and only the two frozen messages are adapted.
 */
export function readStepWarnings(row: {
  step: string
  status: string
  completedAt: string | null
  message: string | null
  stored: string | null
}): StepWarningsRead {
  if (row.status !== "done") return { warnings: null, warningSource: null, legacyParts: null }

  const envelope = safeJson(row.stored)
  const parsed = StoredStepWarnings.safeParse(envelope)
  if (row.stored !== null && !parsed.success && !stampedByAnotherCompletion(envelope, row.completedAt)) {
    // Ours, but unreadable (not JSON, or not an envelope): never read it as "no warnings".
    return { warnings: [{ kind: "unrecognized", count: 1 }], warningSource: "recorded", legacyParts: null }
  }
  if (parsed.success && parsed.data.completedAt === row.completedAt) {
    const known: StepWarning[] = []
    let unrecognized = 0
    for (const item of parsed.data.items) {
      const warning = StepWarning.safeParse(item)
      if (warning.success) known.push(warning.data)
      else unrecognized++
    }
    const warnings: StepWarningView[] = unrecognized > 0 ? [...known, { kind: "unrecognized", count: unrecognized }] : known
    return {
      warnings: warnings.length > 0 ? warnings : null,
      warningSource: parsed.data.legacyParts ? "mixed" : "recorded",
      legacyParts: parsed.data.legacyParts ?? null,
    }
  }

  const adapted = adaptLegacyMessage(row.step, row.message)
  return { warnings: adapted.length > 0 ? adapted : null, warningSource: "legacy", legacyParts: null }
}

/**
 * True when stored JSON carries a `completedAt` that is not the row's: an
 * older app completed the step after it was written, so it is stale whatever
 * its shape, and the completion reads as legacy.
 */
function stampedByAnotherCompletion(envelope: unknown, completedAt: string | null): boolean {
  if (typeof envelope !== "object" || envelope === null) return false
  const stamp = (envelope as { completedAt?: unknown }).completedAt
  return typeof stamp === "string" && stamp !== completedAt
}

/** The completion columns of a `step_runs` row, as stored. */
export type StoredCompletion = {
  completed_at: string | null
  message: string | null
  warnings: string | null
}

/**
 * The completion an assembled book keeps when a part's done step is merged
 * into a target row (SPEC-0021, §Step warnings, decision 24). With no earlier
 * completion, or an identical recorded one, the part's columns are copied
 * together, so a recorded part stays recorded. Otherwise the two are combined
 * under a fresh stamp. `items` holds each side's warnings as the reader would
 * return them: a recorded side's stored items, and a legacy side's adapted
 * warnings. `legacyParts` counts the sides that read as legacy, so a legacy
 * part neither discards a recorded part's warnings nor lets the merged row
 * pass as fully recorded. `render` gives the English message for the items.
 */
export function mergeStepCompletion(
  step: string,
  target: StoredCompletion | undefined,
  part: StoredCompletion,
  now: string,
  render: (warnings: StepWarning[]) => string | undefined,
): StoredCompletion {
  if (!target) return part
  const sides = [target, part].map((row) => {
    const read = readStepWarnings({ step, status: "done", completedAt: row.completed_at, message: row.message, stored: row.warnings })
    if (read.warningSource === "legacy") return { items: adaptLegacyMessage(step, row.message) as unknown[], legacyParts: 1 }
    const envelope = StoredStepWarnings.safeParse(safeJson(row.warnings)).data
    // An envelope of ours that does not parse stays one element the reader counts as unrecognized.
    return { items: envelope?.items ?? [row.warnings], legacyParts: envelope?.legacyParts ?? 0 }
  })
  const [targetSide, partSide] = sides
  const legacyParts = targetSide.legacyParts + partSide.legacyParts
  if (legacyParts === 0 && JSON.stringify(targetSide.items) === JSON.stringify(partSide.items)) return part

  const items = [...targetSide.items, ...partSide.items]
  const known = items.flatMap((item) => {
    const warning = StepWarning.safeParse(item)
    return warning.success ? [warning.data] : []
  })
  const envelope: StoredStepWarnings = { completedAt: now, items, ...(legacyParts > 0 ? { legacyParts } : {}) }
  return { completed_at: now, message: render(known) ?? null, warnings: JSON.stringify(envelope) }
}

function safeJson(text: string | null): unknown {
  if (text === null) return undefined
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}
