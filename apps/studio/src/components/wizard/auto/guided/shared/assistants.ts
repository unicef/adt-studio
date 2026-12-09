import { msg } from "@lingui/core/macro"
import type { MessageDescriptor } from "@lingui/core"
import { ASSISTANT_IDS, type AssistantId } from "@/hooks/use-assistant-prefs"

export interface AssistantOption {
  id: AssistantId
  /** What the picker calls it. */
  label: MessageDescriptor
  /** One line on its look, for the picker's tooltip and screen readers. */
  look: MessageDescriptor
}

const LABELS: Record<AssistantId, Omit<AssistantOption, "id">> = {
  wizard: { label: msg`Classic`, look: msg`The blue book with the star wand` },
  nerdy: { label: msg`Nerdy`, look: msg`Green, with round glasses and a test tube` },
  emo: { label: msg`Emo`, look: msg`Purple, with a fringe over one eye` },
  rocker: { label: msg`Rocker`, look: msg`Red, with flames and a guitar on its back` },
  singer: { label: msg`Pop singer`, look: msg`Baby blue, with a big bow, heart sunglasses and a microphone` },
  skater: { label: msg`Skater`, look: msg`Periwinkle, with a beanie and a skateboard` },
  painter: { label: msg`Painter`, look: msg`Yellow, with a paint-splashed apron and a palette` },
  pirate: { label: msg`Pirate`, look: msg`Brown and gold, with a parrot and a peg leg` },
  orb: { label: msg`Calm light`, look: msg`No character: a soft light and a neutral name` },
}

/** The choices, in picker order (the classic wizard first, the calm light last). */
export const ASSISTANT_OPTIONS: AssistantOption[] = ASSISTANT_IDS.map((id) => ({ id, ...LABELS[id] }))

/** A scene with a prop: the reading card's scan, or one of Add Book's three step pictures. */
export type AssistantScene = "scan" | "step-read" | "step-check" | "step-create"

/**
 * How a character scans the pages on the reading card. The picture holds the character and its prop; the ray
 * between it and the pages is drawn in code, like the wizard's: a soft cone in the character's colour, with small
 * particles drifting along it. `sparks` glints, `pixels` tiny squares, `notes` music notes, `drops` paint drops
 * in rainbow colours.
 */
export interface AssistantScan {
  particles: "sparks" | "pixels" | "notes" | "drops"
  /** The ray's colour, light and dark. */
  color: string
  darkColor: string
  /** The particles' colour (ignored by `drops`, which are rainbow). */
  glint: string
  /** Where the prop's tip sits, from the top of the ray (0 to 1): the cone starts there. Follows the shared scan canvas (see art/wizard-character.md). */
  tipY: number
  /** The picture already paints a trail past the prop (notes): the cone fades in from it instead of starting at full strength. */
  softStart?: boolean
}

/** Each character's scan and step scenes. */
const SCANS: Record<Exclude<AssistantId, "orb">, AssistantScan> = {
  wizard: { particles: "sparks", color: "var(--brand-400)", darkColor: "var(--brand-700)", glint: "#f5b83d", tipY: 0.641 },
  nerdy: { particles: "pixels", color: "#3fbf5a", darkColor: "#5fd47a", glint: "#2fa84a", tipY: 0.558 },
  emo: { particles: "sparks", color: "#9b6bff", darkColor: "#8a5cf0", glint: "#b48cff", tipY: 0.701 },
  rocker: { particles: "notes", color: "#e8453c", darkColor: "#ff6b5e", glint: "#f0a020", tipY: 0.49, softStart: true },
  pirate: { particles: "sparks", color: "#d9a43a", darkColor: "#e8b84f", glint: "#f5b83d", tipY: 0.589 },
  singer: { particles: "notes", color: "#7cc3e8", darkColor: "#9fd6f2", glint: "#4aa3d6", tipY: 0.461, softStart: true },
  skater: { particles: "sparks", color: "#7f7cf0", darkColor: "#9d9bff", glint: "#f5c518", tipY: 0.293 },
  painter: { particles: "drops", color: "#f2b705", darkColor: "#ffc93a", glint: "#f2b705", tipY: 0.354 },
}

/** How `id` scans, or null when it has no scan scene. */
export function assistantScan(id: AssistantId): AssistantScan | null {
  return id === "orb" ? null : SCANS[id]
}

/**
 * Where a character's scene lives, or null when it has none (screens then show its live face). The classic
 * wizard keeps today's files; the others sit beside their poses. Each step uses a different prop.
 */
export function assistantScene(id: AssistantId, scene: AssistantScene): string | null {
  if (id === "orb") return null
  if (id === "wizard") return scene === "scan" ? "/add-book/wizard-scan.png" : `/add-book/${scene}-wizard.png`
  return `/add-book/assistants/${id}/${scene}.webp`
}

/** The picker's entry for `id` (its label and look). */
export function assistantOption(id: AssistantId): AssistantOption {
  return ASSISTANT_OPTIONS.find((option) => option.id === id) ?? ASSISTANT_OPTIONS[0]
}
