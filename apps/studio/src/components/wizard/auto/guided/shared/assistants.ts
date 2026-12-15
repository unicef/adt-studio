import { msg } from "@lingui/core/macro"
import type { MessageDescriptor } from "@lingui/core"
import type { AssistantId } from "@/hooks/use-assistant-prefs"

/**
 * How a character scans the pages on the reading card. The picture holds the character and its prop;
 * the ray (a soft cone with drifting particles) is drawn in code.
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
}

/** One personality. Its live face's geometry is in `live/face.ts`; its pictures are under /add-book/assistants/<id>/. */
export interface Character {
  /** What the picker calls it. */
  label: MessageDescriptor
  /** One line on its look, read by screen readers with its tile in the picker. */
  look: MessageDescriptor
  /** One line on its personality, under its name in the picker. */
  vibe: MessageDescriptor
  /** Its colour: the picker's card, frame and name plate. */
  accent: string
  /** What it says when it arrives. */
  greeting: MessageDescriptor
  scan: AssistantScan
}

export const CHARACTERS: Record<AssistantId, Character> = {
  wizard: {
    label: msg`Classic`,
    look: msg`The blue book with the star wand`,
    vibe: msg`Classic and cheerful`,
    accent: "#6f9dff",
    greeting: msg`Hi! I'm ADT. Drop a PDF and I'll read it with you.`,
    scan: { particles: "sparks", color: "var(--brand-400)", darkColor: "var(--brand-700)", glint: "#f5b83d", tipY: 0.641 },
  },
  nerdy: {
    label: msg`Scientist`,
    look: msg`Green, with round glasses and a test tube`,
    vibe: msg`Curious, loves the details`,
    accent: "#7dffa0",
    greeting: msg`Oh, hello! ADT here. I love a good PDF. Shall we study one?`,
    scan: { particles: "pixels", color: "#3fbf5a", darkColor: "#5fd47a", glint: "#2fa84a", tipY: 0.558 },
  },
  emo: {
    label: msg`Emo`,
    look: msg`Purple, with a fringe over one eye`,
    vibe: msg`Chill, a little moody`,
    accent: "#c08cff",
    greeting: msg`Hey. I'm ADT. Got a PDF? I'm in.`,
    scan: { particles: "sparks", color: "#9b6bff", darkColor: "#8a5cf0", glint: "#b48cff", tipY: 0.701 },
  },
  rocker: {
    label: msg`Rocker`,
    look: msg`Red, with flames and a guitar on its back`,
    vibe: msg`Loud, bold, all in`,
    accent: "#ff6b4a",
    greeting: msg`Yeah! ADT in the house! Let's turn your PDF up to eleven.`,
    scan: { particles: "notes", color: "#e8453c", darkColor: "#ff6b5e", glint: "#f0a020", tipY: 0.525 },
  },
  singer: {
    label: msg`Pop singer`,
    look: msg`Baby blue, with a big bow, heart sunglasses and a microphone`,
    vibe: msg`Sparkly and sweet`,
    accent: "#a8d8ff",
    greeting: msg`Hi, hi! It's ADT! Drop a PDF and let's make it a hit.`,
    scan: { particles: "notes", color: "#7cc3e8", darkColor: "#9fd6f2", glint: "#4aa3d6", tipY: 0.502 },
  },
  skater: {
    label: msg`Skater`,
    look: msg`Periwinkle, with a beanie and a skateboard`,
    vibe: msg`Laid-back and fearless`,
    accent: "#a9a6ff",
    greeting: msg`Yo, ADT here. Roll in a PDF and let's ride.`,
    scan: { particles: "sparks", color: "#7f7cf0", darkColor: "#9d9bff", glint: "#f5c518", tipY: 0.488 },
  },
  painter: {
    label: msg`Painter`,
    look: msg`Yellow, with a paint-splashed apron and a palette`,
    vibe: msg`Creative and colourful`,
    accent: "#ffd84a",
    greeting: msg`Hello! I'm ADT. Hand me a PDF and I'll bring it to life.`,
    scan: { particles: "drops", color: "#f2b705", darkColor: "#ffc93a", glint: "#f2b705", tipY: 0.53 },
  },
  pirate: {
    label: msg`Pirate`,
    look: msg`Brown and gold, with an eye patch, a parrot and a peg leg`,
    vibe: msg`Bold treasure hunter`,
    accent: "#ffc45c",
    greeting: msg`Ahoy! ADT at yer service. Got a PDF? Let's find the treasure.`,
    scan: { particles: "sparks", color: "#d9a43a", darkColor: "#e8b84f", glint: "#f5b83d", tipY: 0.724 },
  },
  karateka: {
    label: msg`Sensei`,
    look: msg`An old master with a long white beard, a black gi and a wooden staff`,
    vibe: msg`Calm and wise`,
    accent: "#7d8492",
    greeting: msg`Welcome. I'm ADT. Bring me your PDF and we'll take it one step at a time.`,
    scan: { particles: "sparks", color: "#d93644", darkColor: "#ff5c66", glint: "#f5c542", tipY: 0.662 },
  },
  player: {
    label: msg`Hooper`,
    look: msg`Coral, in a sports wheelchair, with a navy jersey and a basketball`,
    vibe: msg`Sporty and unstoppable`,
    accent: "#ff7a6b",
    greeting: msg`Hey! ADT on the court. Pass me your PDF and let's score!`,
    scan: { particles: "sparks", color: "#f2665a", darkColor: "#ff8a7d", glint: "#f5a623", tipY: 0.491 },
  },
}

/** A scene with a prop: the reading card's scan, or one of Add Book's three step pictures. */
export type AssistantScene = "scan" | "step-read" | "step-check" | "step-create"

/** The image for a character's scene. */
export function assistantScene(id: AssistantId, scene: AssistantScene): string {
  return `/add-book/assistants/${id}/${scene}.webp`
}
