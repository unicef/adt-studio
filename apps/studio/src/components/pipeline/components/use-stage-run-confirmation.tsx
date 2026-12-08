import { runConfirmationQueryKey } from "@/hooks/run-confirmation-query"
import { useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { Trans, useLingui } from "@lingui/react/macro"
import { StoryboardRunChoices } from "./StoryboardRunChoices"
import type { StoryboardProtectionSnapshot } from "@adt/types"
import type { StageName } from "@adt/types"
import { api, type RunStagesOptions } from "@/api/client"
import { Button } from "@/components/ui/button"
import { CascadeResetDialog } from "./CascadeResetDialog"
import { HistoryRecoveryLink } from "./HistoryRecoveryLink"
import { getStageLabelI18n } from "../pipeline-i18n"

type RunConsent = Pick<RunStagesOptions, "replaceManual" | "protectedReplacements" | "storyboardConsent">
type ProtectedWork = NonNullable<Awaited<ReturnType<typeof api.getStepStatus>>["protectedWork"]>

/** Shared confirmation for the existing whole-stage run entry points. Consent
 * names a frozen version, never whatever a later status refresh happens to show. */
export function useStageRunConfirmation({ bookLabel, stage, available, affectedStages = [], confirmDownstream = false, confirmLabel, colorClass, scopeKey = bookLabel, observeStatus = true }: {
  bookLabel: string
  scopeKey?: string
  /** Request-owned previews already read their own admission snapshot. */
  observeStatus?: boolean
  stage: string
  available: boolean
  affectedStages?: StageName[]
  confirmDownstream?: boolean
  confirmLabel?: ReactNode
  colorClass: string
}) {
  const { t } = useLingui()
  const queryClient = useQueryClient()
  const instanceId = useId()
  const protectionRead = useRef(0)
  const protectedStage = stage === "sectioning" || stage === "toc" || stage === "storyboard"
  const status = useQuery({
    queryKey: ["books", bookLabel, "step-status"],
    queryFn: () => api.getStepStatus(bookLabel),
    enabled: protectedStage && observeStatus,
    refetchOnMount: "always",
  })
  const scope = useMemo(() => ({ active: true }), [bookLabel, stage, scopeKey])
  const protectionQuery = useRef<{ scope: typeof scope; key: ReturnType<typeof runConfirmationQueryKey> } | null>(null)
  const currentScope = useRef(scope)
  currentScope.current = scope
  const availableRef = useRef(available)
  availableRef.current = available
  const pending = useRef<{ scope: typeof scope; resolve: (value: RunConsent | null) => void } | null>(null)
  const executing = useRef(false)
  const [busy, setBusy] = useState(false)
  const [snapshot, setSnapshot] = useState<{ scope: typeof scope; work: ProtectedWork; storyboard?: StoryboardProtectionSnapshot; settingsSaved?: boolean } | null>(null)
  const [replaceManual, setReplaceManual] = useState(false)
  const [replaceLegacy, setReplaceLegacy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  useLayoutEffect(() => {
    scope.active = true
    executing.current = false
    setBusy(false)
    setSnapshot(null)
    setError(null)
    return () => {
      scope.active = false
      if (protectionQuery.current?.scope === scope) void queryClient.cancelQueries({ queryKey: protectionQuery.current.key, exact: true })
      if (pending.current?.scope === scope) {
        pending.current.resolve(null)
        pending.current = null
      }
    }
  }, [scope, queryClient])
  const isCurrent = () => scope.active && currentScope.current === scope && availableRef.current
  const finish = (value: RunConsent | null) => {
    if (pending.current?.scope !== scope) return
    pending.current.resolve(value)
    pending.current = null
    setSnapshot(null)
  }
  const readWork = async (): Promise<{ work: ProtectedWork; storyboard?: StoryboardProtectionSnapshot }> => {
    if (!protectedStage) return { work: [] }
    // Only this request's completed, non-aborted read can define consent;
    // cancelled/deduplicated queries cannot authorize warm cached records.
    let completed: { data: Awaited<ReturnType<typeof api.getStepStatus>>; signal: AbortSignal } | undefined
    const queryKey = runConfirmationQueryKey(bookLabel, stage, instanceId, ++protectionRead.current)
    protectionQuery.current = { scope, key: queryKey }
    try {
      // Background status reads may already be running. A request-owned key
      // guarantees this explicit action gets its own fresh, cancellable read.
      await queryClient.fetchQuery({
        queryKey, staleTime: 0, gcTime: 0,
        queryFn: async ({ signal }) => {
          const data = await api.getStepStatus(bookLabel, signal, stage === "storyboard")
          completed = { data, signal }
          return data
        },
      })
      if (!completed || completed.signal.aborted) throw new Error(t`Saved content could not be verified. Try again.`)
      if (stage === "storyboard") {
        if (!completed.data.storyboardProtection) throw new Error(t`Saved content could not be verified. Try again.`)
        return { work: [], storyboard: structuredClone(completed.data.storyboardProtection) }
      }
      return { work: (completed.data.protectedWork ?? [])
        .filter(record => record.node === (stage === "toc" ? "toc-generation" : "page-sectioning"))
        .map(record => ({ ...record })) }
    } finally {
      queryClient.removeQueries({ queryKey, exact: true })
      if (protectionQuery.current?.key === queryKey) protectionQuery.current = null
    }
  }
  const confirm = (work: ProtectedWork, settingsSaved = false, storyboard?: StoryboardProtectionSnapshot): Promise<RunConsent | null> => new Promise(resolve => {
    pending.current = { scope, resolve }
    setReplaceManual(false)
    setReplaceLegacy(false)
    setSnapshot({ scope, work, settingsSaved, storyboard })
  })
  const requestRun = async (
    run: (options: RunConsent, stillCurrent: () => boolean) => void | boolean | Promise<void | boolean>,
    beforeRun?: () => Promise<void>,
    preview?: StoryboardProtectionSnapshot,
  ): Promise<boolean> => {
    if (!isCurrent() || executing.current) return false
    executing.current = true
    setBusy(true)
    setError(null)
    try {
      const { work, storyboard } = preview ? { work: [], storyboard: preview } : await readWork()
      if (!isCurrent()) return false
      const needsStoryboardConfirmation = storyboard?.layoutSwitch || storyboard?.pages.some(page => page.exists && (page.classification === "manual" || page.classification === "unknown"))
      let consent: RunConsent | null = work.length || needsStoryboardConfirmation || confirmDownstream ? await confirm(work, false, storyboard) : {}
      if (!consent || !isCurrent()) return false
      // Settings still confirm before saving, so first-dialog Cancel is inert.
      // An acknowledged Save can change the generation inputs. Replacement
      // needs a new, explicitly chosen receipt; never silently refresh consent.
      if (beforeRun) {
        await beforeRun()
        if (!isCurrent()) return false
        if (stage === "sectioning" && consent.replaceManual) {
          const { work: refreshed } = await readWork()
          if (!isCurrent()) return false
          const changedInputs = work.some(record => !record.sectioningInputSignature ||
            refreshed.find(next => next.itemId === record.itemId)?.sectioningInputSignature !== record.sectioningInputSignature)
          if (changedInputs) consent = await confirm(refreshed, true)
          // Unchanged settings retain the first frozen entity versions. An
          // unrelated content save must conflict at the server, not gain consent.
        }
      }
      if (!consent || !isCurrent()) return false
      const result = await run(consent, isCurrent)
      return result !== false && scope.active && currentScope.current === scope
    } catch (cause) {
      if (scope.active && currentScope.current === scope) setError(cause instanceof Error ? cause.message : String(cause))
      return false
    } finally {
      if (scope.active && currentScope.current === scope) {
        executing.current = false
        setBusy(false)
      }
    }
  }
  const loading = observeStatus && protectedStage && (status.isPending || status.isFetching)
  const disabledReason = busy || loading ? t`Loading saved content…` : observeStatus && protectedStage && status.isError ? status.error.message : undefined
  const work = snapshot?.scope === scope ? snapshot.work : []
  const replacementUnavailable = stage === "sectioning" && work.some(record => !record.sectioningInputSignature)
  const stageLabel = getStageLabelI18n(stage)
  const notice = <>
    {loading && <p className="text-xs text-muted-foreground"><Trans>Loading saved content…</Trans></p>}
    {(error || (observeStatus && protectedStage && status.isError)) && <div role="alert" className="space-y-1 text-sm text-red-700">
      <p>{error ?? status.error?.message} <HistoryRecoveryLink bookLabel={bookLabel} error={error ?? status.error?.message} /></p>
      {observeStatus && protectedStage && <Button variant="outline" size="sm" disabled={loading || busy} onClick={() => { setError(null); void status.refetch() }}><Trans>Retry</Trans></Button>}
    </div>}
  </>
  const dialog = <CascadeResetDialog
    open={snapshot?.scope === scope}
    onOpenChange={open => { if (!open) finish(null) }}
    affectedStages={stage === "sectioning" && !replaceManual ? [] : affectedStages}
    headerStageSlug={stage}
    title={<Trans>Re-run {stageLabel}?</Trans>}
    description={snapshot?.storyboard?.layoutSwitch ? undefined : stage === "storyboard"
      ? <Trans>Pages edited manually and pages made before edits were tracked are kept unless you choose to regenerate them.</Trans>
      : stage === "sectioning" && work.length > 0
      ? <Trans>Existing pages stay unchanged. This run fills missing Sectioning only unless you explicitly choose replacement.</Trans>
      : <Trans>Review the affected stages after this change.</Trans>}
    confirmLabel={confirmLabel ?? <Trans>Re-run</Trans>}
    confirmColorClass={colorClass}
    confirmDisabledReason={!available ? t`Please wait for the current operation to finish` : undefined}
    onConfirm={() => {
      if (!isCurrent() || snapshot?.scope !== scope) return
      if (snapshot.storyboard) {
        const state = snapshot.storyboard
        const pages = state.layoutSwitch ? state.pages : state.pages.filter(p => p.exists && ((replaceManual && p.classification === "manual") || (replaceLegacy && p.classification === "unknown")))
        finish(pages.length ? { storyboardConsent: { action: state.layoutSwitch ? "layout-switch" : "stage", inputReceipt: state.inputReceipt, configurationReceipt: state.configurationReceipt, pages: structuredClone(pages), sectionIds: [] } } : {})
        return
      }
      const replace = work.length > 0 && (stage === "toc" || replaceManual)
      if (replace && replacementUnavailable) return
      finish({ replaceManual: replace, protectedReplacements: replace ? work.map(({ pageNumber: _pageNumber, ...record }) => record) : [] })
    }}
  >
    {snapshot?.scope === scope && snapshot.storyboard && <StoryboardRunChoices snapshot={snapshot.storyboard} manual={replaceManual} legacy={replaceLegacy} onManual={setReplaceManual} onLegacy={setReplaceLegacy} />}
    {snapshot?.settingsSaved && <p className="text-sm"><Trans>Settings were saved. Review replacement again using the updated configuration and page window.</Trans></p>}
    {work.length > 0 && (stage === "toc"
      ? <p className="text-sm"><Trans>This replaces the manually edited or legacy table of contents. Its saved version remains in history.</Trans></p>
      : <div className="space-y-2 text-sm">
        <p><Trans>Saved pages:</Trans></p>
        <ul className="max-h-48 overflow-y-auto">{work.map(r => <li key={r.itemId}><Trans>Page {r.pageNumber ?? r.itemId} ({r.itemId}): Sectioning v{r.version}, Storyboard v{r.renderingVersion ?? 0}, render tree v{r.renderTreeVersion ?? 0}, activities v{r.editableActivityVersion ?? 0}</Trans></li>)}</ul>
        <p><Trans>Replacing these pages resets their current Storyboard, including manual edits. Saved versions and media stay in history; Storyboard must be rebuilt even if generation is cancelled or fails.</Trans></p>
        {replacementUnavailable && <p role="status"><Trans>Replacement inputs could not be verified. Existing pages will stay unchanged.</Trans></p>}
        <label className="flex gap-2"><input type="checkbox" checked={replaceManual} disabled={replacementUnavailable} onChange={event => setReplaceManual(event.target.checked)} /><Trans>Replace these pages and reset their Storyboard</Trans></label>
      </div>)}
  </CascadeResetDialog>
  return { requestRun, disabledReason, notice, dialog, busy }
}
