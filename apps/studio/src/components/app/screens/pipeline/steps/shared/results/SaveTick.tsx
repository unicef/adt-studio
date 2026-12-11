import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { Check, RotateCcw, TriangleAlert } from "lucide-react"
import { Trans } from "@lingui/react/macro"
import { cn } from "@/lib/utils"
import type { LastChange } from "../useDocumentEdits"

/** What a stage's edits tell the one save tick (results design §2.4). */
export interface SaveSource {
  saving: boolean
  saveError: Error | null
  lastChange?: LastChange | null
  retry?: () => void
}

const NONE: SaveSource = { saving: false, saveError: null }

const SaveContext = createContext<{ source: SaveSource; report: (source: SaveSource & { succeeded?: boolean }) => void }>({ source: NONE, report: () => {} })

/**
 * Holds the save state of whatever is being edited on a results screen (the pane, a card, a row). A failed save
 * stays on the tick until a save succeeds (results review), even if the edit that failed is changed meanwhile.
 */
export function SaveStatusProvider({ children }: { children: ReactNode }) {
  const [source, setSource] = useState<SaveSource>(NONE)
  const [failed, setFailed] = useState<{ error: Error; retry?: () => void } | null>(null)
  const report = useCallback((next: SaveSource & { succeeded?: boolean }) => {
    setSource(next)
    if (next.saveError) setFailed({ error: next.saveError, retry: next.retry })
    else if (next.succeeded) setFailed(null)
  }, [])
  const shown = useMemo<SaveSource>(
    () => (failed && !source.saving && !source.saveError ? { ...source, saveError: failed.error, retry: source.retry ?? failed.retry } : source),
    [source, failed],
  )
  const value = useMemo(() => ({ source: shown, report }), [shown, report])
  return <SaveContext.Provider value={value}>{children}</SaveContext.Provider>
}

/** A stage's edits report into the header tick; the latest change wins. */
export function useReportSave(source: SaveSource | null) {
  const { report } = useContext(SaveContext)
  const saving = source?.saving ?? false
  const saveError = source?.saveError ?? null
  const lastChange = source?.lastChange ?? null
  const retry = source?.retry
  const retryRef = useRef(retry)
  retryRef.current = retry
  const wasSaving = useRef(false)
  const reported = useRef(false)
  useEffect(() => {
    // A save that ended without an error is a success (it clears a kept "Not saved").
    const succeeded = wasSaving.current && !saving && !saveError
    wasSaving.current = saving
    if (!saving && !saveError && !lastChange && !succeeded && !reported.current) return
    reported.current = true
    report({ saving, saveError, lastChange, retry: () => retryRef.current?.(), succeeded })
  }, [saving, saveError, lastChange, report])
}

export function useSaveStatus(): SaveSource {
  return useContext(SaveContext).source
}

const QUIET = "rounded-sm font-semibold text-foreground underline-offset-2 hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"

/**
 * The one save tick, in a fixed 132 px slot of the header: empty → "Saving…" (only after 400 ms) →
 * "✓ Saved · Undo" until the next edit. A failed save stays, "Not saved · Try again", until a save succeeds.
 * Announced politely.
 */
export function SaveTick({ source, errorsOnly = false }: { source?: SaveSource; errorsOnly?: boolean }) {
  const context = useSaveStatus()
  const { saving, saveError, lastChange, retry } = source ?? context
  const [slow, setSlow] = useState(false)
  useEffect(() => {
    if (!saving) {
      setSlow(false)
      return
    }
    const timer = setTimeout(() => setSlow(true), 400)
    return () => clearTimeout(timer)
  }, [saving])
  // Undo stays until the next edit replaces or clears the change (results review), not only 6 s.
  const recent = !!lastChange

  // Page-by-page screens show "Saved · Undo" on the item itself; the header only reports a failed save.
  if (errorsOnly)
    return (
      <span role="status" aria-live="polite" className="flex h-8 shrink-0 items-center text-[12.5px] whitespace-nowrap">
        {saveError ? (
          <span className="flex items-center gap-1.5 text-destructive">
            <TriangleAlert aria-hidden className="size-3.5 shrink-0" />
            <Trans>Not saved</Trans>
            {retry && (
              <>
                <span aria-hidden>·</span>
                <button type="button" onClick={retry} className={cn(QUIET, "text-destructive")}>
                  <Trans>Try again</Trans>
                </button>
              </>
            )}
          </span>
        ) : null}
      </span>
    )

  return (
    <span role="status" aria-live="polite" className="flex h-9 w-[132px] shrink-0 items-center gap-1.5 overflow-hidden text-[12px] whitespace-nowrap">
      {saving && slow ? (
        <span className="text-muted-foreground animate-in fade-in duration-150 motion-reduce:animate-none">
          <Trans>Saving…</Trans>
        </span>
      ) : saveError ? (
        <span className="flex items-center gap-1.5 text-destructive">
          <TriangleAlert aria-hidden className="size-3.5 shrink-0" />
          <Trans>Not saved</Trans>
          {retry && (
            <>
              <span aria-hidden>·</span>
              <button type="button" onClick={retry} className={cn(QUIET, "text-destructive")}>
                <Trans>Try again</Trans>
              </button>
            </>
          )}
        </span>
      ) : recent && lastChange ? (
        <span className="flex items-center gap-1.5 text-muted-foreground animate-in fade-in duration-150 motion-reduce:animate-none">
          <Check aria-hidden className="size-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" strokeWidth={2.6} />
          {lastChange.kind === "removed" ? <Trans>Removed</Trans> : <Trans>Saved</Trans>}
          <span aria-hidden>·</span>
          <button type="button" onClick={lastChange.undo} className={QUIET}>
            <RotateCcw aria-hidden className="mr-0.5 inline size-3" />
            <Trans>Undo</Trans>
          </button>
        </span>
      ) : null}
    </span>
  )
}
