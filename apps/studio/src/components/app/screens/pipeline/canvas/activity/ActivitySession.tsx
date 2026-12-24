import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react"
import type { EditableActivity } from "@adt/types"
import { sameAnchor, type ActivityAnchor } from "@/components/pipeline/stages/storyboard/components/activity-link"
import { useEditableActivities } from "@/hooks/use-editable-activities"
import { useCanvasEditing } from "../editing/CanvasEditing"

export type ActivityMode = "edit" | "try"

interface OpenActivity {
  pageId: string
  sectionIndex: number
}

/** Step-by-step changes that aren't saved. They live in their editor, which stays mounted while there are any. */
export interface ActivityDraft extends OpenActivity {
  saving: boolean
  /** Someone else saved the same steps first: the panel asks which ones to keep, and Save waits for the answer. */
  conflict: boolean
  save: () => void
  discard: () => void
}

interface ActivityLink {
  /** Picked in the panel or on the page; it stays while the pointer moves. */
  linked: ActivityAnchor | null
  hovered: ActivityAnchor | null
  fromPage: boolean
}

interface ActivitySessionValue {
  /** The activity open in the panel on the right. */
  open: OpenActivity | null
  mode: ActivityMode
  show: (sectionIndex: number, mode: ActivityMode) => void
  setMode: (mode: ActivityMode) => void
  close: () => void
  draft: ActivityDraft | null
  reportDraft: (draft: ActivityDraft | null) => void
  /** The step-by-step version readers get for this section, when it has one and it is turned on. */
  stepper: (sectionIndex: number, sectionType: string | undefined) => EditableActivity | undefined
  version: number
  /** Whether the page's step-by-step activities are known yet. */
  ready: boolean
  link: ActivityLink
  linkFromPage: (anchor: ActivityAnchor | null) => void
  linkFromPanel: (anchor: ActivityAnchor | null) => void
  hoverLink: (anchor: ActivityAnchor | null) => void
}

const NO_LINK: ActivityLink = { linked: null, hovered: null, fromPage: false }

const ActivitySessionContext = createContext<ActivitySessionValue | null>(null)

/** Null outside the Storyboard canvas. */
export function useActivitySession(): ActivitySessionValue | null {
  return useContext(ActivitySessionContext)
}

/** The stored step-by-step version of a section. One made for another type of section is ignored, as in the export. */
export function storedActivity(activities: Record<string, EditableActivity> | undefined, sectionIndex: number, sectionType: string | undefined): EditableActivity | undefined {
  const entry = activities?.[String(sectionIndex)]
  return entry && entry.sectionType === sectionType ? entry : undefined
}

/** Which activity of the open page is being edited or tried, and what links its panel to the page. */
export function ActivitySessionProvider({ label, children }: { label: string; children: ReactNode }) {
  const { pageId, selection, focusedSection, focusSection } = useCanvasEditing()
  const [open, setOpen] = useState<OpenActivity | null>(null)
  const [mode, setMode] = useState<ActivityMode>("edit")
  const [draft, setDraft] = useState<ActivityDraft | null>(null)
  const [link, setLink] = useState<ActivityLink>(NO_LINK)
  const { data, isPending } = useEditableActivities(label, pageId ?? "")

  const close = useCallback(() => {
    setOpen(null)
    setLink(NO_LINK)
  }, [])
  const show = useCallback(
    (sectionIndex: number, next: ActivityMode) => {
      if (!pageId) return
      focusSection(sectionIndex)
      setLink(NO_LINK)
      setMode(next)
      setOpen({ pageId, sectionIndex })
    },
    [pageId, focusSection],
  )

  // Another page, or another section of this one: its settings show instead.
  const at = selection?.sectionIndex ?? focusedSection
  useEffect(() => {
    if (open && ((pageId && pageId !== open.pageId) || (at !== null && at !== open.sectionIndex))) close()
  }, [open, pageId, at, close])

  const activities = data?.activities
  const value = useMemo<ActivitySessionValue>(
    () => ({
      open,
      mode,
      show,
      setMode: (next) => {
        setLink(NO_LINK)
        setMode(next)
      },
      close,
      draft,
      reportDraft: setDraft,
      stepper: (sectionIndex, sectionType) => {
        const entry = storedActivity(activities, sectionIndex, sectionType)
        return entry?.enabled ? entry : undefined
      },
      version: data?.version ?? 0,
      ready: !isPending,
      link,
      linkFromPage: (linked) => setLink((previous) => ({ ...previous, linked, fromPage: true })),
      linkFromPanel: (linked) => setLink((previous) => ({ ...previous, linked, fromPage: false })),
      hoverLink: (hovered) => setLink((previous) => (sameAnchor(previous.hovered, hovered) || previous.hovered === hovered ? previous : { ...previous, hovered })),
    }),
    [open, mode, show, close, draft, activities, data?.version, isPending, link],
  )
  return <ActivitySessionContext value={value}>{children}</ActivitySessionContext>
}
