import { useCallback } from "react"
import { useNavigate, useSearch } from "@tanstack/react-router"

/**
 * The selected item of a results screen (results design §3.1): something is always selected (the item in
 * `?sel=`, else the first), the URL is written with replace, and the selection survives filters while the
 * item still matches; otherwise the first match.
 */
export function useResultSelection(label: string, slug: string, keys: readonly string[]) {
  const search = useSearch({ strict: false }) as { sel?: unknown }
  const navigate = useNavigate()
  const sel = typeof search.sel === "string" ? search.sel : null
  const selectedKey = sel && keys.includes(sel) ? sel : (keys[0] ?? null)
  const select = useCallback(
    (key: string) => {
      void navigate({
        to: "/pipeline/$label/$step",
        params: { label, step: slug },
        search: (prev) => ({ ...prev, sel: key }),
        replace: true,
      })
    },
    [navigate, label, slug],
  )
  return { selectedKey, select }
}
