import { Button } from "@/components/ui/button"
import { useNavigate } from "@tanstack/react-router"
import { useEffect, useRef, useState } from "react"
import type { StageName } from "@adt/types"
import { useFloatingSave } from "@/components/pipeline/components/floating-save"
import { useSettingsRemount } from "./use-settings-remount"
import { useSettingsReturn } from "./use-settings-return"
import { useRegisterDirtyTabs } from "./use-settings-dirty-tabs"
import { useBookRun } from "./use-book-run"
import { useApiKey, useBookStructuredTextAvailability } from "./use-api-key"
import { useLingui } from "@lingui/react/macro"
import { useSettingsDialog } from "@/components/app/screens/pipeline/settings/StepSettingsDialog/dialogContext"
import { useStoryboardDraft } from "@/components/app/screens/pipeline/settings/choices/storyboardDrafts"
import { storyboardChoiceGroups } from "@/components/pipeline/components/storyboard-run-choices"
import { useStageRunConfirmation } from "@/components/pipeline/components/use-stage-run-confirmation"

/** Quiet period before a background (read-only) Storyboard draft preview is requested. */
const BACKGROUND_PREVIEW_QUIET_MS = 300

export function useStageSettingsBar({
  stage,
  bookLabel,
  dirty,
  dirtyTabs,
  saving,
  save,
  showSaveOnly = false,
  disabledReason,
  rerun,
  storyboardSettings,
}: {
  stage: StageName
  bookLabel: string
  dirty: boolean
  dirtyTabs: string[]
  saving: boolean
  save: () => Promise<void>
  showSaveOnly?: boolean
  disabledReason?: string
  storyboardSettings?: {
    draftKey: string
    changesLayout: boolean
    /** The book has built pages, which a new layout replaces. */
    built?: boolean
    requiresProvider: boolean
    draft: import("@adt/types").StoryboardSettingsDraft
    isCurrent: (draft: import("@adt/types").StoryboardSettingsDraft) => boolean
    preview: (draft: import("@adt/types").StoryboardSettingsDraft, confirmation?: import("@adt/types").StoryboardSettingsConfirmation, signal?: AbortSignal) => Promise<import("@adt/types").StoryboardSettingsPreview>
    save: (draft: import("@adt/types").StoryboardSettingsDraft, confirmation?: import("@adt/types").StoryboardSettingsConfirmation, sent?: import("@adt/types").StoryboardSettingsDraft) => Promise<import("@adt/types").BookConfigSaveReceipt>
    acknowledge: (draft: import("@adt/types").StoryboardSettingsDraft) => void
  }
  /**
   * The stage starts its own run after the settings are saved, in place of the
   * plain stage run (Extract on a book that already has an extraction).
   * `disabledReason` disables the re-run control only; Save keeps working.
   * `manual` marks a run that must be asked for explicitly (it shows its own
   * confirmation), so saving while leaving the page does not start it, and
   * the settings are handed to it as `save`, to be saved once it is confirmed.
   * `admit` asks whether the run would still be accepted, before the settings
   * are saved for it: a refused run must leave the saved settings unchanged.
   * It has already told the user why when it answers false.
   * `label` names the save-and-run button after what the run does.
   */

  rerun?: { start: (options: { follow: boolean; save?: () => Promise<void> }) => void; admit?: () => Promise<boolean>; disabledReason?: string; manual?: boolean; label?: string }
}) {
  const { t } = useLingui()
  const remount = useSettingsRemount()
  const returnToStage = useSettingsReturn()
  const { queueRun, isRunning } = useBookRun()
  const { apiKey } = useApiKey()
  const hasStructuredTextProvider = useBookStructuredTextAvailability(bookLabel)
  const saveRef = useRef(save)
  saveRef.current = save
  const navigate = useNavigate()
  const protectedStage = stage === "toc" || stage === "sectioning"
  const confirmation = useStageRunConfirmation({
    bookLabel, stage,
    available: (hasStructuredTextProvider || storyboardSettings?.requiresProvider === false) && !isRunning && !disabledReason,
    colorClass: "bg-amber-600 hover:bg-amber-700",
  })
  const settingsRef = useRef(storyboardSettings)
  settingsRef.current = storyboardSettings
  const [prepareAttempt, setPrepareAttempt] = useState(0)
  const planKey = storyboardSettings ? `${bookLabel}:${storyboardSettings.draftKey}:${prepareAttempt}` : ""
  const [prepared, setPrepared] = useState<{ key: string; preview?: import("@adt/types").StoryboardSettingsPreview; error?: string } | null>(null)
  const preparing = useRef<{ key: string; promise: Promise<import("@adt/types").StoryboardSettingsPreview> } | null>(null)
  const inDialog = useSettingsDialog() != null
  useEffect(() => {
    // The settings window asks about its draft only when its run button is pressed (`useStoryboardSettingsRerun`).
    if (!storyboardSettings || !dirty || inDialog) return
    let active = true
    const captured = structuredClone(storyboardSettings.draft)
    const requestPreview = storyboardSettings.preview
    const controller = new AbortController()
    // Background observation is a UI scheduling choice only: each keystroke
    // changes the key (so the old meaning is already unavailable), but the
    // request waits for a quiet period so a typing burst reaches the server
    // once. The request-owned promise exists from the start, so an explicit
    // action awaits exactly this scheduled observation; an edit, book change
    // or unmount cancels the timer and aborts the request before any write.
    let timer: ReturnType<typeof setTimeout> | undefined
    const promise = new Promise<import("@adt/types").StoryboardSettingsPreview>((resolve, reject) => {
      controller.signal.addEventListener("abort", () => reject(new Error(t`Saved content could not be verified. Try again.`)), { once: true })
      timer = setTimeout(() => {
        timer = undefined
        if (controller.signal.aborted) return
        try { requestPreview(captured, undefined, controller.signal).then(resolve, reject) } catch (cause) { reject(cause) }
      }, BACKGROUND_PREVIEW_QUIET_MS)
    })
    const owned = { key: planKey, promise }
    preparing.current = owned
    void promise.then(preview => { if (active) setPrepared({ key: planKey, preview }) }, cause => {
      if (active) setPrepared({ key: planKey, error: cause instanceof Error ? cause.message : t`Saved content could not be verified. Try again.` })
    })
    return () => {
      active = false
      if (timer !== undefined) clearTimeout(timer)
      controller.abort()
      if (preparing.current === owned) preparing.current = null
    }
    // The key names the complete draft/session intent; callbacks change on render.
  }, [planKey, dirty])
  const known = prepared?.key === planKey ? prepared : undefined
  const needsDialog = (preview: import("@adt/types").StoryboardSettingsPreview) => {
    const groups = storyboardChoiceGroups(preview.protection)
    return preview.protection.layoutSwitch || !!(groups.manual.length || groups.unknown.length)
  }
  const unsafeLayout = !!(known?.preview?.protection.layoutSwitch && storyboardSettings?.changesLayout)
  const meaningReason = storyboardSettings && dirty && !inDialog ? !known ? t`Loading saved content…` : known.error ?? (unsafeLayout ? t`To change this book’s layout, use Save & Re-run.` : undefined) : undefined
  const plainSave = async () => {
    if (!storyboardSettings) return saveRef.current()
    const captured = structuredClone(storyboardSettings.draft)
    if (!known?.preview || meaningReason) throw new Error(meaningReason ?? t`Saved content could not be verified. Try again.`)
    let unsafe = false
    try {
      const fresh = await storyboardSettings.preview(captured)
      if (!storyboardSettings.isCurrent(captured)) throw new Error(t`Saved content could not be verified. Try again.`)
      if (fresh.protection.layoutSwitch && storyboardSettings.changesLayout) {
        unsafe = true
        setPrepared({ key: planKey, preview: fresh })
        throw new Error(t`To change this book’s layout, use Save & Re-run.`)
      }
      await storyboardSettings.save(captured)
      storyboardSettings.acknowledge(captured)
    } catch (cause) {
      if (storyboardSettings.isCurrent(captured) && !unsafe) {
        setPrepared({ key: planKey, error: cause instanceof Error ? cause.message : t`Saved content could not be verified. Try again.` })
      }
      throw cause
    }
  }
  const saveAndRun = async (leave: boolean, fromLeaveGuard = false) => {
    if (storyboardSettings) {
      const captured = structuredClone(storyboardSettings.draft)
      let acknowledged = false
      try {
        const initialPreview = known?.preview ?? (preparing.current?.key === planKey ? await preparing.current.promise : undefined)
        if (!initialPreview || !storyboardSettings.isCurrent(captured)) return false
        return await confirmation.requestRun((options, stillCurrent) => {
          if (!stillCurrent()) return false
          queueRun({ fromStage: stage, toStage: stage, apiKey, ...options })
          if (leave) navigate({ to: "/books/$label/$step", params: { label: bookLabel, step: stage }, ignoreBlocker: true })
          return true
        }, undefined, {
          draft: captured, initialPreview, confirmAllowed: !fromLeaveGuard,
          isCurrent: () => settingsRef.current !== undefined && storyboardSettings.isCurrent(captured),
          preview: storyboardSettings.preview,
          save: async (draft, ticket) => {
            try {
              const receipt = await storyboardSettings.save(draft, ticket)
              acknowledged = true
              return receipt
            } catch (cause) {
              if (storyboardSettings.isCurrent(captured)) setPrepared({ key: planKey, error: cause instanceof Error ? cause.message : t`Saved content could not be verified. Try again.` })
              throw cause
            }
          },
        })
      } catch {
        // The request-owned observation already exposes its failure. No write
        // or queued run can follow an unavailable prepared meaning.
        return false
      } finally {
        if (acknowledged) storyboardSettings.acknowledge(captured)
      }
    }
    // A run with its own confirmation saves the settings when it is confirmed:
    // cancelling it must leave the saved settings as they were.
    if (rerun?.manual) { rerun.start({ follow: leave, save: () => saveRef.current() }); return true }
    const apply = async (options = {}, stillCurrent = () => true) => {
      if (rerun?.admit && !await rerun.admit()) return false
      // The protected versions stay frozen, but untouched settings may have
      // refreshed while confirmation was open. Apply the current form draft.
      if (!protectedStage) await saveRef.current()
      // Settings may finish saving after navigation. Never queue the old
      // consent through a new book's run context or navigate back to it.
      if (!stillCurrent()) return false
      if (rerun) { rerun.start({ follow: leave }); return true }
      queueRun({ fromStage: stage, toStage: stage, apiKey, ...options })
      if (leave) {
        // The new pipeline's settings return to the step they were opened from.
        if (returnToStage) returnToStage()
        else navigate({ to: "/books/$label/$step", params: { label: bookLabel, step: stage }, ignoreBlocker: true })
      }
      return true
    }
    if (!protectedStage) return apply()
    if (saving) return false
    return confirmation.requestRun(apply, () => saveRef.current())
  }

  const rerunOnLeave = storyboardSettings
    ? known?.preview ? !needsDialog(known.preview) : false
    : rerun?.manual || rerun?.disabledReason ? false : undefined

  useStoryboardDraft("settings", storyboardSettings ? { dirty, draft: storyboardSettings.draft, save: storyboardSettings.save, acknowledge: storyboardSettings.acknowledge } : undefined)

  useRegisterDirtyTabs(`settings:${stage}`, stage, dirtyTabs)

  // The step settings dialog saves in place from its own footer: its subtitle tells the
  // user to run the step again, so neither Save nor the leave guard queues a re-run.
  const dialogEntry = {
    id: `settings:${stage}`,
    dirty,
    saving,
    onSave: save,
    onSaveStay: save,
    onDiscard: remount,
    saveDisabledReason: disabledReason,
    saveNeedsRunReason: dirty && storyboardSettings?.changesLayout && storyboardSettings.built ? t`To change this book’s layout, use Save & Re-run.` : undefined,
    bar: false,
  }

  useFloatingSave(inDialog ? dialogEntry : {
    id: `settings:${stage}`,
    dirty,
    saving: saving || ((protectedStage || !!storyboardSettings) && confirmation.busy),
    onSave: storyboardSettings ? plainSave : showSaveOnly ? save : undefined,
    onSaveAndRerun: async () => {
      await saveAndRun(true)
    },
    onSaveStay: async () => {
      // A run that cannot start from here must not be queued just to be refused.
      if (storyboardSettings) {
        if (!known?.preview || meaningReason) throw new Error(meaningReason ?? t`Saved content could not be verified. Try again.`)
        // The leave action was prepared outside this guard. Never open the
        // replacement dialog over it or silently change Save into Save & Run.
        const fresh = await storyboardSettings.preview(structuredClone(storyboardSettings.draft))
        if (needsDialog(fresh) !== needsDialog(known.preview) || fresh.protection.layoutSwitch !== known.preview.protection.layoutSwitch) {
          setPrepared({ key: planKey, preview: fresh })
          throw new Error(t`Saved content could not be verified. Try again.`)
        }
        if (rerunOnLeave === false) return plainSave()
        if (!await saveAndRun(false, true)) throw new Error("Run not confirmed")
        return
      }
      if (rerunOnLeave === false) return save()
      if (!await saveAndRun(false)) throw new Error("Run not confirmed")
    },
    rerunOnLeave,
    rerunLabel: rerun?.label,
    onDiscard: remount,
    saveDisabledReason: disabledReason ?? meaningReason,
    leaveActionKey: storyboardSettings ? `${planKey}:${known ? known.error ?? JSON.stringify(known.preview) : "pending"}` : undefined,
    rerunDisabledReason:
      disabledReason ?? rerun?.disabledReason ?? (storyboardSettings && dirty ? !known ? t`Loading saved content…` : known.error : undefined) ?? ((hasStructuredTextProvider || storyboardSettings?.requiresProvider === false) ? (protectedStage || storyboardSettings) ? confirmation.disabledReason : undefined : t`Add an API key to re-run`),
  })
  return { content: <>{meaningReason && <p role="status" className="text-sm text-muted-foreground">{meaningReason}</p>}{known?.error && <Button variant="outline" size="sm" onClick={() => setPrepareAttempt(attempt => attempt + 1)}>{t`Retry`}</Button>}{confirmation.notice}{confirmation.dialog}</>, busy: saving || confirmation.busy }
}
