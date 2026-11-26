import { useEffect, useRef, type RefObject } from "react"
import { useLingui } from "@lingui/react/macro"
import { useAnnouncer } from "@/components/a11y/LiveRegionAnnouncer"
import { getStageLabelI18n } from "@/components/pipeline/pipeline-i18n"
import type { HoldStatus } from "./useRunHold"

/**
 * When a held run ends: announce "{Stage} finished. {result}." once (politely), and move focus to the
 * finished state's primary button only if focus was in the meter (it is gone, so focus fell to the
 * body). Otherwise focus is left alone. A cancel lands focus on the Resume button the same way.
 */
/** `resultLine` is null when there is no trustworthy count yet (R04): the announcement is then just "{Stage} finished." */
export function useRunEnd(slug: string, status: HoldStatus | null, resultLine: string | null, container: RefObject<HTMLElement | null>) {
  const { t } = useLingui()
  const { announce } = useAnnouncer()
  const previous = useRef<HoldStatus | null>(status)

  useEffect(() => {
    const was = previous.current
    previous.current = status
    if (was !== "watching" || (status !== "finished" && status !== "stopped")) return
    if (status === "finished") announce(resultLine ? t`${getStageLabelI18n(slug)} finished. ${resultLine}.` : t`${getStageLabelI18n(slug)} finished.`)
    const active = document.activeElement
    if (active && active !== document.body && !container.current?.contains(active)) return
    const frame = requestAnimationFrame(() => container.current?.querySelector<HTMLElement>("[data-run-primary]")?.focus({ preventScroll: true }))
    return () => cancelAnimationFrame(frame)
  }, [status, slug, resultLine, announce, t, container])
}
