import { OUTPUT_KIND_TO_STAGE, type OutputStatus, type StageName } from "@adt/types"
import { identityKey, needsAttention } from "@/components/pipeline/components/output-review/review-plan"
import { normalizeLocale } from "@/lib/languages"

/** What "… again" would do now, in every language and voice of the step. */
export interface RerunPlan {
  /** Items the run makes: missing or out of date. */
  redo: number
  /** Items that match their inputs: the run leaves them. */
  current: number
  /** The person's edits and older content that wait for an answer: a run leaves them alone. */
  waiting: number
  /** A run changes something, also when no item of the step itself does. */
  works: boolean
}

export const ownOutputs = (outputs: OutputStatus[], stage: StageName) =>
  outputs.filter((output) => !output.excluded && output.identity.kind !== "preparation" && OUTPUT_KIND_TO_STAGE[output.identity.kind] === stage)

/** A text another step still has to write (a picture without a description, a clip without its translation): nothing to work from here. */
const hasNoText = (output: OutputStatus) => ["translation", "audio", "timestamps"].includes(output.identity.kind) && output.sourceText !== undefined && !output.sourceText.trim()

/** What the server makes in a run of the whole step: never a person's edit, nor older content (it is protected too). */
export const madeByStageRun = (output: OutputStatus) => !output.protected && ((output.missing && !hasNoText(output)) || output.updateNeeded)

/** Languages also prepares the text Read aloud reads. The server tries one again when it is missing or older than its text; a failed one waits. */
const preparedAgain = (output: OutputStatus) =>
  output.identity.kind === "preparation" &&
  !output.excluded &&
  (madeByStageRun(output) || (!output.protected && output.warnings.some(({ source, reason }) => !source && (reason === "preparation-missing" || reason === "preparation-outdated"))))

/** `shows`: the items the screen has a row for; only those can be answered on it. */
export function rerunPlan(stage: StageName, catalog: OutputStatus[], shows: (output: OutputStatus) => boolean = () => true): RerunPlan {
  // A clip's audio and word timing are one item.
  const itemOf = ({ identity }: OutputStatus) =>
    stage === "speech" ? [identity.id, normalizeLocale(identity.language ?? "").toLowerCase(), identity.voiceSlot ?? "primary"].join("|") : identityKey(identity)
  const redo = new Set<string>()
  const waiting = new Set<string>()
  const current = new Set<string>()
  for (const output of ownOutputs(catalog, stage)) {
    if (madeByStageRun(output)) redo.add(itemOf(output))
    else if (output.missing && !output.protected) continue
    else if (!needsAttention(output)) current.add(itemOf(output))
    else if (shows(output)) waiting.add(itemOf(output))
  }
  for (const key of redo) waiting.delete(key)
  for (const key of [...redo, ...waiting]) current.delete(key)
  return { redo: redo.size, current: current.size, waiting: waiting.size, works: redo.size > 0 || (stage === "translate" && catalog.some(preparedAgain)) }
}
