import { createLocalPrefs } from "./local-prefs"

export const LIBRARY_SORTS = ["recent", "title", "progress", "pages", "created"] as const
export type LibrarySort = (typeof LIBRARY_SORTS)[number]

export const LIBRARY_GROUPS = ["none", "attention"] as const
export type LibraryGroup = (typeof LIBRARY_GROUPS)[number]

export const LIBRARY_VIEWS = ["grid", "list"] as const
export type LibraryViewMode = (typeof LIBRARY_VIEWS)[number]

export interface LibraryPrefs {
  sort: LibrarySort
  group: LibraryGroup
  view: LibraryViewMode
}

const STORAGE_KEY = "adt.library"

const DEFAULTS: LibraryPrefs = {
  sort: "recent",
  group: "none",
  view: "grid",
}

const prefs = createLocalPrefs<LibraryPrefs>(STORAGE_KEY, DEFAULTS, (parsed) => ({
  sort: LIBRARY_SORTS.includes(parsed.sort as LibrarySort) ? (parsed.sort as LibrarySort) : DEFAULTS.sort,
  group: LIBRARY_GROUPS.includes(parsed.group as LibraryGroup) ? (parsed.group as LibraryGroup) : DEFAULTS.group,
  view: LIBRARY_VIEWS.includes(parsed.view as LibraryViewMode) ? (parsed.view as LibraryViewMode) : DEFAULTS.view,
}))

export const getLibraryPrefs = prefs.get
export const setLibraryPrefs = prefs.set

export function useLibraryPrefs() {
  return prefs.use()
}
