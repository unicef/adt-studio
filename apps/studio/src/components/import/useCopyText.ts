import { useCallback, useEffect, useRef, useState } from "react"
import { useLingui } from "@lingui/react/macro"
import { toast } from "@/components/ui/sonner"
import { writeClipboardText } from "@/lib/clipboard"

export type CopyState = "idle" | "copied" | "error"

/** Copies a text and says how it went, on the button for a moment and in a toast. */
export function useCopyText(value: string) {
  const { t } = useLingui()
  const [state, setState] = useState<CopyState>("idle")
  const timeoutRef = useRef<number | null>(null)

  useEffect(() => () => {
    if (timeoutRef.current !== null) window.clearTimeout(timeoutRef.current)
  }, [])

  const copy = useCallback(async () => {
    try {
      await writeClipboardText(value)
      setState("copied")
      toast.success(t`Copied`)
    } catch {
      setState("error")
      toast.error(t`Copy failed`)
    }
    if (timeoutRef.current !== null) window.clearTimeout(timeoutRef.current)
    timeoutRef.current = window.setTimeout(() => setState("idle"), 1800)
  }, [t, value])

  return { state, copy }
}
