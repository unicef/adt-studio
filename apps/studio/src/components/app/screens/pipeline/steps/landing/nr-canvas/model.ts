import type { ReactNode } from "react"
import type { TileKind } from "./geometry"
import type { ToyAmount } from "./Toy"

/** Where an item of "the rest of the book" is drawn: the Spotlight's strip or rail. */
export type NrWhere = "strip" | "rail"

export interface NrTileContext {
  where: NrWhere
  /** Thumbnail request width for this tile (already scaled by the pixel ratio and bucketed). */
  thumb: number
  /** Tile width in CSS px (tile rules such as the quiz option rows from 120 px). */
  size: number
}

export interface NrHeroContext {
  /** Thumbnail request width for one hero card. */
  thumb: number
  /** The card is clearly taller than wide (wide canvases): built pages switch to their phone layout. */
  portrait: boolean
  /** The hero is too small for its comfortable layout (design §7): tighter gaps, fewer rows. */
  compact: boolean
}

/** What goes in one hero card: a body that fills the card, and an optional foot of `footLines` lines. */
export interface NrCardContent {
  body: ReactNode
  foot?: ReactNode
}

/**
 * Everything a concept needs from one stage. Built by one hook per stage (`stages/*`). The geometry of
 * both concepts depends only on the canvas size and `count`, so a stage must give `count` from the
 * same source it builds `items` from (the pages summary, mostly), and `null` while even that is pending.
 */
export interface NrStageModel<T extends { key: string } = { key: string }> {
  hex: string
  status: "loading" | "ready" | "empty"
  /** The headline: the count (wrapped in `<NrCount>`) and what the stage does with it. */
  headline: ReactNode
  sub?: ReactNode
  /** The stage's existing empty message, shown in the hero cell when `status` is "empty". */
  empty?: ReactNode
  hero: {
    nowTag?: ReactNode
    exampleTag?: ReactNode
    /** Lines the foot of both cards holds; fixed, so the card shape never depends on data. 0 = no foot. */
    footLines: number
    /** Card width / height, before and after: the content's own shape (design §7, F25). */
    ratios: readonly [number, number]
    /** Comfortable / compact content height in em; omit for picture and page heroes, whose content scales. */
    emH?: number
    emHMin?: number
    before: (ctx: NrHeroContext) => NrCardContent
    after: (ctx: NrHeroContext) => NrCardContent
    /** The after card is a real result, not an example (nothing found): solid outline. */
    afterPlain?: boolean
  }
  /** "The rest of the book": every item except the hero's. */
  items: readonly T[]
  /** How many items `items` will hold (drives the geometry); `null` while unknown. */
  count: number | null
  /** Width / height of one item tile. */
  itemRatio: number
  /** Tile kind: its minimum size before the board shows "+N more" (F29). */
  tileKind: TileKind
  restLabel: ReactNode
  renderItem: (item: T, ctx: NrTileContext) => ReactNode
  /** The hero's own item, when it is one of the book's items (run focus looks it up). */
  heroItem?: T
  /** Set while the stage runs or just ran: what changes on the same geometry. */
  live?: NrLive<T>
  /** Page ids whose items failed in the last run: marked, never "done". */
  failedKeys?: ReadonlySet<string>
  /** Lab `nrart` showcase: one real page, marked up or as the reader sees it (falls back to the Spotlight). */
  showcase?: NrShowcase<T>
  /** Lab `nrart` hands-on: one real page with the step's one gesture (shown before a run; the showcase after). */
  toy?: NrToy
}

/** Where the grab-dot rests (amount 0) and where its gesture ends (amount 1), in the toy box's px. */
export interface NrToyTrack {
  x0: number
  y0: number
  x1: number
  y1: number
}

export interface NrToyContext {
  width: number
  height: number
  dpr: number
  /** The gesture: `amount` 0 at rest to 1 done; `put`/`animateTo`/`toggle` for toys that drive it themselves. */
  toy: ToyAmount
}

/**
 * Lab `nrart` "hands" (picked 10 Dec): the step's one gesture on one real page. Drag toys give a `track`
 * and the shared dot rides it; tap toys draw their own `GrabDot`s and call `toy.toggle()`.
 */
export interface NrToy {
  /** The data the page needs has arrived; until then the shared skeleton holds its place. */
  ready: boolean
  /** Short verb on the dot ("Pull apart"). */
  verb: ReactNode
  /** The slider's accessible name ("Pull page 6 apart to see its layers"). */
  label: string
  restText: string
  doneText: string
  track?: (width: number, height: number) => NrToyTrack
  stage: (ctx: NrToyContext) => ReactNode
  /** Caption before the gesture was played: how to play it. */
  rest: ReactNode
  /** Caption once played (stays): what it showed, with the real numbers. */
  result: ReactNode
  /** Width / height of the resting page, for the skeleton. */
  pageRatio?: number
}

/** The box the showcase stage draws into, in CSS px. */
export interface NrShowcaseContext {
  width: number
  height: number
  dpr: number
  /** The run has done the showcased item (or finished): marks turn solid, samples become results. */
  done: boolean
}

/**
 * Lab `nrart` "showcase" (not-run art decision, 10 Dec): the stage shows one real page — marked up for
 * steps whose result the reader never sees (Extract, Sectioning, Accessibility check), or on a tablet as
 * the reader will see it, with the step's feature switched on, for the rest. The page is the whole picture:
 * no headline (screen readers still get it), no strip of the rest of the book.
 */
export interface NrShowcase<T> {
  kind: "reader" | "markup"
  stage: (ctx: NrShowcaseContext) => ReactNode
  /** Reader kind: two or three short lines beside the tablet (what the reader gets, the settings in use). */
  aside?: ReactNode
  /** Width / height of the page the stage shows, for its loading placeholder (mark-up kind). */
  pageRatio?: number
  /** Whether the showcased item is done, when the stage knows better than `heroItem`. */
  done?: boolean
}

/** The live layer of a model (running-states spec §3.2). Geometry never depends on it. */
export interface NrLive<T> {
  phase: "queued" | "running" | "finished" | "stopped"
  headline: ReactNode
  sub?: ReactNode
  /** The hero's real result, once this item's own data has it; null keeps the Example. */
  result?: (ctx: NrHeroContext) => NrCardContent | null
  /** Per-item stages: whether this item's own saved data says it is done. */
  itemDone?: (item: T) => boolean
  /** "11 pictures described" (finished slot, announcement). */
  finishedLine: string
  /** "Not described yet" for items still waiting. */
  waitingLabel: string
  /**
   * Lab `runfocus` a (quiz-streaming design §3): the pair for any arrived item, not only the frozen hero. Only
   * stages whose items carry their own done data (itemDone) and whose pair can be drawn for any item give it.
   */
  focus?: {
    heroFor: (item: T, ctx: NrHeroContext) => { before: NrCardContent; after: NrCardContent }
    /** "Just built · page 7". */
    tag: (item: T) => string
    /** "Showing the latest finished page as it arrives." */
    sub: string
  }
}
