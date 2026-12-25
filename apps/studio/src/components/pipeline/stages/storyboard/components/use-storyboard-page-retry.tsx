import { useLayoutEffect, useMemo, useRef, useState } from "react"
import { Trans, useLingui } from "@lingui/react/macro"
import type { ResumePagesIdleResponse, StoryboardConsent, StoryboardProtectionSnapshot } from "@adt/types"
import { api } from "@/api/client"
import { useApiKey } from "@/hooks/use-api-key"
import { useBookRun } from "@/hooks/use-book-run"
import { CascadeResetDialog } from "../../../components/CascadeResetDialog"
import { StoryboardRunChoices } from "../../../components/StoryboardRunChoices"
import { storyboardChoiceGroups } from "../../../components/storyboard-run-choices"

type Choice = { consent?: StoryboardConsent }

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
  const [snapshot, setSnapshot] = useState<{ id: number; state: StoryboardProtectionSnapshot } | null>(null)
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
      if (state.targetLayout !== "fixed" && !providerRef.current) throw new Error(t`Add this provider's API key in Settings → AI providers.`)
      const groups = storyboardChoiceGroups(state)
      let consent: StoryboardConsent | undefined
      if (state.layoutSwitch || groups.manual.length > 0 || groups.unknown.length > 0) {
        const choice = await confirm(id, state)
        if (!choice || !live()) return
        if (choice.consent) {
          const original = choice.consent
          const prepared = idle(await api.resumePages(bookLabel, requested, { retry: true, storyboardConsent: original, signal: abort.signal }))
          if (!live()) return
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
  const dialog = <CascadeResetDialog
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
