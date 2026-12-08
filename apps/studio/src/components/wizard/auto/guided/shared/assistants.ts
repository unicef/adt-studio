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
 * How a character scans the pages on the reading card. The picture holds the character and its prop;
 * the effect between it and the pages is drawn in code, in the character's colour:
 * `cone` a widening light, `dots` a dotted line, `bubbles` floating bubbles.
 */
export interface AssistantScan {
  effect: "cone" | "dots" | "bubbles"
  /** The effect's colour, light and dark. */
  color: string
  darkColor: string
}

/** Each character's scan and step scenes (a character left out shows its live face instead). */
const SCANS: Partial<Record<Exclude<AssistantId, "orb">, AssistantScan>> = {
  wizard: { effect: "cone", color: "var(--brand-400)", darkColor: "var(--brand-700)" },
  nerdy: { effect: "dots", color: "#3fbf5a", darkColor: "#5fd47a" },
  emo: { effect: "cone", color: "#9b6bff", darkColor: "#8a5cf0" },
  rocker: { effect: "dots", color: "#e8453c", darkColor: "#ff6b5e" },
  pirate: { effect: "dots", color: "#d9a43a", darkColor: "#e8b84f" },
  skater: { effect: "dots", color: "#7f7cf0", darkColor: "#9d9bff" },
  singer: { effect: "bubbles", color: "#7cc3e8", darkColor: "#9fd6f2" },
  painter: { effect: "bubbles", color: "#f2b705", darkColor: "#ffc93a" },
}

/** How `id` scans, or null when it has no scan scene. */
export function assistantScan(id: AssistantId): AssistantScan | null {
  return id === "orb" ? null : (SCANS[id] ?? null)
}

/**
 * Where a character's scene lives, or null when it has none (screens then show its live face). The classic
 * wizard keeps today's files; the others sit beside their poses. Each step uses a different prop.
 */
export function assistantScene(id: AssistantId, scene: AssistantScene): string | null {
  if (id === "orb" || !SCANS[id]) return null
  if (id === "wizard") return scene === "scan" ? "/add-book/wizard-scan.png" : `/add-book/${scene}-wizard.png`
  return `/add-book/assistants/${id}/${scene}.webp`
}

/** The picker's entry for `id` (its label and look). */
export function assistantOption(id: AssistantId): AssistantOption {
  return ASSISTANT_OPTIONS.find((option) => option.id === id) ?? ASSISTANT_OPTIONS[0]
}
