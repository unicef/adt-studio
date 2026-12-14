import { createContext, useCallback, useContext, useEffect, useRef, type ReactNode } from "react"
import { toast } from "sonner"
import { useStageRunConfirmation } from "@/components/pipeline/components/use-stage-run-confirmation"
import { STAGES } from "@/components/pipeline/stage-config"
import { useBookRun, type QueueRunOptions } from "@/hooks/use-book-run"
import { protectedStagesFor, type ProtectedStage } from "./protectedStages"

type RunConsent = Pick<QueueRunOptions, "replaceManual" | "protectedReplacements">
/** Starts a run; resolves false when it was not started (consent declined, refused, failed). */
export type ConsentedQueueRun = (options: QueueRunOptions) => Promise<boolean>

const ConsentContext = createContext<ConsentedQueueRun | null>(null)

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
 */
export function ProtectedRunConsentProvider({ label, children }: { label: string; children: ReactNode }) {
  const { queueRun } = useBookRun()
  const sectioning = useStageRunConfirmation({ bookLabel: label, stage: "sectioning", available: true, colorClass: colorOf("sectioning") })
  const toc = useStageRunConfirmation({ bookLabel: label, stage: "toc", available: true, colorClass: colorOf("toc") })
  const latest = useRef({ sectioning, toc, queueRun })
  latest.current = { sectioning, toc, queueRun }

  useEffect(() => {
    if (sectioning.error) toast.error(sectioning.error)
  }, [sectioning.error])
  useEffect(() => {
    if (toc.error) toast.error(toc.error)
  }, [toc.error])

  const request = useCallback<ConsentedQueueRun>((options) => {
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
      })
    }
    return ask(0)
  }, [])

  return (
    <ConsentContext.Provider value={request}>
      {children}
      {sectioning.dialog}
      {toc.dialog}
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
    async (options) => {
      if (protectedStagesFor(options.fromStage, options.toStage).length > 0) {
        console.error(`[run] ${options.fromStage} → ${options.toStage} needs ProtectedRunConsentProvider; not started`)
        return false
      }
      queueRun(options)
      return true
    },
    [queueRun],
  )
  return consented ?? fallback
}
