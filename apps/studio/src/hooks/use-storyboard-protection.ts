import { useId, useLayoutEffect, useMemo, useRef } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { useLingui } from "@lingui/react/macro"
import { api } from "@/api/client"

// Cancellation is an internal control signal, never user-visible copy.
function cancelled() {
  // eslint-disable-next-line lingui/no-unlocalized-strings -- DOM exception protocol identifiers
  return new DOMException("Cancelled", "AbortError")
}

/** Each deliberate action owns a fresh read. A failed neighbor/status read
 * cannot silently turn into an unprotected replacement. Scope identity, not
 * just a book string, also rejects a late A → B → A response. */
export function useStoryboardProtection(bookLabel: string, scopeKey = bookLabel) {
  const queryClient = useQueryClient()
  const { t } = useLingui()
  const instance = useId()
  const serial = useRef(0)
  const scope = useMemo(() => ({ active: true }), [bookLabel, scopeKey])
  const currentScope = useRef(scope)
  currentScope.current = scope
  const pending = useRef<{ scope: typeof scope; key: readonly unknown[] } | null>(null)
  const cancel = () => {
    ++serial.current
    if (pending.current?.scope === scope) void queryClient.cancelQueries({ queryKey: pending.current.key, exact: true })
  }
  useLayoutEffect(() => {
    scope.active = true
    return () => {
      scope.active = false
      if (pending.current?.scope === scope) void queryClient.cancelQueries({ queryKey: pending.current.key, exact: true })
    }
  }, [scope, queryClient])
  const read = async (intent?: import("@adt/types").StoryboardContextPreparationIntent) => {
    const request = ++serial.current
    const key = ["storyboard-confirmation", bookLabel, instance, request]
    pending.current = { scope, key }
    let completed: { signal: AbortSignal } | undefined
    try {
      const result = await queryClient.fetchQuery({ queryKey: key, staleTime: 0, gcTime: 0, queryFn: async ({ signal }) => {
        const result = intent
          ? { storyboardProtection: await api.prepareStoryboardContext(bookLabel, intent, signal) }
          : await api.getStepStatus(bookLabel, signal, true)
        completed = { signal }
        return result
      } })
      if (!completed || completed.signal.aborted || !scope.active || currentScope.current !== scope || request !== serial.current) throw cancelled()
      if (!result.storyboardProtection) throw new Error(t`Saved content could not be verified. Try again.`)
      return structuredClone(result.storyboardProtection)
    } catch (error) {
      if (!scope.active || currentScope.current !== scope || request !== serial.current) throw cancelled()
      throw error
    } finally {
      queryClient.removeQueries({ queryKey: key, exact: true })
      if (pending.current?.key === key) pending.current = null
    }
  }
  return Object.assign(read, { cancel })
}
