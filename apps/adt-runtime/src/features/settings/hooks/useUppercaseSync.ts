/**
 * Keeps `<html data-uppercase>` and the reader's uppercase rule in step with
 * the persisted setting. Boot applies the stored value before the page is
 * revealed (lifecycle `applyConfiguredSettings`); this hook follows later
 * changes and dispatches one `resize` so the glossary popover, audio badges
 * and comment pins re-measure the wider text.
 *
 * Mounted once from `ChromeRoot`, before its embed-mode return, so the
 * embedded previews actively clear the attribute.
 */
import { useAtomValue } from "jotai"
import { useLayoutEffect } from "react"
import { appConfigAtom } from "@/shared/state/config.atoms"
import { embedModeAtom, uppercaseAtom } from "@/shared/state/ui.atoms"
import { applyUppercase, uppercaseAvailable } from "@/features/settings/lib/uppercase"

export function useUppercaseSync(): void {
  const uppercase = useAtomValue(uppercaseAtom) as boolean
  const config = useAtomValue(appConfigAtom)
  const embed = useAtomValue(embedModeAtom) as boolean
  const active = uppercase && uppercaseAvailable(config, embed)

  useLayoutEffect(() => {
    if (typeof document === "undefined") return
    if (applyUppercase(active)) window.dispatchEvent(new Event("resize"))
  }, [active])
}
