import type { OutputStatus } from "@adt/types"
import { needsAttention } from "@/components/pipeline/components/output-review/review-plan"
import { reasonOf, type ReasonKind } from "../../shared/bookpage/ItemState"

/** A clip is up to three outputs: what the voice says, the recording and its word timing. */
export interface ClipOutputs {
  speech?: OutputStatus
  audio?: OutputStatus
  timing?: OutputStatus
}

/** A clip's one reason, and the output it is about (its details open from the words). */
export interface ClipNeed {
  reason: ReasonKind
  part: keyof ClipOutputs
  output: OutputStatus | undefined
}

/**
 * Why a clip needs the person: the first cause wins. A changed text puts its recording and its word timing out of date
 * too, and one action settles all three. Speech text that affects no recording here has nothing to say.
 */
export function clipNeedOf({ speech, audio, timing }: ClipOutputs, hasAudio: boolean): ClipNeed | null {
  if (audio ? audio.missing : !hasAudio) return { reason: "missing", part: "audio", output: audio }
  const audioNeeds = !!audio && needsAttention(audio)
  const timingNeeds = !!timing && needsAttention(timing)
  if (!audioNeeds && !timingNeeds) return null
  const [part, output] = speech && needsAttention(speech) && !speech.missing ? (["speech", speech] as const) : audioNeeds ? (["audio", audio] as const) : (["timing", timing] as const)
  const reason = reasonOf(output, false)
  return reason && { reason, part, output }
}

/** What a clip's own buttons act on. */
export function clipTargets({ speech, audio, timing }: ClipOutputs, need: ClipNeed | null): OutputStatus[] {
  return [need?.part === "speech" ? speech : undefined, audio, timing].filter((output) => output !== undefined)
}
