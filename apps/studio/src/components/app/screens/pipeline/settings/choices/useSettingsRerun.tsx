import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react"
import { useLingui } from "@lingui/react/macro"
import type { BookConfigSaveReceipt, StageName } from "@adt/types"
import { api } from "@/api/client"
import { toast } from "@/components/ui/sonner"
import { storyboardChoiceGroups } from "@/components/pipeline/components/storyboard-run-choices"
import { applyConfigPatch } from "@/hooks/config-draft"
import { useUpdateBookConfig } from "@/hooks/use-book-config"
import { knownErrorMessage } from "@/lib/sectioning-error"
import { getStageLabelI18n } from "@/components/pipeline/pipeline-i18n"
import { useExtractRerun } from "@/components/pipeline/stages/extract/use-extract-rerun"
import { extractRerunLabel } from "@/lib/extract-rerun-messages"
import { useApiKey, useBookStructuredTextAvailability } from "@/hooks/use-api-key"
import { useBookRun } from "@/hooks/use-book-run"
import type { DockSlug } from "@/components/app/screens/pipeline/shared/plugins"
import { useConsentedQueueRun, useManualWorkCheck } from "@/components/app/screens/pipeline/runs/ProtectedRunConsent"
import { useStageRerun, type StageRerun } from "@/components/app/screens/pipeline/runs/useStageRerun"
import { useStoryboardRerun } from "@/components/app/screens/pipeline/runs/useStoryboardRerun"
import { useAgainWords, type AgainStage } from "@/components/app/screens/pipeline/steps/shared/review/useAgainWords"
import { useStageReview } from "@/components/app/screens/pipeline/steps/shared/review/useStageReview"
import type { StepSettingsSlug } from "../slugs"
import type { StoryboardDrafts } from "./storyboardDrafts"
import { NothingToRun, RerunQuestion } from "./RerunQuestion"

/** The run button of a step's Settings window. */
export interface SettingsRerun {
  label: string
  /** The same button while there are unsaved changes. */
  saveLabel: string
  /** Extract reads the PDF again: its icon goes round. */
  again: boolean
  canRun: boolean
  disabledReason: string | null
  isRunning: boolean
  /** Asks first, then saves (when there is something to save) and runs. */
  request: (save: (() => Promise<void>) | null) => void
  dialogs: ReactNode
}

const AGAIN_STAGES: readonly string[] = ["captions", "easy-read", "translate", "speech"]
const isAgainStage = (slug: string): slug is AgainStage => AGAIN_STAGES.includes(slug)
/** Their run may put edits made by hand at stake; develop's question asks about those. */
const PROTECTED_STAGES: readonly string[] = ["sectioning", "storyboard", "toc"]

/**
 * These hooks run outside the window's own unsaved changes: "Save or discard your edits first" is about the edits on
 * the screen under it.
 */
export function useStageSettingsRerun(label: string, slug: StepSettingsSlug): SettingsRerun {
  return useAskedRerun(label, slug, useStageRerun(label, slug as DockSlug))
}

/**
 * Storyboard saves and runs in develop's one step: the server first says what the run does with the new settings, the
 * question is about that, and the same settings are then saved and run. `layout`: the unsaved layout, if any.
 */
export function useStoryboardSettingsRerun(label: string, drafts: RefObject<StoryboardDrafts>, layout?: Record<string, unknown>): SettingsRerun {
  const queueRun = useConsentedQueueRun()
  const { apiKey } = useApiKey()
  const { t } = useLingui()
  const updateConfig = useUpdateBookConfig({ withReceipt: true })
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => void (alive.current = false)
  }, [])

  const prepareSave = async (): Promise<PreparedSave> => {
    const { settings, choices } = drafts.current
    const own = settings?.dirty ? settings : undefined
    const base = own ? own.draft : { config: (await api.getBookConfig(label)).config, prompts: [], templates: [] }
    const draft = structuredClone({ ...base, config: applyConfigPatch(base.config, choices?.patch ?? {}) })
    const initialPreview = await api.previewStoryboardSettingsDraft(label, draft)
    const { manual, unknown } = storyboardChoiceGroups(initialPreview.protection)
    let sent = false
    // Until it is saved, a change on either tab ends the question: it was about other settings.
    const isCurrent = () =>
      alive.current && (sent || (drafts.current.choices?.patch === choices?.patch && (!own || JSON.stringify(drafts.current.settings?.draft) === JSON.stringify(own.draft))))
    return {
      asksItself: initialPreview.protection.layoutSwitch || manual.length > 0 || unknown.length > 0,
      run: async () => {
        let saved = false
        await queueRun({ fromStage: "storyboard", toStage: "storyboard", apiKey }, undefined, {
          draft,
          initialPreview,
          isCurrent,
          preview: (next, confirmation) => api.previewStoryboardSettingsDraft(label, next, confirmation),
          save: async (next, confirmation) => {
            sent = true
            // The settings tab finds its own save again in what comes back; the other tab's changes go with it.
            const receipt = own
              ? await drafts.current.settings!.save(own.draft, confirmation, next)
              : await updateConfig.mutateAsync({ label, config: next.config, storyboardSettingsDraft: next, storyboardSettingsConfirmation: confirmation })
            saved = true
            return receipt as BookConfigSaveReceipt
          },
        })
        if (!saved) return
        if (own) drafts.current.settings?.acknowledge(own.draft)
        if (choices) drafts.current.choices?.acknowledge(choices.patch)
      },
    }
  }

  return useAskedRerun(label, "storyboard", useStoryboardRerun(label, layout), {
    prepare: prepareSave,
    failed: (cause) => toast.error(knownErrorMessage(cause) ?? t`Saved content could not be verified. Try again.`),
  })
}

interface PreparedSave {
  /** Develop's question comes with the run: pages edited by hand, or a new layout. */
  asksItself: boolean
  run: () => Promise<void>
}

/** Lets the screens read what was just saved before the run reads it from them. */
const nextTick = () => new Promise((resolve) => setTimeout(resolve))

function useAskedRerun(label: string, slug: StepSettingsSlug, rerun: StageRerun, oneStep?: { prepare: () => Promise<PreparedSave>; failed: (cause: unknown) => void }): SettingsRerun {
  const { t } = useLingui()
  const { apiKey } = useApiKey()
  const queueRun = useConsentedQueueRun()
  const hasManualWork = useManualWorkCheck()
  const review = useStageReview(label, slug as StageName)
  const words = useAgainWords(isAgainStage(slug) ? slug : "captions")
  const [asking, setAsking] = useState<{ save: (() => Promise<void>) | null; prepared?: PreparedSave } | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [nothing, setNothing] = useState<{ saved: boolean } | null>(null)
  const pending = useRef(false)
  const latest = useRef({ rerun, review })
  latest.current = { rerun, review }

  const queue = (save: (() => Promise<void>) | null) => queueRun({ fromStage: slug as StageName, toStage: slug as StageName, apiKey }, save ?? undefined)
  /** Read again: a setting may have changed since the screen read it. */
  const upToDate = async () => isAgainStage(slug) && (await latest.current.review.recheck())

  const request = async (save: (() => Promise<void>) | null) => {
    if (pending.current || !rerun.canRun) return
    pending.current = true
    try {
      if (!save && (await upToDate())) return setNothing({ saved: false })
      if (save && oneStep) {
        let prepared: PreparedSave
        try {
          prepared = await oneStep.prepare()
        } catch (cause) {
          oneStep.failed(cause)
          return
        }
        if (prepared.asksItself) return void prepared.run()
        setError(null)
        setAsking({ save, prepared })
        return
      }
      // One question per run: with edits made by hand at stake, develop's lists them and saves once agreed to.
      if (PROTECTED_STAGES.includes(slug) && (await hasManualWork(slug))) return void (await queue(save))
      setError(null)
      setAsking({ save })
    } finally {
      pending.current = false
    }
  }

  const confirm = async () => {
    if (!asking || busy) return
    const { save, prepared } = asking
    if (prepared) {
      setAsking(null)
      void prepared.run()
      return
    }
    if (PROTECTED_STAGES.includes(slug)) {
      setAsking(null)
      void queue(save)
      return
    }
    if (save) {
      setBusy(true)
      setError(null)
      try {
        await save()
      } catch {
        setError(t`Couldn't save your changes, so nothing was run. Try again.`)
        return
      } finally {
        setBusy(false)
      }
      await nextTick()
      if (await upToDate()) {
        setAsking(null)
        setNothing({ saved: true })
        return
      }
    }
    setAsking(null)
    latest.current.rerun.run()
  }

  return {
    label: t`Re-run`,
    saveLabel: t`Save & Re-run`,
    again: false,
    canRun: rerun.canRun,
    disabledReason: rerun.disabledReason,
    isRunning: rerun.isRunning,
    request: (save) => void request(save),
    dialogs: (
      <>
        <RerunQuestion
          label={label}
          slug={slug}
          open={asking !== null}
          saves={!!asking?.save}
          busy={busy}
          error={error}
          downstream={rerun.downstreamToReset}
          warning={rerun.warning}
          onConfirm={() => void confirm()}
          onCancel={() => setAsking(null)}
        />
        <NothingToRun slug={slug} open={nothing !== null} saved={!!nothing?.saved} words={words.upToDate(review.rerun.current)} waiting={review.rerun.waiting} onClose={() => setNothing(null)} />
      </>
    ),
  }
}

/** Extract runs as develop's settings bar does: what the book allows, with develop's own question. */
export function useExtractSettingsRerun(label: string): SettingsRerun {
  const { t } = useLingui()
  const rerun = useExtractRerun(label)
  const structuredText = useBookStructuredTextAvailability(label)
  const { stageState } = useBookRun()
  const state = stageState("extract")
  const isRunning = state === "running" || state === "queued"
  const name = getStageLabelI18n("extract")

  return {
    // A book that can't be extracted again offers nothing: the button keeps the name it would have.
    label: rerun.blocked ? extractRerunLabel("replace") : rerun.label,
    saveLabel: rerun.saveLabel ?? t`Save & Re-run`,
    again: true,
    canRun: structuredText && !isRunning && !rerun.blocked,
    disabledReason: rerun.blocked ? (rerun.blockedReason ?? null) : structuredText ? null : t`Set up AI access in Book settings to re-run ${name}.`,
    isRunning,
    request: (save) => void (save ? rerun.startSaved({ follow: false, save }) : rerun.start({ follow: false })),
    dialogs: rerun.dialog,
  }
}
