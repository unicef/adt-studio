import { useLayoutEffect, useMemo, useRef, useState } from "react"
import { Trans, useLingui } from "@lingui/react/macro"
import { plural } from "@lingui/core/macro"
import type { ResumePagesIdleResponse, StoryboardConsent, StoryboardProtectionSnapshot } from "@adt/types"
import { api } from "@/api/client"
import { useApiKey } from "@/hooks/use-api-key"
import { useBookRun } from "@/hooks/use-book-run"
import { CascadeResetDialog } from "../../../components/CascadeResetDialog"
import { StoryboardRunChoices } from "../../../components/StoryboardRunChoices"
import { storyboardChoiceGroups } from "../../../components/storyboard-run-choices"
import { getStageLabelI18n } from "../../../pipeline-i18n"

type Choice = { consent?: StoryboardConsent }
/** Either the existing replacement choice, or the explicit acknowledgment that
 * only the server-returned Sectioning prerequisite will run. */
type Pending = { id: number; state: StoryboardProtectionSnapshot; prerequisitePages?: undefined } | { id: number; state?: undefined; prerequisitePages: number }

/** The explicit idle Retry of saved-skipped pages. The server owns the scoped
 * plan; this only shows its projection in the existing choices, keeps the
 * original receipts as consent and queues exactly what the server returned.
 * Nothing here clears a saved skip: only published status does that. */
export function useStoryboardPageRetry({ bookLabel, scopeKey, hasStructuredTextProvider }: {
  bookLabel: string
  /** Identity of the editor scope; a new object hides and cancels older actions. */
  scopeKey: object
  hasStructuredTextProvider: boolean
}) {
  const { t } = useLingui()
  const { apiKey } = useApiKey()
  const { queueRun } = useBookRun()
  const scope = useMemo(() => ({ active: true }), [bookLabel, scopeKey])
  const serial = useRef(0)
  const controller = useRef<AbortController | null>(null)
  const pending = useRef<{ id: number; resolve: (choice: Choice | null) => void } | null>(null)
  const providerRef = useRef(hasStructuredTextProvider)
  providerRef.current = hasStructuredTextProvider
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<{ scope: object; message: string } | null>(null)
  const [snapshot, setSnapshot] = useState<Pending | null>(null)
  const [replaceManual, setReplaceManual] = useState(false)
  const [replaceLegacy, setReplaceLegacy] = useState(false)

  const settle = (choice: Choice | null) => {
    const waiting = pending.current
    pending.current = null
    setSnapshot(null)
    waiting?.resolve(choice)
  }
  const invalidate = () => {
    ++serial.current
    controller.current?.abort()
    controller.current = null
    settle(null)
    setBusy(false)
  }
  useLayoutEffect(() => {
    scope.active = true
    return () => { scope.active = false; invalidate() }
  }, [scope])

  const confirm = (id: number, state: StoryboardProtectionSnapshot) => new Promise<Choice | null>(resolve => {
    pending.current = { id, resolve }
    setReplaceManual(false)
    setReplaceLegacy(false)
    setSnapshot({ id, state })
  })
  const acknowledgePrerequisite = (id: number, prerequisitePages: number) => new Promise<Choice | null>(resolve => {
    pending.current = { id, resolve }
    setSnapshot({ id, prerequisitePages })
  })
  const providerMissing = () => t`Add this provider's API key in Settings → AI providers.`

  /** `isCurrent` is the caller's captured action identity (scope, draft,
   * versions); it is rechecked after every await and before the queue. */
  const retry = async (pageIds: string[], isCurrent: () => boolean) => {
    if (pageIds.length === 0) return
    invalidate()
    const id = ++serial.current
    const abort = new AbortController()
    controller.current = abort
    const live = () => scope.active && serial.current === id && !abort.signal.aborted && isCurrent()
    const idle = (response: Awaited<ReturnType<typeof api.resumePages>>): ResumePagesIdleResponse => {
      if (!("restored" in response)) throw new Error(t`Could not retry the page.`)
      return response
    }
    setBusy(true)
    setError(null)
    try {
      const requested = [...pageIds]
      let plan = idle(await api.resumePages(bookLabel, requested, { retry: true, signal: abort.signal }))
      if (!live()) return
      const state = plan.storyboardProtection
      if (state.targetLayout !== "fixed" && !providerRef.current) throw new Error(providerMissing())
      const groups = storyboardChoiceGroups(state)
      let consent: StoryboardConsent | undefined
      if (state.layoutSwitch || groups.manual.length > 0 || groups.unknown.length > 0) {
        const choice = await confirm(id, state)
        if (!choice || !live()) return
        if (choice.consent) {
          const original = choice.consent
          const prepared = idle(await api.resumePages(bookLabel, requested, { retry: true, storyboardConsent: original, signal: abort.signal }))
          if (!live()) return
          if (prepared.fromStage === "sectioning" && prepared.toStage === "sectioning") {
            // The confirmed scope needs Sectioning first. Storyboard consent
            // cannot start there, and the replacement choice is not an
            // acknowledgment of a different step: ask explicitly, then queue
            // only the returned Sectioning range, without consent. Storyboard
            // needs a fresh Retry and a fresh choice afterwards.
            if (prepared.restored.length === 0) return
            if (!providerRef.current) throw new Error(providerMissing())
            const acknowledged = await acknowledgePrerequisite(id, prepared.restored.length)
            if (!acknowledged || !live()) return
            if (!providerRef.current) throw new Error(providerMissing())
            queueRun({ fromStage: prepared.fromStage, toStage: prepared.toStage, apiKey, restorePageIds: [...prepared.restored] })
            return
          }
          consent = { ...original, contextClosures: prepared.storyboardProtection.contextClosures?.filter(closure => original.pages.some(page => page.pageId === closure.pageId)) }
          plan = prepared
        }
      }
      // Kept protected pages (empty scope) queue nothing and clear nothing.
      if (plan.restored.length === 0 || !live()) return
      queueRun({ fromStage: plan.fromStage, toStage: plan.toStage, apiKey, restorePageIds: [...plan.restored], ...(consent ? { storyboardConsent: consent } : {}) })
    } catch (cause) {
      if (cause instanceof DOMException && cause.name === "AbortError") return
      if (live()) setError({ scope, message: cause instanceof Error && cause.message ? cause.message : t`Could not retry the page.` })
    } finally {
      if (serial.current === id) {
        controller.current = null
        setBusy(false)
      }
    }
  }

  const current = snapshot?.state ?? null
  const prerequisitePages = snapshot?.prerequisitePages
  const stageLabel = getStageLabelI18n("sectioning")
  const dialog = prerequisitePages !== undefined ? <CascadeResetDialog
    open
    onOpenChange={open => { if (!open) settle(null) }}
    affectedStages={[]}
    headerStageSlug="sectioning"
    title={<Trans>Re-run {stageLabel}?</Trans>}
    description={plural(prerequisitePages, {
      one: "Sectioning must run before this page can be retried. This step will not replace saved Storyboard content or clear the page’s skipped status. After Sectioning finishes, choose Retry again to review the updated page and confirm any replacement.",
      other: "Sectioning must run before these # pages can be retried. This step will not replace saved Storyboard content or clear the pages’ skipped status. After Sectioning finishes, choose Retry again to review the updated pages and confirm any replacement.",
    })}
    confirmLabel={<Trans>Re-run</Trans>}
    confirmColorClass="bg-violet-600 hover:bg-violet-700"
    onConfirm={() => settle({})}
  /> : <CascadeResetDialog
    open={current !== null}
    onOpenChange={open => { if (!open) settle(null) }}
    affectedStages={[]}
    headerStageSlug="storyboard"
    title={t`Retry this page`}
    description={current?.layoutSwitch ? undefined : <Trans>Pages edited manually and pages made before edits were tracked are kept unless you choose to regenerate them.</Trans>}
    confirmLabel={t`Retry this page`}
    confirmColorClass="bg-violet-600 hover:bg-violet-700"
    onConfirm={() => {
      if (!current) return
      const groups = storyboardChoiceGroups(current)
      const pages = current.layoutSwitch ? current.pages : [...(replaceManual ? groups.manual : []), ...(replaceLegacy ? groups.unknown : [])]
      settle(pages.length ? { consent: { action: current.layoutSwitch ? "layout-switch" : "stage", inputReceipt: current.inputReceipt, configurationReceipt: current.configurationReceipt, pages: structuredClone(pages), sectionIds: [] } } : {})
    }}
  >
    {current && <StoryboardRunChoices snapshot={current} manual={replaceManual} legacy={replaceLegacy} onManual={setReplaceManual} onLegacy={setReplaceLegacy} />}
  </CascadeResetDialog>
  return { retry, busy, dialog, error: error?.scope === scope ? error.message : null, cancel: invalidate }
}
