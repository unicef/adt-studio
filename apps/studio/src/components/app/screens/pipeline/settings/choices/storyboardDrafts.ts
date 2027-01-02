import { createContext, useCallback, useContext, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react"
import type { BookConfigSaveReceipt, StoryboardSettingsConfirmation, StoryboardSettingsDraft } from "@adt/types"

/**
 * What the two tabs of Storyboard's settings window hold unsaved. "Save & Re-run" sends both in develop's one save,
 * which shows the run with the new settings first: the pages edited by hand, or the whole book when the layout changes.
 */
export interface StoryboardDrafts {
  /** The settings tab: its whole draft, and its own save, which may send the other tab's changes with it. */
  settings?: {
    dirty: boolean
    draft: StoryboardSettingsDraft
    save: (draft: StoryboardSettingsDraft, confirmation?: StoryboardSettingsConfirmation, sent?: StoryboardSettingsDraft) => Promise<BookConfigSaveReceipt>
    acknowledge: (draft: StoryboardSettingsDraft) => void
  }
  /** "Main choices": only what changed. */
  choices?: { patch: Record<string, unknown>; acknowledge: (patch: Record<string, unknown>) => void }
}

type Config = Record<string, unknown>
const LAYOUT_KEYS = ["default_render_strategy", "section_render_strategies", "render_strategies"]

/** The layout both tabs would save, as a string that only changes with it; "" while neither changes the layout. */
function draftedLayout({ settings, choices }: StoryboardDrafts): string {
  const config: Config = { ...(settings?.dirty ? settings.draft.config : {}), ...choices?.patch }
  const layout = Object.fromEntries(LAYOUT_KEYS.filter((key) => config[key] !== undefined).map((key) => [key, config[key]]))
  return Object.keys(layout).length > 0 ? JSON.stringify(layout) : ""
}

export const StoryboardDraftsContext = createContext<{ drafts: RefObject<StoryboardDrafts>; changed: () => void } | null>(null)

/** The window's side: the drafts, and the layout in them (the run button depends on it: a fixed layout needs no AI). */
export function useStoryboardDrafts() {
  const drafts = useRef<StoryboardDrafts>({})
  const [key, setKey] = useState("")
  const changed = useCallback(() => setKey(draftedLayout(drafts.current)), [])
  const value = useMemo(() => ({ drafts, changed }), [changed])
  const layout = useMemo(() => (key ? (JSON.parse(key) as Config) : undefined), [key])
  return { drafts, value, layout }
}

/** Keeps a tab's draft where the window's run button reads it. Does nothing outside Storyboard's settings window. */
export function useStoryboardDraft<K extends keyof StoryboardDrafts>(key: K, draft: StoryboardDrafts[K]) {
  const held = useContext(StoryboardDraftsContext)
  const latest = useRef(draft)
  latest.current = draft
  useLayoutEffect(() => {
    if (!held) return
    held.drafts.current[key] = latest.current
    held.changed()
  })
  useLayoutEffect(
    () => () => {
      if (!held) return
      delete held.drafts.current[key]
      held.changed()
    },
    [held, key],
  )
}
