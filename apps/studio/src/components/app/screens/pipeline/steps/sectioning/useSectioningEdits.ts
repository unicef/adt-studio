import { useCallback, useEffect, useMemo, useRef, useState, type ComponentType } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { useLingui } from "@lingui/react/macro"
import { Copy, Merge, Save, Scissors, Trash2 } from "lucide-react"
import { pageQueryOptions } from "@/hooks/use-pages"
import type { PageSectioningOutput, PageSectioningSection, StageName, StoryboardPageProtection } from "@adt/types"
import { rebaseSectioningDraft } from "@/components/pipeline/stages/sectioning/rebase-sectioning-draft"
import { api, ApiError, type PageDetail } from "@/api/client"
import { sectioningErrorMessage } from "@/lib/sectioning-error"
import { useStoryboardMergeConsent } from "@/hooks/use-storyboard-merge-consent"
import { invalidateStoryboardDependents } from "@/hooks/use-page-mutations"
import { useDownstreamWithOutput } from "@/hooks/use-downstream-with-output"
import { usePendingChanges } from "@/components/pipeline/components/change-summary"
import { useFloatingSave, useLeaveQuestionOpen } from "@/components/pipeline/components/floating-save"
import { useUnsavedCloseGuard } from "@/components/close-guard/CloseGuard"
import { toast } from "@/components/ui/sonner"
import { SECTIONING_SAVE_MODE, type SaveConsequences, type SaveMode } from "./page/saveModel"
import { keepLeftChange, leftNoticeId, onLeftChange, takeLeftChange } from "./leftChanges"

export interface SectioningPendingOp {
  title: string
  description?: string
  confirmLabel: string
  icon: ComponentType<{ className?: string }>
  colorClass: string
  run: () => void
  /** Auto-save's "reset the Storyboard?" question: cancelling drops the unsaved edit instead of asking again. */
  discardOnCancel?: boolean
  /** The page view lists what the save costs later stages (SF01): "Storyboard will need to be built again · …". */
  costly?: boolean
  /** No Undo for this change (two pages, edited activities, duplicate, delete): the question must not promise one. */
  noUndo?: boolean
  /** The question joins sections: it also says what would be lost on a page edited by hand in Storyboard. */
  join?: JoinAt
}

/** Which two sections are joined: the one at `sectionIndex` and the one before or after it, here or on the next page. */
export interface JoinAt {
  sectionIndex: number
  direction: "prev" | "next"
  crossPage?: boolean
}

/** Page view, mode "apply": changes waiting on the page for one Apply (free Undo while they wait). */
export interface SectioningDrafts {
  count: number
  apply: () => void
  undo: () => void
}

export interface SectioningEdits {
  mergedSections: PageSectioningSection[]
  /** The parts as the book has them (no waiting change): the page view shows these while a save question is open (NF01). */
  savedSections: PageSectioningSection[]
  pendingBySectionId: Record<string, PageSectioningSection>
  dirty: boolean
  saving: boolean
  structuralBusy: boolean
  structuralDisabled: boolean
  saveError: string | null
  downstreamAffected: StageName[]
  pendingOp: SectioningPendingOp | null
  cancelPendingOp: () => void
  confirmPendingOp: () => void
  /** One part, or several at once (one change, one Undo). `question` names the change in the save question (NF05). */
  changeSection: (next: PageSectioningSection | PageSectioningSection[], options?: { now?: boolean; question?: string }) => void
  mergeSection: (sectionIndex: number, direction: "prev" | "next") => void
  mergeSectionCrossPage: (sectionIndex: number, direction: "prev" | "next") => void
  requestSectionMerge: (label: string, at: JoinAt) => void
  requestSplitSection: (
    sectionIndex: number,
    at: { beforeNodeIndex: number } | { beforeNodeId: string },
  ) => void
  requestCloneSection: (sectionIndex: number) => void
  requestDeleteSection: (sectionIndex: number) => void
  /** Run at once, no question (the page view asks in its own words through `requestOp`). */
  splitSection: (sectionIndex: number, at: { beforeNodeIndex: number } | { beforeNodeId: string }) => void
  cloneSection: (sectionIndex: number) => void
  deleteSection: (sectionIndex: number) => void
  /** Results view a/b: the last saved change, while Undo is offered (6 s). */
  lastChange: { at: number; kind: "saved"; undo: (question?: string) => void } | null
  /** Save the pending field edits now (the tick's Try again); a failed page-view change is tried again. */
  saveNow: () => void
  /** Page view: forget a failed change (the parts already show the saved state). */
  dismissError: () => void
  /** Page view: a failed change can be tried again. */
  canRetry: boolean
  /** Page view: someone else's save changed the same parts; nothing is saved until one side is picked (develop's words). */
  conflict: { resolve: (choice: "draft" | "latest") => void } | null
  /**
   * Page view: a split, join, duplicate, delete or Undo the server refused. Nothing was changed, so there is nothing to
   * keep or take back, only the page as it is saved now. `changed`: someone else's save came first.
   */
  structuralFailure: { changed: boolean; loadLatest: () => void } | null
  /** Page view, mode "apply": the changes waiting for Apply, or null. */
  drafts: SectioningDrafts | null
  /** Ask before an operation (the page view's own words), applying waiting changes first. */
  requestOp: (op: SectioningPendingOp) => void
  /**
   * Sectioning page view: split or join on this page at once, no "cannot be undone" dialog. Each route writes a new
   * `page-sectioning` version (and `web-rendering` when the Storyboard has run); Undo moves both back to the versions
   * before the change (`…/versions/:node/:pageId/restore`). `then` changes the new second part in the same step
   * (split → kind / put back), still one Undo. The first change on a page that resets later stages asks once.
   */
  splitNow: (
    sectionIndex: number,
    at: { beforeNodeIndex: number } | { beforeNodeId: string },
    then?: { sectionType?: string; isPruned?: boolean },
    /** The question's words when the split costs later stages' output. */
    words?: { title: string; confirmLabel: string },
  ) => void
  joinNow: (sectionIndex: number, direction: "prev" | "next", words?: { title: string; confirmLabel: string }) => void
  /** The last split / join, while Undo is offered. */
  lastStructural: { at: number; kind: "split" | "join"; undo: () => void } | null
}

/** Field edits are typed in the role tree: save once typing settles. */
const AUTO_SAVE_MS = 700

const NO_SECTIONS: PageSectioningSection[] = []

/** A split or join that never went out: the changes waiting on the page could not be saved before it. */
class WaitingChangesNotSaved extends Error {}

const editedByHand = (page: StoryboardPageProtection) => page.exists && (page.classification === "manual" || page.classification === "unknown")
const joinKey = ({ sectionIndex, direction, crossPage }: JoinAt) => `${sectionIndex}:${direction}:${!!crossPage}`

export function useSectioningEdits(
  label: string,
  pageId: string,
  page: PageDetail,
  options: {
    /** The Sectioning page view: changes save on their own (see `page/saveModel.ts`). */
    autoSave?: boolean
    /** What a save costs later stages; each costly save asks first (null: nothing to lose, save at once). */
    consequences?: SaveConsequences | null
    mode?: SaveMode
  } = {},
): SectioningEdits {
  const autoSave = options.autoSave === true
  const costly = autoSave && !!options.consequences
  const mode = options.mode ?? SECTIONING_SAVE_MODE
  // Mode "apply": costly changes wait on the page until Apply.
  const drafting = costly && mode === "apply"
  const { t } = useLingui()
  const queryClient = useQueryClient()

  const [pendingBySectionId, setPendingBySectionId] = useState<Record<string, PageSectioningSection>>({})
  const [saving, setSaving] = useState(false)
  const savePromiseRef = useRef<Promise<void> | null>(null)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [structuralBusy, setStructuralBusy] = useState(false)
  const [pendingOp, setPendingOp] = useState<SectioningPendingOp | null>(null)
  // Page view: the versions before the last split / join, for Undo.
  // `after*` are the versions the change produced: Undo's restore is guarded on them, so it never rolls back a newer
  // change someone else made since.
  const [lastStructuralState, setLastStructuralState] = useState<{
    at: number
    kind: "split" | "join"
    sectioning: number
    rendering: number | null
    afterSectioning: number
    afterRendering: number | null
  } | null>(null)
  // Results view a/b (auto-save): the sections before the last saved change, for Undo.
  const [lastSnapshot, setLastSnapshot] = useState<{ at: number; before: PageSectioningSection[] } | null>(null)
  // Page view: a change that failed to save, kept so "Try again" can send it once more (the parts show the saved state).
  const [failedPending, setFailedPending] = useState<Record<string, PageSectioningSection> | null>(null)
  // The same change with the newer save's values where both sides changed the same thing (null: nothing overlaps).
  const [latestPending, setLatestPending] = useState<Record<string, PageSectioningSection> | null>(null)
  const [structuralFailed, setStructuralFailed] = useState<"changed" | "failed" | null>(null)
  // A rejected change that could not be moved onto the newer page (it did not load): "Try again" moves it first.
  const unmoved = useRef(false)
  // A click (kind, in / out) saves at once; typing in the role tree waits for it to settle.
  const immediate = useRef(false)
  // Try again after a confirmed save: it was already confirmed.
  const skipConfirm = useRef(false)
  // The waiting change's own question ("Put pages 4–5 in the book?"), so the save question names it (NF05).
  const question = useRef<string | null>(null)
  // Mode "apply": the waiting changes before each change, for Undo.
  const [draftHistory, setDraftHistory] = useState<Record<string, PageSectioningSection>[]>([])

  const downstreamAffected = useDownstreamWithOutput("sectioning")
  // Primitive derivation: the hook returns a fresh array every render, which
  // would otherwise defeat `requestSave`'s memoization.
  const hasDownstream = downstreamAffected.length > 0

  // Edit guard (develop's `baseVersion`): the server rejects a write whose base is not its current
  // `page-sectioning` version (409), so a change made against stale parts never overwrites newer ones.
  // `?? 0` is the server's own value for "no version yet" (`assertEditVersion`). Structural ops are guarded on
  // the version of the parts on screen; field edits on the version they were made against, captured when the
  // first one is made (never from a later refetch, which would make the guard pass over a newer write).
  const displayedVersionRef = useRef(page.versions.sectioning ?? 0)
  displayedVersionRef.current = page.versions.sectioning ?? 0
  const editBaseRef = useRef<number | null>(null)
  // The page those changes were made on: a rejected save is moved from it onto the newer one.
  const editTreeRef = useRef<PageSectioningOutput | null>(null)
  const displayedTreeRef = useRef(page.sectioningTree)
  displayedTreeRef.current = page.sectioningTree
  const captureEditBase = useCallback(() => {
    if (editBaseRef.current !== null) return
    editBaseRef.current = displayedVersionRef.current
    editTreeRef.current = (displayedTreeRef.current ?? null) as PageSectioningOutput | null
  }, [])
  /** Develop's rebase of a rejected change (409): what is left to save on the page as it is now, for either choice. */
  const moveOntoLatest = useCallback(
    async (pending: Record<string, PageSectioningSection>) => {
      const base = editTreeRef.current
      if (!base) return null
      const latestPage = await queryClient.fetchQuery({ ...pageQueryOptions(label, pageId), staleTime: 0 })
      const latest = latestPage.sectioningTree as PageSectioningOutput | null
      if (!latest) return null
      const draft = { ...base, sections: base.sections.map((section) => pending[section.sectionId] ?? section) }
      const saved = new Map(latest.sections.map((section) => [section.sectionId, JSON.stringify(section)]))
      const changed = (tree: PageSectioningOutput) =>
        Object.fromEntries(tree.sections.filter((section) => saved.has(section.sectionId) && saved.get(section.sectionId) !== JSON.stringify(section)).map((section) => [section.sectionId, section]))
      const mine = rebaseSectioningDraft(base, draft, latest)
      return { version: latestPage.versions.sectioning ?? 0, tree: latest, mine: changed(mine.value), latest: mine.conflicts.length ? changed(rebaseSectioningDraft(base, draft, latest, "latest").value) : null }
    },
    [queryClient, label, pageId],
  )
  /** Why a save failed, in the UI language: the server's own sentences are English and written for developers. */
  const failureWords = useCallback(
    (err: unknown) => {
      if (err instanceof ApiError) {
        const known = sectioningErrorMessage(err.message, err.code ?? undefined)
        // It hands back the server's own sentence when it has no words for it.
        if (known && known !== err.message) return known
        if (err.status === 409) return t`This page was changed meanwhile. Your change was not saved.`
      }
      return t`The change could not be saved. Try again.`
    },
    [t],
  )
  // A rejected save (409): show the page as the book has it now, and let the next save start from that version.
  const onEditConflict = useCallback(
    (err: unknown) => {
      if (!(err instanceof ApiError) || err.status !== 409) return
      editBaseRef.current = null
      void queryClient.invalidateQueries({ queryKey: ["books", label, "pages", pageId] })
    },
    [queryClient, label, pageId],
  )

  // Reset pending edits when navigating to a different page — during render so
  // `dirty` is already false on the very first render of the new page, keeping
  // the floating-save entry from re-registering the previous page's edits.
  const [pendingPageId, setPendingPageId] = useState(pageId)
  if (pendingPageId !== pageId) {
    setPendingPageId(pageId)
    editBaseRef.current = null
    // A save still on its way belongs to the page that was left: it ends on its own.
    savePromiseRef.current = null
    setSaving(false)
    setPendingBySectionId({})
    setSaveError(null)
    setPendingOp(null)
    setLastSnapshot(null)
    setLastStructuralState(null)
    setFailedPending(null)
    setLatestPending(null)
    setStructuralFailed(null)
    setDraftHistory([])
  }

  const sectionsFromServer = (page.sectioningTree?.sections ?? NO_SECTIONS) as PageSectioningSection[]
  const reasoning = page.sectioningTree?.reasoning ?? ""
  const pageNumber = page.pageNumber
  const mergedSections = useMemo(
    () => sectionsFromServer.map((s) => pendingBySectionId[s.sectionId] ?? s),
    [sectionsFromServer, pendingBySectionId],
  )
  const dirty = Object.keys(pendingBySectionId).length > 0

  const changeSection = useCallback(
    (next: PageSectioningSection | PageSectioningSection[], changeOptions?: { now?: boolean; question?: string }) => {
      const list = Array.isArray(next) ? next : [next]
      if (list.length === 0) return
      // Undo stays until the next edit (results review); a later edit also ends a split / join's Undo, since moving the
      // version back would drop it silently.
      setLastSnapshot(null)
      setLastStructuralState(null)
      setFailedPending(null)
      setLatestPending(null)
      if (structuralFailed) setSaveError(null)
      setStructuralFailed(null)
      if (changeOptions?.now) immediate.current = true
      question.current = changeOptions?.question ?? null
      if (drafting) setDraftHistory((history) => [...history, pendingBySectionId])
      captureEditBase()
      setPendingBySectionId((prev) => ({ ...prev, ...Object.fromEntries(list.map((section) => [section.sectionId, section])) }))
    },
    [drafting, pendingBySectionId, captureEditBase, structuralFailed],
  )

  const handleDiscard = useCallback(() => {
    question.current = null
    editBaseRef.current = null
    setPendingBySectionId({})
    setSaveError(null)
    setDraftHistory([])
  }, [])

  // Counts the pages left, so a save knows whether the visit it was made in is still on screen.
  const visit = useRef(0)
  const performSave = useCallback((leaving = false): Promise<void> => {
    if (!dirty) return Promise.resolve()
    if (savePromiseRef.current) return savePromiseRef.current

    const madeIn = visit.current
    const here = () => !leaving && visit.current === madeIn
    // Read before the page can change: leaving it clears them.
    const baseVersion = editBaseRef.current ?? displayedVersionRef.current
    const tree = editTreeRef.current
    const savePromise = (async () => {
      if (here()) {
        setSaving(true)
        setSaveError(null)
      }
      try {
        const payload: PageSectioningOutput = { reasoning, sections: mergedSections }
        const before = sectionsFromServer
        const saved = await api.updateSectioning(label, pageId, { ...payload, baseVersion })
        if (!here()) {
          void queryClient.invalidateQueries({ queryKey: ["books", label, "pages"] })
          invalidateStoryboardDependents(queryClient, label)
          return
        }
        question.current = null
        editBaseRef.current = null
        // The page shows the saved parts (and their new version, the next change's guard) at once: without this, the
        // stale copy would show the old parts until the refetch lands (a decided card flickered back to open for a
        // frame), and a change made before it lands would be rejected as stale.
        displayedVersionRef.current = saved.version
        queryClient.setQueryData(pageQueryOptions(label, pageId).queryKey, (old) =>
          old && old.sectioningTree
            ? {
                ...old,
                sectioningTree: { ...old.sectioningTree, sections: mergedSections },
                versions: { ...old.versions, sectioning: saved.version },
              }
            : old,
        )
        setPendingBySectionId({})
        setDraftHistory([])
        setLastSnapshot({ at: Date.now(), before })
        // Refresh in the background: the unsaved-changes guard awaits this
        // function, and `invalidateQueries` only settles once refetches finish.
        void queryClient.invalidateQueries({ queryKey: ["books", label, "pages", pageId] })
        void queryClient.invalidateQueries({ queryKey: ["books", label, "pages"] })
        invalidateStoryboardDependents(queryClient, label)
      } catch (err) {
        if (!here()) {
          // Nobody is on the page to read why: a notice says so, and the change is there again when the page opens.
          toast.error(t`The change on page ${pageNumber} could not be saved. Open the page to try again.`, { id: leftNoticeId(label, pageId) })
          // After the notice: a page already open again takes the change back, and the notice with it.
          keepLeftChange(label, pageId, { pending: pendingBySectionId, tree })
          void queryClient.invalidateQueries({ queryKey: ["books", label, "pages", pageId] })
          throw err
        }
        const rejected = err instanceof ApiError && err.status === 409
        const moved = autoSave && !drafting && rejected ? await moveOntoLatest(pendingBySectionId).catch(() => null) : null
        onEditConflict(err)
        // The newer page already says what this change said: there is nothing left to save, and nothing to report.
        if (moved && !moved.latest && Object.keys(moved.mine).length === 0) {
          // A split or join that waited for this save goes on from the newer version, if it has the same parts in the same places.
          const places = (sections: PageSectioningSection[]) => JSON.stringify(sections.map((section) => [section.sectionId, section.nodes]))
          if (places(moved.tree.sections) === places(mergedSections)) displayedVersionRef.current = moved.version
          setPendingBySectionId({})
          return
        }
        setSaveError(failureWords(err))
        // Page view (saves on its own): the parts go back to the saved state and the change is kept for "Try again",
        // so nothing on screen claims a change the book does not have. Waiting changes (mode "apply") stay.
        if (autoSave && !drafting) {
          const left = moved ? moved.mine : pendingBySectionId
          setFailedPending(Object.keys(left).length > 0 ? left : null)
          setLatestPending(moved?.latest ?? null)
          unmoved.current = rejected && !moved
          editBaseRef.current = null
          setPendingBySectionId({})
        }
        // Rethrow so "Save & leave" does not navigate away after a failed save.
        throw err
      } finally {
        if (here()) setSaving(false)
      }
    })()

    savePromiseRef.current = savePromise
    void savePromise.then(
      () => {
        if (savePromiseRef.current === savePromise) savePromiseRef.current = null
      },
      () => {
        if (savePromiseRef.current === savePromise) savePromiseRef.current = null
      },
    )
    return savePromise
  }, [dirty, reasoning, mergedSections, sectionsFromServer, label, pageId, queryClient, failureWords, autoSave, drafting, pendingBySectionId, onEditConflict, moveOntoLatest, pageNumber, t])

  // Saving resets the storyboard chain, so confirm first when completed
  // downstream stages would be lost — cancelling leaves the edits pending.
  const requestSave = useCallback(() => {
    if (!dirty || saving) return
    if (hasDownstream) {
      setPendingOp({
        title: t`Save section changes?`,
        confirmLabel: t`Save changes`,
        icon: Save,
        colorClass: "bg-sky-600 hover:bg-sky-700",
        run: () => void performSave().catch(() => {}),
      })
      return
    }
    void performSave().catch(() => {})
  }, [dirty, saving, hasDownstream, performSave, t])

  // Develop's Storyboard protection: a join replaces part of a built page, and the server takes it only with the
  // person's agreement about the pages as they are. The question reads them first and names the ones edited by hand;
  // the join reads them again after the waiting changes are saved, and goes on only if those pages are still the same.
  const prepareMerge = useStoryboardMergeConsent(label, pageId)
  const prepareRef = useRef(prepareMerge)
  prepareRef.current = prepareMerge
  const pageRef = useRef(page)
  pageRef.current = page
  const agreed = useRef<{ key: string; pages: StoryboardPageProtection[] } | null>(null)
  const beforeJoin = useCallback(
    async (at: JoinAt, ask: (warnings: string | undefined) => void) => {
      agreed.current = null
      try {
        const { consent, warnings } = await prepareRef.current(pageId, at.sectionIndex, at.direction, !!at.crossPage, pageRef.current)
        agreed.current = { key: joinKey(at), pages: consent.pages.filter(editedByHand) }
        ask(warnings.join(" ") || undefined)
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") return
        setSaveError(t`Saved content could not be verified. Try again.`)
        if (autoSave) setStructuralFailed("failed")
        void queryClient.invalidateQueries({ queryKey: ["books", label, "pages"] })
      }
    },
    [label, pageId, autoSave, queryClient, t],
  )
  const joinConsent = useCallback(
    async (at: JoinAt, detail: PageDetail) => {
      const prepared = await prepareRef.current(pageId, at.sectionIndex, at.direction, !!at.crossPage, detail)
      const known = agreed.current?.key === joinKey(at) ? agreed.current.pages : []
      const unseen = prepared.consent.pages.filter(editedByHand).some((now) => !known.some((then) => then.pageId === now.pageId && then.renderingVersion === now.renderingVersion))
      // eslint-disable-next-line lingui/no-unlocalized-strings -- shown in the UI's own words (`failureWords`)
      if (unseen) throw new ApiError("The page was edited since the question", 409)
      return prepared
    },
    [pageId],
  )
  const freshPage = useCallback(() => queryClient.fetchQuery({ ...pageQueryOptions(label, pageId), staleTime: 0 }), [queryClient, label, pageId])
  /** Takes the page's Storyboard back to `version`, if it is still the one this screen's change wrote. */
  const restoreRendering = useCallback(
    async (version: number, written: number) => {
      const { protection } = await api.getStoryboardRevertStatus(label, pageId, true)
      const own = protection?.pages.find((each) => each.pageId === pageId)
      // eslint-disable-next-line lingui/no-unlocalized-strings -- shown in the UI's own words (`failureWords`)
      if (!protection || own?.renderingVersion !== written) throw new ApiError("The page was edited since the change", 409)
      await api.restoreVersion(label, "web-rendering", pageId, version, written, { action: "restore", inputReceipt: protection.inputReceipt, pages: [own], sectionIds: [] })
    },
    [label, pageId],
  )

  // Server-side structural ops rewrite sectionIds, so they apply immediately
  // and are blocked while there are unsaved local edits.
  const requestStructuralOp = useCallback(
    (asked: SectioningPendingOp) => {
      if (saving || structuralBusy) return
      if (asked.join) {
        const { join, ...op } = asked
        void beforeJoin(join, (warnings) => askRef.current({ ...op, description: [op.description, warnings].filter(Boolean).join(" ") || undefined }))
        return
      }
      const op = asked
      // Page view: waiting changes are saved with the operation, under the same question.
      if (dirty && autoSave) {
        setPendingOp({
          ...op,
          costly: op.costly ?? costly,
          run: () =>
            void performSave()
              .then(op.run)
              .catch(() => {}),
        })
        return
      }
      if (dirty) {
        setSaveError(t`Save or discard your edits first`)
        return
      }
      setPendingOp(op)
    },
    [saving, structuralBusy, dirty, autoSave, performSave, costly, beforeJoin, t],
  )
  const askRef = useRef(requestStructuralOp)
  askRef.current = requestStructuralOp

  const runStructural = useCallback(
    async (op: () => Promise<string | null>) => {
      if (saving || structuralBusy) return
      setStructuralBusy(true)
      setSaveError(null)
      setStructuralFailed(null)
      try {
        const otherPageId = await op()
        editBaseRef.current = null
        setPendingBySectionId({})
        await queryClient.invalidateQueries({ queryKey: ["books", label, "pages", pageId] })
        // Section ops migrate the index-keyed editable-activities map too.
        await queryClient.invalidateQueries({ queryKey: ["editable-activities", label, pageId] })
        if (otherPageId) {
          await queryClient.invalidateQueries({ queryKey: ["books", label, "pages", otherPageId] })
          await queryClient.invalidateQueries({ queryKey: ["editable-activities", label, otherPageId] })
        }
        await queryClient.invalidateQueries({ queryKey: ["books", label, "pages"] })
        invalidateStoryboardDependents(queryClient, label)
      } catch (err) {
        // The waiting changes' own save has said why, and keeps them for "Try again".
        if (err instanceof WaitingChangesNotSaved) return
        setSaveError(failureWords(err))
        if (autoSave) setStructuralFailed(err instanceof ApiError && err.status === 409 ? "changed" : "failed")
        onEditConflict(err)
      } finally {
        setStructuralBusy(false)
      }
    },
    [saving, structuralBusy, queryClient, label, pageId, failureWords, autoSave, onEditConflict],
  )

  const mergeSection = useCallback(
    (sectionIndex: number, direction: "prev" | "next") =>
      void runStructural(async () => {
        const baseVersion = displayedVersionRef.current
        const { consent } = await joinConsent({ sectionIndex, direction }, await freshPage())
        await api.mergeSection(label, pageId, sectionIndex, direction, false, baseVersion, consent)
        return null
      }),
    [runStructural, joinConsent, freshPage, label, pageId],
  )

  const mergeSectionCrossPage = useCallback(
    (sectionIndex: number, direction: "prev" | "next") =>
      void runStructural(async () => {
        const baseVersion = displayedVersionRef.current
        const { consent, targetBaseVersion } = await joinConsent({ sectionIndex, direction, crossPage: true }, await freshPage())
        const result = await api.mergeSectionCrossPage(label, pageId, sectionIndex, direction, baseVersion, targetBaseVersion, consent)
        return result.targetPageId
      }),
    [runStructural, joinConsent, freshPage, label, pageId],
  )

  const requestSectionMerge = useCallback(
    (opLabel: string, at: JoinAt) =>
      requestStructuralOp({
        title: t`Confirm merge`,
        description: t`Are you sure you want to ${{ label: opLabel }}? This action cannot be undone.`,
        join: at,
        confirmLabel: t`Continue`,
        icon: Merge,
        colorClass: "bg-sky-600 hover:bg-sky-700",
        run: () => (at.crossPage ? mergeSectionCrossPage : mergeSection)(at.sectionIndex, at.direction),
      }),
    [requestStructuralOp, mergeSection, mergeSectionCrossPage, t],
  )

  const splitSection = useCallback(
    (sectionIndex: number, at: { beforeNodeIndex: number } | { beforeNodeId: string }) =>
      void runStructural(async () => {
        await api.splitSection(label, pageId, sectionIndex, at, displayedVersionRef.current)
        return null
      }),
    [runStructural, label, pageId],
  )
  const cloneSection = useCallback(
    (sectionIndex: number) =>
      void runStructural(async () => {
        await api.cloneSection(label, pageId, sectionIndex, displayedVersionRef.current)
        return null
      }),
    [runStructural, label, pageId],
  )
  const deleteSection = useCallback(
    (sectionIndex: number) =>
      void runStructural(async () => {
        await api.deleteSection(label, pageId, sectionIndex, displayedVersionRef.current)
        return null
      }),
    [runStructural, label, pageId],
  )

  const requestSplitSection = useCallback(
    (sectionIndex: number, at: { beforeNodeIndex: number } | { beforeNodeId: string }) => {
      const opLabel = t`split this section`
      requestStructuralOp({
        title: t`Split section`,
        description: t`Are you sure you want to ${{ label: opLabel }}? This action cannot be undone.`,
        confirmLabel: t`Split`,
        icon: Scissors,
        colorClass: "bg-sky-600 hover:bg-sky-700",
        run: () =>
          void runStructural(async () => {
            await api.splitSection(label, pageId, sectionIndex, at, displayedVersionRef.current)
            return null
          }),
      })
    },
    [requestStructuralOp, runStructural, label, pageId, t],
  )

  const requestCloneSection = useCallback(
    (sectionIndex: number) => {
      const opLabel = t`duplicate this section`
      requestStructuralOp({
        title: t`Duplicate section`,
        description: t`Are you sure you want to ${{ label: opLabel }}? This action cannot be undone.`,
        confirmLabel: t`Duplicate`,
        icon: Copy,
        colorClass: "bg-sky-600 hover:bg-sky-700",
        run: () =>
          void runStructural(async () => {
            await api.cloneSection(label, pageId, sectionIndex, displayedVersionRef.current)
            return null
          }),
      })
    },
    [requestStructuralOp, runStructural, label, pageId, t],
  )

  const requestDeleteSection = useCallback(
    (sectionIndex: number) =>
      requestStructuralOp({
        title: t`Delete section`,
        description: t`Are you sure you want to delete this section? This action cannot be undone.`,
        confirmLabel: t`Delete`,
        icon: Trash2,
        colorClass: "bg-destructive hover:bg-destructive/90",
        run: () =>
          void runStructural(async () => {
            await api.deleteSection(label, pageId, sectionIndex, displayedVersionRef.current)
            return null
          }),
      }),
    [requestStructuralOp, runStructural, label, pageId, t],
  )

  /** Runs a structural op with Undo: the versions it replaces are read from the server right before it. */
  const runUndoable = useCallback(
    (
      kind: "split" | "join",
      op: (before: PageDetail, baseVersion: number) => Promise<{ sectioningVersion: number; renderingVersion: number | null }>,
      words?: { title: string; confirmLabel: string },
      /** What would be lost on a page edited by hand: always asked first. */
      warnings?: string,
    ) => {
      if (saving || structuralBusy) return
      const go = () =>
        void runStructural(async () => {
          if (dirty)
            await performSave().catch(() => {
              throw new WaitingChangesNotSaved()
            })
          // The parts on screen (after the save above) are what the split / join points at: guard on their version.
          const baseVersion = displayedVersionRef.current
          const before = await freshPage()
          const result = await op(before, baseVersion)
          setLastSnapshot(null)
          if (before.versions.sectioning != null)
            setLastStructuralState({
              at: Date.now(),
              kind,
              sectioning: before.versions.sectioning,
              // A page with nothing built has nothing to bring back, and the server refuses such a version.
              rendering: result.renderingVersion != null && before.rendering?.sections.length ? before.versions.rendering : null,
              afterSectioning: result.sectioningVersion,
              afterRendering: result.renderingVersion,
            })
          return null
        })
      // Each split or join that costs later stages' output says so first, every time (SF01).
      if (costly || warnings) {
        setPendingOp({
          title: words?.title ?? (kind === "split" ? t`Split this part?` : t`Join these parts?`),
          description: [dirty ? t`Your changes waiting on this page are saved with it.` : undefined, warnings].filter(Boolean).join(" ") || undefined,
          confirmLabel: words?.confirmLabel ?? (kind === "split" ? t`Split` : t`Join`),
          icon: kind === "split" ? Scissors : Merge,
          colorClass: "bg-sky-600 hover:bg-sky-700",
          run: go,
          costly,
        })
        return
      }
      go()
    },
    [saving, structuralBusy, runStructural, dirty, performSave, freshPage, costly, t],
  )
  const runUndoableRef = useRef(runUndoable)
  runUndoableRef.current = runUndoable

  const splitNow = useCallback(
    (
      sectionIndex: number,
      at: { beforeNodeIndex: number } | { beforeNodeId: string },
      then?: { sectionType?: string; isPruned?: boolean },
      words?: { title: string; confirmLabel: string },
    ) =>
      runUndoable(
        "split",
        async (before, baseVersion) => {
          const result = await api.splitSection(label, pageId, sectionIndex, at, baseVersion)
          if (!then) return result
          // The second half's kind / in-out is a second write: if it fails, the split is taken back too, so the step
          // is all or nothing (SF06).
          try {
            const fresh = await api.getPage(label, pageId)
            const sections = (fresh.sectioningTree?.sections ?? []) as PageSectioningSection[]
            const second = sections[result.splitSectionIndex]
            if (!second) return result
            sections[result.splitSectionIndex] = { ...second, ...(then.sectionType ? { sectionType: then.sectionType } : {}), ...(then.isPruned !== undefined ? { isPruned: then.isPruned } : {}) }
            // Guarded on the version the split just wrote: a write in between rejects this and takes the split back.
            const saved = await api.updateSectioning(label, pageId, {
              reasoning: fresh.sectioningTree?.reasoning ?? "",
              sections,
              baseVersion: result.sectioningVersion,
            })
            return { ...result, sectioningVersion: saved.version }
          } catch (err) {
            // Each take-back is guarded on the version the split wrote, so it never rolls back someone else's newer write.
            if (before.versions.sectioning != null) await api.restoreVersion(label, "page-sectioning", pageId, before.versions.sectioning, result.sectioningVersion).catch(() => {})
            if (result.renderingVersion != null && before.versions.rendering != null) await restoreRendering(before.versions.rendering, result.renderingVersion).catch(() => {})
            throw err
          }
        },
        words,
      ),
    [runUndoable, restoreRendering, label, pageId],
  )

  const joinNow = useCallback(
    (sectionIndex: number, direction: "prev" | "next", words?: { title: string; confirmLabel: string }) =>
      void beforeJoin({ sectionIndex, direction }, (warnings) =>
        runUndoableRef.current(
          "join",
          async (before, baseVersion) => api.mergeSection(label, pageId, sectionIndex, direction, false, baseVersion, (await joinConsent({ sectionIndex, direction }, before)).consent),
          words,
          warnings,
        ),
      ),
    [beforeJoin, joinConsent, label, pageId],
  )

  // The check bar keeps this Undo from the moment the split or join finished (still busy then); it must run with the
  // current state, not that moment's, or the busy guard would swallow the click.
  const runStructuralRef = useRef(runStructural)
  useEffect(() => {
    runStructuralRef.current = runStructural
  }, [runStructural])
  const lastStructural = useMemo(
    () =>
      lastStructuralState
        ? {
            at: lastStructuralState.at,
            kind: lastStructuralState.kind,
            undo: () => {
              const before = lastStructuralState
              setLastStructuralState(null)
              void runStructuralRef.current(async () => {
                await api.restoreVersion(label, "page-sectioning", pageId, before.sectioning, before.afterSectioning)
                if (before.rendering != null && before.afterRendering != null)
                  await restoreRendering(before.rendering, before.afterRendering)
                return null
              })
            },
          }
        : null,
    [lastStructuralState, restoreRendering, label, pageId],
  )

  const cancelPendingOp = useCallback(() => {
    if (pendingOp?.discardOnCancel) handleDiscard()
    setPendingOp(null)
  }, [pendingOp, handleDiscard])

  const pageIdRef = useRef(pageId)
  pageIdRef.current = pageId
  /** The whole old parts must never go out with the newer version's number, so without the newer page nothing is sent. */
  const moveThenSave = useCallback(
    async (pending: Record<string, PageSectioningSection>) => {
      setSaving(true)
      const moved = await moveOntoLatest(pending).catch(() => null)
      if (pageIdRef.current !== pageId) return
      setSaving(false)
      if (!moved) return
      unmoved.current = false
      const left = Object.keys(moved.mine).length > 0 ? moved.mine : null
      if (moved.latest) {
        setFailedPending(left)
        setLatestPending(moved.latest)
        return
      }
      setSaveError(null)
      setFailedPending(null)
      if (!left) return
      skipConfirm.current = true
      immediate.current = true
      editBaseRef.current = moved.version
      editTreeRef.current = moved.tree
      setPendingBySectionId(left)
    },
    [moveOntoLatest, pageId],
  )

  const saveNow = useCallback(() => {
    if (failedPending && unmoved.current) {
      if (!saving) void moveThenSave(failedPending)
      return
    }
    setSaveError(null)
    setLatestPending(null)
    if (failedPending) {
      // Try the failed change once more: it was already confirmed.
      skipConfirm.current = true
      immediate.current = true
      captureEditBase()
      setPendingBySectionId(failedPending)
      setFailedPending(null)
      return
    }
    void performSave().catch(() => {})
  }, [failedPending, performSave, captureEditBase, saving, moveThenSave])
  const dismissError = useCallback(() => {
    setSaveError(null)
    setStructuralFailed(null)
    setFailedPending(null)
    setLatestPending(null)
  }, [])
  const resolveConflict = useCallback(
    (choice: "draft" | "latest") => {
      if (choice === "draft") return saveNow()
      dismissError()
      // What the newer save did not touch is still the person's: it is saved on top of it.
      if (!latestPending || Object.keys(latestPending).length === 0) return
      skipConfirm.current = true
      immediate.current = true
      captureEditBase()
      setPendingBySectionId(latestPending)
    },
    [saveNow, dismissError, latestPending, captureEditBase],
  )
  const conflict = useMemo(() => (latestPending ? { resolve: resolveConflict } : null), [latestPending, resolveConflict])
  const structuralFailure = useMemo(
    () =>
      structuralFailed
        ? {
            changed: structuralFailed === "changed",
            loadLatest: () => {
              dismissError()
              void queryClient.invalidateQueries({ queryKey: ["books", label, "pages", pageId] })
            },
          }
        : null,
    [structuralFailed, dismissError, queryClient, label, pageId],
  )
  const drafts = useMemo<SectioningDrafts | null>(
    () =>
      drafting && dirty
        ? {
            count: Object.keys(pendingBySectionId).length,
            apply: () => void performSave().catch(() => {}),
            undo: () => {
              const previous = draftHistory[draftHistory.length - 1] ?? {}
              if (Object.keys(previous).length === 0) editBaseRef.current = null
              setPendingBySectionId(previous)
              setDraftHistory(draftHistory.slice(0, -1))
            },
          }
        : null,
    [drafting, dirty, pendingBySectionId, draftHistory, performSave],
  )
  const confirmPendingOp = useCallback(() => {
    if (!pendingOp) return
    setPendingOp(null)
    pendingOp.run()
  }, [pendingOp])

  const { label: pendingLabel, labelKey: pendingLabelKey } = usePendingChanges({
    prev: sectionsFromServer,
    next: dirty ? mergedSections : undefined,
    keyOf: (s) => s.sectionId,
    isEqual: (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b),
    classifyChanged: (before, after) =>
      !!before.isPruned !== !!after.isPruned ? (after.isPruned ? "pruned" : "restored") : "edited",
    // Local edits never add or remove sections — that only happens through the
    // server-side structural ops, which reset the pending map.
    includeAddRemove: false,
    noun: autoSave ? { one: t`part`, other: t`parts` } : { one: t`section`, other: t`sections` },
  })

  // Page view (see `page/saveModel.ts`): a click saves at once, typing once it settles. A save that would cost later
  // stages' output asks first, every time (mode "confirm"), or waits for Apply (mode "apply"). Nothing to lose: it
  // just saves.
  const leaveQuestionOpen = useLeaveQuestionOpen()
  useEffect(() => {
    // The question asked on leaving already covers this change.
    if (!autoSave || !dirty || saving || structuralBusy || saveError || pendingOp || drafting || leaveQuestionOpen) return
    const timer = setTimeout(
      () => {
        immediate.current = false
        if (costly && !skipConfirm.current) {
          setPendingOp({
            title: question.current ?? t`Save this change?`,
            confirmLabel: t`Save change`,
            icon: Save,
            colorClass: "bg-sky-600 hover:bg-sky-700",
            run: () => void performSave().catch(() => {}),
            discardOnCancel: true,
            costly: true,
          })
          return
        }
        skipConfirm.current = false
        void performSave().catch(() => {})
      },
      immediate.current ? 0 : AUTO_SAVE_MS,
    )
    return () => clearTimeout(timer)
  }, [autoSave, dirty, saving, structuralBusy, saveError, pendingOp, drafting, costly, performSave, mergedSections, leaveQuestionOpen, t])

  // Leaving the page or the step before the timer ran: a change that costs nothing is saved at once, without a
  // question (one that does cost is guarded below). Leaving during a save lets that save end on its own.
  const saveOnLeave = useRef<(() => void) | null>(null)
  const waiting = autoSave && dirty && !costly && !saveError
  useEffect(() => {
    const base = editBaseRef.current
    saveOnLeave.current =
      waiting && !saving && !structuralBusy
        ? () => {
            // The page now on screen has its own base and its own save.
            const next = { base: editBaseRef.current, promise: savePromiseRef.current }
            editBaseRef.current = base
            savePromiseRef.current = null
            void performSave(true).catch(() => {})
            editBaseRef.current = next.base
            savePromiseRef.current = next.promise
          }
        : null
  })
  useEffect(() => {
    return () => {
      visit.current += 1
      saveOnLeave.current?.()
      saveOnLeave.current = null
    }
  }, [pageId])
  // Closing the window is the one way out that can't wait for the save.
  useUnsavedCloseGuard(waiting)

  // A change that failed after its page was left: back on the page, with Try again.
  useEffect(() => {
    if (!autoSave) return
    const take = () => {
      const kept = takeLeftChange(label, pageId)
      if (!kept) return
      toast.dismiss(leftNoticeId(label, pageId))
      editTreeRef.current = kept.tree
      // The page may be newer by now: Try again moves the change onto it first.
      unmoved.current = true
      setFailedPending(kept.pending)
      setSaveError(t`The change could not be saved. Try again.`)
    }
    take()
    return onLeftChange(take)
  }, [autoSave, label, pageId, t])

  const lastChange = useMemo(
    () =>
      lastSnapshot
        ? {
            at: lastSnapshot.at,
            kind: "saved" as const,
            undo: (undoQuestion?: string) => {
              setLastSnapshot(null)
              question.current = undoQuestion ?? null
              captureEditBase()
              setPendingBySectionId(Object.fromEntries(lastSnapshot.before.map((section) => [section.sectionId, section])))
            },
          }
        : null,
    [lastSnapshot, captureEditBase],
  )

  const unsaved = !!failedPending || !!latestPending
  useFloatingSave({
    id: `sectioning:${pageId}`,
    stage: "sectioning",
    resetStages: unsaved ? undefined : downstreamAffected,
    // Page view: its own check bar shows the save state; waiting changes (mode "apply") and a change that was not
    // saved (failed, or somebody else's save came first) guard leaving.
    // So does a change that costs later stages' output and was not answered yet.
    dirty: autoSave ? (costly && dirty && !saving) || unsaved : dirty,
    bar: autoSave ? false : undefined,
    saving,
    label: unsaved ? undefined : pendingLabel,
    labelKey: unsaved ? undefined : pendingLabelKey,
    // A change that was not saved is answered on the page (Try again, or which side to keep): only Stay or Discard here.
    onSave: unsaved ? undefined : requestSave,
    // Awaited by the unsaved-changes guard's "Save & leave" — already a
    // deliberate confirmation, so it saves directly without a second dialog.
    onSaveStay: unsaved ? undefined : () => performSave(),
    onDiscard: unsaved ? dismissError : handleDiscard,
    saveDisabledReason: structuralBusy
      ? t`Please wait for the current operation to finish`
      : undefined,
    scope: { page: pageId },
  })

  return {
    mergedSections,
    savedSections: sectionsFromServer,
    pendingBySectionId,
    dirty,
    saving,
    structuralBusy,
    structuralDisabled: autoSave ? saving || structuralBusy : saving || structuralBusy || dirty,
    saveError,
    downstreamAffected,
    pendingOp,
    cancelPendingOp,
    confirmPendingOp,
    changeSection,
    mergeSection,
    mergeSectionCrossPage,
    requestSectionMerge,
    requestSplitSection,
    requestCloneSection,
    requestDeleteSection,
    splitSection,
    cloneSection,
    deleteSection,
    lastChange,
    splitNow,
    joinNow,
    lastStructural,
    saveNow,
    dismissError,
    conflict,
    structuralFailure,
    canRetry: !!failedPending || (dirty && !!saveError),
    drafts,
    requestOp: requestStructuralOp,
  }
}
