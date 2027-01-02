import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { useLingui } from "@lingui/react/macro"
import { api, ApiError } from "@/api/client"
import { editLeafText } from "@adt/types"
import { withActivityAnswers, withActivityText, type ActivityAnswers } from "@/components/pipeline/stages/storyboard/lib/activity-edits"
import { withSectionNodes, type SectioningData } from "@/components/pipeline/stages/storyboard/lib/section-element-edits"
import { unsupportedFixedRenderingEdits } from "@/components/pipeline/stages/storyboard/components/fixed-layout-segments"
import type { BookPreviewFrameHandle } from "@/components/pipeline/stages/storyboard/components/BookPreviewFrame"
import { toast } from "@/components/ui/sonner"
import { useApiKey, useBookStructuredTextAvailability } from "@/hooks/use-api-key"
import { pageQueryOptions, usePage } from "@/hooks/use-pages"
import { invalidateStoryboardDependents } from "@/hooks/use-page-mutations"
import { knownErrorMessage } from "@/lib/sectioning-error"
import { nextPendingSectioning, sectioningChanged, withLeavesHidden, withSectionType, type SectioningTree } from "./sectioningDraft"
import { buildStoryboardSave, hasChanges, saveIsOutrun, type PendingChanges, type SaveVersions } from "./storyboardSave"

export interface CanvasSelection {
  sectionIndex: number
  dataId: string
  tagName?: string
}

interface CanvasEditingValue {
  enabled: boolean
  pageId: string | null
  locked: boolean
  /** Why the page can't be edited now: a build, an AI task on the page, a version being put back. */
  lockReason: string | null
  /** Holds the page still while a version is put back. Refused while there are changes a restore would drop. */
  holdForRestore: (restoring: boolean) => boolean
  selection: CanvasSelection | null
  select: (selection: CanvasSelection | null) => void
  focusedSection: number | null
  focusSection: (sectionIndex: number | null) => void
  registerFrame: (sectionIndex: number, handle: BookPreviewFrameHandle | null) => void
  frame: (sectionIndex: number) => BookPreviewFrameHandle | null
  recordEdit: (sectionIndex: number, html: string, options?: { reload?: boolean }) => void
  /** The section's unsaved HTML, when it has any. */
  draftHtml: (sectionIndex: number) => string | undefined
  /** Puts the section's unsaved HTML back as it was (none: the section has no change left). */
  restoreDraft: (sectionIndex: number, html: string | undefined) => void
  sectionHtml: (sectionIndex: number) => string | undefined
  sourceOverride: (sectionIndex: number) => string | undefined
  pendingSectioning: SectioningTree | null
  /** The page's sections with the unsaved changes. */
  sectionTree: SectioningTree | null
  /** Hides texts and pictures of a section, or shows them again. */
  hideLeaves: (sectionIndex: number, ids: ReadonlySet<string>, hidden: boolean) => void
  togglePruned: (sectionIndex: number) => void
  updateSectioning: (updater: (tree: SectioningTree) => SectioningTree) => void
  setSectionType: (sectionIndex: number, sectionType: string) => void
  /** An activity's answer key, with the changes not saved yet. */
  activityAnswers: (sectionIndex: number) => ActivityAnswers | undefined
  editActivityAnswers: (sectionIndex: number, patch: Record<string, string | boolean>) => void
  /** Changes a text of an activity on the page, or only in its section when it holds parts of the activity. */
  editActivityText: (sectionIndex: number, dataId: string, text: string) => void
  /** The section keeps the printed page's layout: the style controls don't apply to it. */
  fixedLayout: (sectionIndex: number) => boolean
  /** The whole page is drawn from the PDF: it isn't made from its sections, which are edited in Sectioning only. */
  drawnFromPdf: boolean
  dirty: boolean
  /** The page was saved by someone else after these changes began: they can't be saved over it, only discarded. */
  outrun: boolean
  saving: boolean
  save: () => Promise<void>
  discard: () => void
  /** Pages left with changes that couldn't be saved: the changes are kept and are there again when the page opens. */
  keptPages: KeptPage[]
  openPage: (pageId: string) => void
  /** This page, a page being saved after it was left, or a kept page has changes that aren't in the book yet. */
  unsaved: boolean
  /** Saves every page with changes. Rejects when one fails; its changes stay. */
  saveAll: () => Promise<void>
  discardAll: () => void
}

export interface KeptPage {
  pageId: string
  pageNumber: number
}

const DISABLED: CanvasEditingValue = {
  enabled: false,
  pageId: null,
  locked: false,
  lockReason: null,
  holdForRestore: () => true,
  selection: null,
  select: () => {},
  focusedSection: null,
  focusSection: () => {},
  registerFrame: () => {},
  frame: () => null,
  recordEdit: () => {},
  draftHtml: () => undefined,
  restoreDraft: () => {},
  sectionHtml: () => undefined,
  sourceOverride: () => undefined,
  pendingSectioning: null,
  sectionTree: null,
  hideLeaves: () => {},
  togglePruned: () => {},
  updateSectioning: () => {},
  setSectionType: () => {},
  activityAnswers: () => undefined,
  editActivityAnswers: () => {},
  editActivityText: () => {},
  fixedLayout: () => false,
  drawnFromPdf: false,
  dirty: false,
  outrun: false,
  saving: false,
  save: async () => {},
  discard: () => {},
  keptPages: [],
  openPage: () => {},
  unsaved: false,
  saveAll: async () => {},
  discardAll: () => {},
}

const CanvasEditingContext = createContext<CanvasEditingValue>(DISABLED)

export function useCanvasEditing(): CanvasEditingValue {
  return useContext(CanvasEditingContext)
}

/** The page's sectioning and rendering versions when its first pending change was made: the save's edit guard. */
interface EditBase extends SaveVersions {
  pageId: string
}

/** The changes of a page that is no longer on screen. */
interface LeftPage {
  pending: PendingChanges
  base: EditBase | null
}

interface RunningSave extends LeftPage {
  done: Promise<boolean>
}

const samePending = (a: PendingChanges, b: PendingChanges) => a.drafts === b.drafts && a.sectioning === b.sectioning && a.answers === b.answers

export function CanvasEditingProvider({
  label,
  pageId,
  enabled,
  lockReason: lockedBy = null,
  onOpenPage,
  children,
}: {
  label: string
  pageId: string | null
  enabled: boolean
  lockReason?: string | null
  onOpenPage?: (pageId: string) => void
  children: React.ReactNode
}) {
  const { t } = useLingui()
  const queryClient = useQueryClient()
  const page = usePage(label, pageId ?? "")
  const { apiKey } = useApiKey()
  const canRender = useBookStructuredTextAvailability(label)
  const [selection, setSelection] = useState<CanvasSelection | null>(null)
  const [focusedSection, setFocusedSection] = useState<number | null>(null)
  const [drafts, setDrafts] = useState<Record<number, string>>({})
  const [overrides, setOverrides] = useState<Record<number, string>>({})
  const [pendingSectioning, setPendingSectioning] = useState<SectioningTree | null>(null)
  const [answers, setAnswers] = useState<Record<number, ActivityAnswers>>({})
  const [restoring, setRestoring] = useState(false)
  const lockReason = lockedBy ?? (restoring ? t`Wait for the current operation to finish.` : null)
  const locked = lockReason !== null
  // Every save on its way, by page, and the pages left with changes. The refs decide; the counter draws them.
  const running = useRef(new Map<string, RunningSave>())
  const left = useRef(new Map<string, LeftPage>())
  const [, setSaves] = useState(0)
  const redraw = useCallback(() => setSaves((count) => count + 1), [])
  const saving = !!pageId && running.current.has(pageId)
  const frames = useRef(new Map<number, BookPreviewFrameHandle>())
  const pendingRef = useRef<PendingChanges>({ drafts, sectioning: pendingSectioning, answers })
  pendingRef.current = { drafts, sectioning: pendingSectioning, answers }
  const renderRef = useRef({ apiKey, canRender })
  renderRef.current = { apiKey, canRender }
  // Edit guard (develop's Storyboard section editor): captured at the first change, never from a later refetch, so a
  // save made against an older page is rejected (409) instead of overwriting a newer sectioning or rendering.
  const baseRef = useRef<EditBase | null>(null)
  const pageDataRef = useRef(page.data)
  pageDataRef.current = page.data
  const startEdit = useCallback(() => {
    const detail = pageDataRef.current
    if (baseRef.current || !pageId || !detail) return
    baseRef.current = { pageId, sectioning: detail.versions.sectioning ?? 0, rendering: detail.versions.rendering ?? 0 }
  }, [pageId])

  const pageNumberOf = useCallback(
    (id: string) => queryClient.getQueryData(pageQueryOptions(label, id).queryKey)?.pageNumber ?? 0,
    [label, queryClient],
  )

  /** Writes a page's changes. Returns why it couldn't, or null when they are saved. */
  const persist = useCallback(
    async (targetPageId: string, pending: PendingChanges, base: EditBase | null, onWritten: () => void): Promise<{ reason: string | undefined; outrun?: boolean } | null> => {
      const detail = queryClient.getQueryData(pageQueryOptions(label, targetPageId).queryKey)
      if (!detail) return { reason: undefined }
      // No captured base (the page had not loaded when the change was made): the versions the change was drawn on.
      const guard =
        base && base.pageId === targetPageId
          ? base
          : { sectioning: detail.versions.sectioning ?? 0, rendering: detail.versions.rendering ?? 0 }
      const { body, rerender } = buildStoryboardSave(detail, pending, guard, renderRef.current.canRender)
      if (unsupportedFixedRenderingEdits(body.rendering ?? null, detail.rendering).length > 0)
        return { reason: t`This fixed-layout page can only save text and line-break edits. Remove the added formatting (such as bold or a new style), or discard the edit.` }
      try {
        const saved = await api.saveStoryboard(label, targetPageId, body)
        onWritten()
        await queryClient.invalidateQueries({ queryKey: ["books", label, "pages", targetPageId] })
        // Not waited for: it draws every page's small picture again, and the page can't be edited until its save ends.
        void queryClient.invalidateQueries({ queryKey: ["books", label, "pages"] })
        invalidateStoryboardDependents(queryClient, label)
        if (rerender.length > 0) {
          const { apiKey: key } = renderRef.current
          void (async () => {
            for (const sectionIndex of rerender) {
              // Only sections put back in the book that have no HTML: nothing made by hand is replaced (develop's "unprune").
              const targetSectionId = body.sectioning?.sections[sectionIndex]?.sectionId
              const failed = await api
                .reRenderPage(label, targetPageId, key, sectionIndex, undefined, { origin: { kind: "unprune", scope: "section" }, targetSectionId })
                .then(() => false)
                .catch((err: unknown) => {
                  toast.error(knownErrorMessage(err) ?? t`Re-render failed`)
                  return true
                })
              if (!failed) continue
              // Guarded on the sectioning this save wrote: a newer change since is not touched.
              await api
                .saveStoryboard(label, targetPageId, {
                  sectioning: body.sectioning,
                  renderingInSync: false,
                  baseVersion: saved.sectioningVersion ?? 0,
                })
                .catch(() => {})
              invalidateStoryboardDependents(queryClient, label)
              return
            }
          })()
        }
        return null
      } catch (err) {
        // Rejected as stale: load the page as the book has it now (the changes stay; Discard shows it).
        if (err instanceof ApiError && err.status === 409) {
          await queryClient.invalidateQueries({ queryKey: ["books", label, "pages", targetPageId] }).catch(() => {})
          const now = queryClient.getQueryData(pageQueryOptions(label, targetPageId).queryKey)
          return { reason: knownErrorMessage(err), outrun: !!now && saveIsOutrun(now, pending, guard, renderRef.current.canRender) }
        }
        return { reason: knownErrorMessage(err) }
      }
    },
    [label, queryClient, t],
  )

  const shownPage = useRef(pageId)
  shownPage.current = pageId
  const openPageRef = useRef(onOpenPage)
  openPageRef.current = onOpenPage
  const openPage = useCallback((id: string) => openPageRef.current?.(id), [])

  const clearPage = useCallback(() => {
    baseRef.current = null
    setDrafts({})
    setOverrides({})
    setPendingSectioning(null)
    setAnswers({})
  }, [])

  /**
   * Saves a page's changes, whichever page is on screen by the time it ends. The changes are let go only once they
   * are in the book: a page left with a failed save keeps them (`left`) and has them again when it is opened.
   */
  const savePage = useCallback(
    (targetPageId: string, changes: LeftPage): Promise<boolean> => {
      const current = running.current.get(targetPageId)
      // Left while its own Save was on the way: the same changes, one request.
      if (current && samePending(current.pending, changes.pending)) return current.done
      const written = () => {
        const kept = left.current.get(targetPageId)
        if (!kept || !samePending(kept.pending, changes.pending)) return
        left.current.delete(targetPageId)
        redraw()
      }
      const done = persist(targetPageId, changes.pending, changes.base, written).then((failure) => {
        running.current.delete(targetPageId)
        const here = shownPage.current === targetPageId
        if (!failure) {
          written()
          if (here && samePending(pendingRef.current, changes.pending)) clearPage()
          else if (!here) toast.success(changes.pending.sectioning ? t`Page changes saved as a new version.` : t`Style changes saved as a new version.`)
        } else if (here && !failure.outrun) {
          // Outrun by a newer version: the notice over the page says so, with what to do.
          toast.error(failure.reason ?? t`Saving the changes failed.`)
        }
        // A page that isn't on screen says so in the save bar, with the way back to it.
        redraw()
        return !failure
      })
      running.current.set(targetPageId, { ...changes, done })
      redraw()
      return done
    },
    [persist, clearPage, redraw, t],
  )

  const previousPage = useRef(pageId)
  useEffect(() => {
    if (previousPage.current === pageId) return
    const leaving = previousPage.current
    const changes: LeftPage = { pending: pendingRef.current, base: baseRef.current }
    previousPage.current = pageId
    setSelection(null)
    setFocusedSection(null)
    clearPage()
    if (leaving && hasChanges(changes.pending)) {
      left.current.set(leaving, changes)
      void savePage(leaving, changes)
    }
    const back = pageId ? left.current.get(pageId) : undefined
    if (!pageId || !back) return
    left.current.delete(pageId)
    baseRef.current = back.base
    setDrafts(back.pending.drafts)
    setOverrides(back.pending.drafts)
    setPendingSectioning(back.pending.sectioning)
    setAnswers(back.pending.answers ?? {})
    redraw()
  }, [pageId, savePage, clearPage, redraw])

  const dirty = hasChanges({ drafts, sectioning: pendingSectioning, answers })
  const base = baseRef.current
  const now = page.data?.versions
  const newSectioning = !!now && base?.pageId === pageId && base.sectioning !== (now.sectioning ?? 0)
  const newRendering = !!now && base?.pageId === pageId && base.rendering !== (now.rendering ?? 0)
  const outrun = useMemo(() => {
    if (!dirty || saving || !page.data || !baseRef.current || (!newSectioning && !newRendering)) return false
    return saveIsOutrun(page.data, { drafts, sectioning: pendingSectioning, answers }, baseRef.current, canRender)
  }, [dirty, saving, page.data, newSectioning, newRendering, drafts, pendingSectioning, answers, canRender])
  // With nothing pending the next change starts from the page as it is then.
  useEffect(() => {
    if (!dirty) baseRef.current = null
  }, [dirty])

  useEffect(() => {
    if (!enabled || locked) setSelection(null)
  }, [enabled, locked])

  // A page drawn from the PDF has no sections to edit here: they belong to Sectioning (develop's #1206).
  const drawnFromPdf = !!page.data?.renderTree
  const savedSectioning = drawnFromPdf ? null : (page.data?.sectioningTree ?? null)
  const savedRendering = page.data?.rendering?.sections

  const discard = useCallback(() => {
    for (const sectionIndex of Object.keys(pendingRef.current.drafts)) {
      frames.current.get(Number(sectionIndex))?.resetContent()
    }
    clearPage()
    setSelection(null)
  }, [clearPage])

  const kept = [...left.current.keys()].filter((id) => !running.current.has(id))
  // The list as one value: a new array on each draw would draw every reader of the context again.
  const keptKey = `${left.current.size}:${kept.join(",")}`
  const keptPages = useMemo(() => kept.map((id) => ({ pageId: id, pageNumber: pageNumberOf(id) })), [keptKey, pageNumberOf])

  const value = useMemo<CanvasEditingValue>(
    () => ({
      enabled,
      pageId,
      locked,
      lockReason,
      holdForRestore: (next) => {
        if (next && hasChanges(pendingRef.current)) return false
        setRestoring(next)
        return true
      },
      selection,
      select: (next) => {
        setSelection(locked ? null : next)
        if (next) setFocusedSection(next.sectionIndex)
      },
      focusedSection,
      focusSection: (sectionIndex) => {
        setSelection(null)
        setFocusedSection(sectionIndex)
      },
      registerFrame: (sectionIndex, handle) => {
        if (handle) frames.current.set(sectionIndex, handle)
        else frames.current.delete(sectionIndex)
      },
      frame: (sectionIndex) => frames.current.get(sectionIndex) ?? null,
      recordEdit: (sectionIndex, html, options) => {
        // What is being saved is what was there when Save was pressed: a change made meanwhile would be half in it.
        if (locked || saving) return
        startEdit()
        setDrafts((previous) => ({ ...previous, [sectionIndex]: html }))
        if (options?.reload) setOverrides((previous) => ({ ...previous, [sectionIndex]: html }))
      },
      draftHtml: (sectionIndex) => drafts[sectionIndex],
      restoreDraft: (sectionIndex, html) =>
        setDrafts((previous) => {
          if (html !== undefined) return { ...previous, [sectionIndex]: html }
          const { [sectionIndex]: _dropped, ...rest } = previous
          return rest
        }),
      sectionHtml: (sectionIndex) =>
        drafts[sectionIndex] ?? savedRendering?.find((section) => section.sectionIndex === sectionIndex)?.html,
      sourceOverride: (sectionIndex) => overrides[sectionIndex],
      drawnFromPdf,
      fixedLayout: (sectionIndex) =>
        savedRendering?.find((section) => section.sectionIndex === sectionIndex)?.sectionType === "fixed-layout-page",
      pendingSectioning,
      sectionTree: pendingSectioning ?? savedSectioning,
      hideLeaves: (sectionIndex, ids, hidden) => {
        if (locked || saving || drawnFromPdf) return
        startEdit()
        setPendingSectioning((pending) => {
          const base = pending ?? savedSectioning
          if (!base) return pending
          const next = withLeavesHidden(base, sectionIndex, ids, hidden)
          return sectioningChanged(savedSectioning, next) ? next : null
        })
      },
      togglePruned: (sectionIndex) => {
        if (locked || saving || drawnFromPdf) return
        startEdit()
        setPendingSectioning((pending) => nextPendingSectioning(savedSectioning, pending, sectionIndex))
      },
      updateSectioning: (updater) => {
        if (locked || saving || drawnFromPdf) return
        startEdit()
        setPendingSectioning((pending) => {
          const base = pending ?? savedSectioning
          if (!base) return pending
          const next = updater(base)
          return next === base ? pending : next
        })
      },
      setSectionType: (sectionIndex, sectionType) => {
        if (locked || saving || drawnFromPdf) return
        startEdit()
        setPendingSectioning((pending) => {
          const base = pending ?? savedSectioning
          if (!base) return pending
          const next = withSectionType(base, sectionIndex, sectionType)
          return sectioningChanged(savedSectioning, next) ? next : null
        })
      },
      activityAnswers: (sectionIndex) =>
        answers[sectionIndex] ?? savedRendering?.find((section) => section.sectionIndex === sectionIndex)?.activityAnswers,
      editActivityAnswers: (sectionIndex, patch) => {
        if (locked || saving) return
        const built = savedRendering?.find((section) => section.sectionIndex === sectionIndex)
        if (!built) return
        const html = pendingRef.current.drafts[sectionIndex] ?? built.html
        const next = withActivityAnswers(
          {
            sectionType: (pendingRef.current.sectioning ?? savedSectioning)?.sections[sectionIndex]?.sectionType,
            html,
            answers: pendingRef.current.answers?.[sectionIndex] ?? built.activityAnswers ?? {},
          },
          patch,
        )
        if (!next) return
        startEdit()
        setAnswers((previous) => ({ ...previous, [sectionIndex]: next.answers }))
        if (next.html === html) return
        setDrafts((previous) => ({ ...previous, [sectionIndex]: next.html }))
        setOverrides((previous) => ({ ...previous, [sectionIndex]: next.html }))
      },
      editActivityText: (sectionIndex, dataId, text) => {
        if (locked || saving) return
        const html = pendingRef.current.drafts[sectionIndex] ?? savedRendering?.find((section) => section.sectionIndex === sectionIndex)?.html
        const next = html ? withActivityText(html, dataId, text) : null
        startEdit()
        if (next !== null) {
          setDrafts((previous) => ({ ...previous, [sectionIndex]: next }))
          setOverrides((previous) => ({ ...previous, [sectionIndex]: next }))
          return
        }
        setPendingSectioning((pending) => {
          const base = (pending ?? savedSectioning) as SectioningData | null
          const nodes = base?.sections[sectionIndex]?.nodes
          if (!base || !nodes) return pending
          const changed = withSectionNodes(base, sectionIndex, editLeafText(nodes, dataId, text)) as SectioningTree
          return sectioningChanged(savedSectioning, changed) ? changed : null
        })
      },
      dirty,
      outrun,
      saving,
      save: async () => {
        if (pageId && hasChanges(pendingRef.current)) await savePage(pageId, { pending: pendingRef.current, base: baseRef.current })
      },
      discard,
      keptPages,
      openPage,
      unsaved: dirty || left.current.size > 0,
      saveAll: async () => {
        const pages = new Map(left.current)
        if (pageId && hasChanges(pendingRef.current)) pages.set(pageId, { pending: pendingRef.current, base: baseRef.current })
        const saved = await Promise.all([...pages].map(([id, changes]) => savePage(id, changes)))
        if (!saved.includes(false)) return
        const message = t`Saving the changes failed.`
        if (saved[[...pages.keys()].indexOf(pageId ?? "")] !== false) toast.error(message)
        throw new Error(message)
      },
      discardAll: () => {
        left.current.clear()
        discard()
        redraw()
      },
    }),
    [enabled, pageId, locked, lockReason, selection, focusedSection, drafts, overrides, answers, pendingSectioning, savedSectioning, drawnFromPdf, savedRendering, dirty, outrun, saving, savePage, discard, keptKey, openPage, redraw, startEdit, t],
  )

  return <CanvasEditingContext value={enabled ? value : DISABLED}>{children}</CanvasEditingContext>
}
