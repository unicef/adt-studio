import type { ReactNode } from "react"
import type { TileKind } from "./geometry"

/** Where an item of "the rest of the book" is drawn: A's strip or rail, or a tile of B's map. */
export type NrWhere = "strip" | "rail" | "map" | "fill"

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
    /** The after card is a real result, not an example (lab `failview` nothing-found): solid outline. */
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
  /** Book map legend ("Written when you run"). */
  legend?: ReactNode
  /** The hero's own item, when it is one of the book's items (Fill-in lists it first). */
  heroItem?: T
  /** Every item in reading order for Fill-in, when the hero and the rest do not make the list. */
  fillItems?: readonly T[]
  /** Set while the stage runs or just ran (lab `runview` a/b): what changes on the same geometry. */
  live?: NrLive<T>
  /** Page ids whose items failed in the last run (lab `failview`): marked, never "done". */
  failedKeys?: ReadonlySet<string>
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
  /** "11 pictures described" (finished slot, Fill-in row, announcement). */
  finishedLine: string
  /** "Not described yet" for Fill-in items still waiting. */
  waitingLabel: string
}
