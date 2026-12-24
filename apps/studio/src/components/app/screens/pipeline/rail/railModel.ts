import type { ReactNode } from "react"
import type { LucideIcon } from "lucide-react"

/** One state per row, the first that applies in this order (left-rail design §2.2). */
export type RailState = "running" | "waiting" | "failed" | "skipped" | "stale"

/** The states that ask the person to do something: amber in the list, its card and its scroll marks. */
export const isAmber = (state: RailState | undefined): boolean => state === "failed" || state === "skipped" || state === "stale"

export type RailThumbSource =
  | { pageId: string; sectionIndex: number | null; cacheKey?: string | number | null; layered?: boolean }
  | { icon: LucideIcon; hex: string }

/** One row of the rail, for every stage and Storyboard (§2.1). */
export interface RailEntry {
  key: string
  /** item = no page thumbnail: a quiz in Storyboard, a language, a check. caption = a group heading ("To check · 2"). */
  kind: "page" | "item" | "caption"
  title: string
  pageNumber?: number
  thumb?: RailThumbSource
  /** The stage's line: first description, the words, the first question… */
  text?: string
  /** What search looks in (defaults to text). */
  searchText?: string
  count?: number
  /** The count as words, for the row's name ("3 words"). */
  countLabel?: string
  state?: RailState
  /** Words for the state, when the stage has its own ("Describing…", "Not described"). */
  stateLabel?: string
  leftOut?: boolean
  /** Extract page view: the page has pictures to check, or they are all checked. */
  check?: "look" | "done"
  /** Shown faded (Extract: the pages outside "To check"). */
  dim?: boolean
  edited?: boolean
  /** Readers' comments waiting on the page (Storyboard). */
  comments?: number
  flags?: { icon: LucideIcon; label: string }[]
  /** Free-form marks a stage passed before this model existed (kept for the old entries). */
  meta?: ReactNode
  /** The quiz row's own picture (Storyboard). */
  quiz?: { options: number; answerIndex: number }
  /** Shown under the text for item rows ("after page 3"). */
  sub?: string
}

export type RailFilterKey = "all" | "failed" | "stale" | "running" | "leftOut" | "edited" | "comments"

export interface RailFilterDef {
  key: RailFilterKey
  label: string
  /** Shown only while it has pages (attention chips). */
  attention?: boolean
  match: (entry: RailEntry) => boolean
}

export function matchesNeedle(entry: RailEntry, needle: string): boolean {
  if (!needle) return true
  if (entry.kind === "caption") return false
  if (/^\d+$/.test(needle)) return entry.pageNumber != null && String(entry.pageNumber).startsWith(needle)
  const haystack = (entry.searchText ?? entry.text ?? "").toLowerCase()
  if (entry.kind === "item" && entry.quiz) return haystack.includes(needle)
  return haystack.includes(needle) || entry.title.toLowerCase().includes(needle)
}

/** Stable order of the filters a stage offers: All · its states · Left out. */
// eslint-disable-next-line lingui/no-unlocalized-strings -- filter keys, not UI text
export const FILTER_ORDER: readonly RailFilterKey[] = ["all", "failed", "stale", "running", "edited", "leftOut", "comments"]

export function filterMatch(key: RailFilterKey): (entry: RailEntry) => boolean {
  switch (key) {
    case "failed":
      return (entry) => entry.state === "failed"
    case "stale":
      return (entry) => entry.state === "stale"
    case "running":
      return (entry) => entry.state === "running" || entry.state === "waiting"
    case "leftOut":
      return (entry) => !!entry.leftOut
    case "comments":
      return (entry) => !!entry.comments
    case "edited":
      return (entry) => !!entry.edited
    default:
      return () => true
  }
}

/** Splits `text` around the first match of `needle` (for the `<mark>` in the row). */
export function splitMatch(text: string, needle: string): [string, string, string] | null {
  if (!needle || /^\d+$/.test(needle)) return null
  const at = text.toLowerCase().indexOf(needle)
  if (at < 0) return null
  return [text.slice(0, at), text.slice(at, at + needle.length), text.slice(at + needle.length)]
}

/** Type-ahead: the first entry whose page number starts with the typed digits (item rows: their name). */
export function typeAheadIndex(entries: readonly RailEntry[], typed: string, from = 0): number {
  const needle = typed.toLowerCase()
  const n = entries.length
  for (let step = 0; step < n; step++) {
    const index = (from + step) % n
    const entry = entries[index]
    if (entry.kind === "caption") continue
    if (/^\d+$/.test(needle) ? entry.pageNumber != null && String(entry.pageNumber) === needle : entry.title.toLowerCase().startsWith(needle)) return index
  }
  if (/^\d+$/.test(needle)) {
    for (let step = 0; step < n; step++) {
      const index = (from + step) % n
      const number = entries[index].pageNumber
      if (number != null && String(number).startsWith(needle)) return index
    }
  }
  return -1
}

/** A page's run mark while Storyboard builds: as develop's storyboard (StoryboardIndex), every page not built yet spins. */
export function buildingState(page: { hasRendering: boolean; isDiscarded?: boolean }, storyboardRunning: boolean): RailState | undefined {
  return storyboardRunning && !page.hasRendering && !page.isDiscarded ? "running" : undefined
}
