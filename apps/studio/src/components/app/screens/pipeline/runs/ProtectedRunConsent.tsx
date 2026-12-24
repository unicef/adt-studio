import { createContext, useCallback, useContext, useEffect, useRef, type ReactNode } from "react"
import { toast } from "sonner"
import { useStageRunConfirmation } from "@/components/pipeline/components/use-stage-run-confirmation"
import { STAGES } from "@/components/pipeline/stage-config"
import { api } from "@/api/client"
import { useDownstreamWithOutput } from "@/hooks/use-downstream-with-output"
import { useBookRun, type QueueRunOptions } from "@/hooks/use-book-run"
import { protectedStagesFor, type ProtectedStage } from "./protectedStages"

type RunConsent = Pick<QueueRunOptions, "replaceManual" | "protectedReplacements">
/** Starts a run; resolves false when it was not started (consent declined, refused, failed). */
export type ConsentedQueueRun = (
  options: QueueRunOptions,
  /** Saves settings the run needs, once the run is agreed to and before it starts. The run doesn't start when it rejects. */
  save?: () => Promise<void>,
) => Promise<boolean>

/** Whether a run of `stage` alone would put saved manual work at stake (read fresh from the server). */
export type ManualWorkCheck = (stage: string) => Promise<boolean>

const ConsentContext = createContext<ConsentedQueueRun | null>(null)
const ManualWorkContext = createContext<ManualWorkCheck | null>(null)

const PROTECTED_NODE: Record<ProtectedStage, string> = { sectioning: "page-sectioning", toc: "toc-generation" }

const colorOf = (slug: string) => STAGES.find((stage) => stage.slug === slug)?.color ?? "bg-gray-600"

/** Both consents of a run through Sectioning and Contents, as one set of run options. */
export function mergeConsents(consents: RunConsent[]): RunConsent {
  const replacements = consents.flatMap((consent) => consent.protectedReplacements ?? [])
  return {
    replaceManual: consents.some((consent) => consent.replaceManual === true),
    protectedReplacements: replacements,
  }
}

/**
 * The one way the new pipeline starts a stage run. A run that goes through Sectioning or the table
 * of contents first asks develop's run consent (`useStageRunConfirmation`): it reads the saved manual
 * work fresh, and when there is some it asks before anything is replaced and sends the frozen versions
 * the user agreed to. Mounted once per book, around every pipeline screen.
 *
 * One dialog per run: develop's consent lists the stages that need attention afterwards (as develop's
 * landing does), so our own "Re-run?" dialog is shown only when no manual work is at stake
 * (`useManualWorkCheck`).
 */
export function ProtectedRunConsentProvider({ label, children }: { label: string; children: ReactNode }) {
  const { queueRun } = useBookRun()
  const sectioningAffected = useDownstreamWithOutput("sectioning")
  const tocAffected = useDownstreamWithOutput("toc")
  const sectioning = useStageRunConfirmation({ bookLabel: label, stage: "sectioning", available: true, affectedStages: sectioningAffected, colorClass: colorOf("sectioning") })
  const toc = useStageRunConfirmation({ bookLabel: label, stage: "toc", available: true, affectedStages: tocAffected, colorClass: colorOf("toc") })
  const latest = useRef({ sectioning, toc, queueRun })
  latest.current = { sectioning, toc, queueRun }

  useEffect(() => {
    if (sectioning.error) toast.error(sectioning.error)
  }, [sectioning.error])
  useEffect(() => {
    if (toc.error) toast.error(toc.error)
  }, [toc.error])

  const request = useCallback<ConsentedQueueRun>(async (options, save) => {
    const stages = protectedStagesFor(options.fromStage, options.toStage)
    const consents: RunConsent[] = []
    const ask = async (index: number): Promise<boolean> => {
      if (index === stages.length) {
        latest.current.queueRun(stages.length ? { ...options, ...mergeConsents(consents) } : options)
        return true
      }
      const confirmation = latest.current[stages[index] as ProtectedStage]
      return confirmation.requestRun(async (consent, stillCurrent) => {
        if (!stillCurrent()) return false
        consents.push(consent)
        return ask(index + 1)
      }, index === 0 ? save : undefined)
    }
    if (stages.length === 0 && save) await save()
    return ask(0)
  }, [])

  const hasManualWork = useCallback<ManualWorkCheck>(async (stage) => {
    const stages = protectedStagesFor(stage, stage)
    if (stages.length === 0) return false
    try {
      const status = await api.getStepStatus(label)
      const nodes = new Set(stages.map((at) => PROTECTED_NODE[at]))
      return (status.protectedWork ?? []).some((record) => nodes.has(record.node))
    } catch {
      // Unknown: our dialog shows, and develop's consent still reads the work itself before anything runs.
      return false
    }
  }, [label])

  return (
    <ConsentContext.Provider value={request}>
      <ManualWorkContext.Provider value={hasManualWork}>
        {children}
        {sectioning.dialog}
        {toc.dialog}
      </ManualWorkContext.Provider>
    </ConsentContext.Provider>
  )
}

/**
 * `queueRun` for the new pipeline: runs through Sectioning or Contents go through the consent above.
 * Outside its provider such a run is refused rather than started unasked.
 */
export function useConsentedQueueRun(): ConsentedQueueRun {
  const consented = useContext(ConsentContext)
  const { queueRun } = useBookRun()
  const fallback = useCallback<ConsentedQueueRun>(
    async (options, save) => {
      if (protectedStagesFor(options.fromStage, options.toStage).length > 0) {
        console.error(`[run] ${options.fromStage} → ${options.toStage} needs ProtectedRunConsentProvider; not started`)
        return false
      }
      if (save) await save()
      queueRun(options)
      return true
    },
    [queueRun],
  )
  return consented ?? fallback
}

const NO_MANUAL_WORK: ManualWorkCheck = async () => false

/** Asks whether re-running a stage would put saved manual work at stake; then develop's consent is the only dialog. */
export function useManualWorkCheck(): ManualWorkCheck {
  return useContext(ManualWorkContext) ?? NO_MANUAL_WORK
}
