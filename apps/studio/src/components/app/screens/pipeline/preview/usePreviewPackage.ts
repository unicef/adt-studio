import { useCallback, useEffect, useRef, useState } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { useLingui } from "@lingui/react/macro"
import { api, apiErrorCode } from "@/api/client"
import { bookTasksKey, useBookTasks } from "@/hooks/use-book-tasks"
import { usePackageAdtStatus } from "@/hooks/use-books"
import { readPackagingWarnings, toastPackagingWarnings } from "@/lib/packaging-warnings"

export type PreviewPackageStatus = "packaging" | "ready" | "error"

export interface PreviewPackage {
  status: PreviewPackageStatus
  version: string | null
  error: string | null
  /** This build shows pages built before the book changed: said in the preview itself, not in a pop-up. */
  sourceChanged: boolean
  repackage: () => void
}

/** How long and how often the preview waits for another task to release the book (BOOK_BUSY). */
export const BUSY_RETRY_MS = 1_500
export const BUSY_RETRY_LIMIT = 40

function readPackageVersion(result: unknown): string | null {
  if (typeof result !== "object" || result === null) return null
  const version = (result as { version?: unknown }).version
  return typeof version === "string" && version.length > 0 ? version : null
}

/**
 * Drives the package-then-serve cycle the preview needs. Packaging is requested
 * every time the preview opens so it reflects the latest storyboard edits — the
 * API answers synchronously on a cache hit, so an unchanged book costs a round
 * trip rather than a rebuild.
 */
export function usePreviewPackage(label: string, enabled: boolean): PreviewPackage {
  const { t, i18n } = useLingui()
  const queryClient = useQueryClient()
  const { getTask, runningTasks } = useBookTasks(label)
  const [version, setVersion] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [taskId, setTaskId] = useState<string | null>(null)
  const [pendingVersion, setPendingVersion] = useState<string | null>(null)
  // Attempts made while another task (Storyboard's own packaging, a run) holds the book.
  const [busyAttempts, setBusyAttempts] = useState(0)

  const [sourceChanged, setSourceChanged] = useState(false)

  const warn = useCallback(
    (result: unknown) => {
      const warnings = readPackagingWarnings(result)
      setSourceChanged(warnings.some((warning) => warning.kind === "storyboard-source-changed"))
      toastPackagingWarnings({ warnings: warnings.filter((warning) => warning.kind !== "storyboard-source-changed") }, i18n)
    },
    [i18n],
  )

  const { data: packageStatus } = usePackageAdtStatus(label, {
    refetchInterval: pendingVersion && !version ? 1_000 : false,
  })

  const settle = useCallback(
    (next: string) =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: ["books", label, "adt-pages"] }),
        queryClient.invalidateQueries({ queryKey: ["package-adt-status", label] }),
        queryClient.invalidateQueries({ queryKey: ["books", label, "step-status"] }),
        queryClient.invalidateQueries({ queryKey: ["books", label, "outputs"] }),
        // The accessibility check runs on each build.
        queryClient.invalidateQueries({ queryKey: ["debug", "accessibility", label] }),
        queryClient.invalidateQueries({ queryKey: ["debug", "versions", label, "accessibility-assessment", "book"] }),
      ]).then(() => {
        setPendingVersion(null)
        setVersion(next)
      }),
    [queryClient, label],
  )

  const request = useCallback(
    (attempt: number) => {
      void (async () => {
        try {
          const result = await api.packageAdt(label)
          setBusyAttempts(0)
          const fallback = String(Date.now())
          if (result.taskId) {
            setTaskId(result.taskId)
            setPendingVersion(result.version ?? null)
          } else {
            await settle(result.version ?? fallback)
            // Sections left out of the book: the build succeeds without them, so say it.
            warn(result)
          }
        } catch (e) {
          // Another task holds the book (Storyboard packages it after a build): keep the building
          // state, follow that task if it is a packaging, else ask again shortly.
          if (apiErrorCode(e) === "BOOK_BUSY" && attempt < BUSY_RETRY_LIMIT) {
            void queryClient.invalidateQueries({ queryKey: bookTasksKey(label) })
            setBusyAttempts(attempt + 1)
            return
          }
          setBusyAttempts(0)
          setError(e instanceof Error ? e.message : t`Packaging failed`)
        }
      })()
    },
    [label, settle, t, warn, queryClient],
  )

  const repackage = useCallback(() => {
    setVersion(null)
    setError(null)
    setTaskId(null)
    setPendingVersion(null)
    setBusyAttempts(0)
    request(0)
  }, [request])

  const packagingRunning = runningTasks.some((task) => task.kind === "package-adt")
  const [waits, setWaits] = useState(0)
  useEffect(() => {
    if (busyAttempts === 0) return
    // A packaging already running (Storyboard's): wait for it, then ask again — that answer
    // comes from its fresh build. Waiting on it doesn't use up the attempts.
    const timer = setTimeout(() => {
      if (packagingRunning) {
        void queryClient.invalidateQueries({ queryKey: bookTasksKey(label) })
        setWaits((n) => n + 1)
      } else request(busyAttempts)
    }, BUSY_RETRY_MS)
    return () => clearTimeout(timer)
  }, [busyAttempts, packagingRunning, waits, request, queryClient, label])

  const startedRef = useRef(false)
  useEffect(() => {
    if (!enabled || startedRef.current) return
    startedRef.current = true
    repackage()
  }, [enabled, repackage])

  useEffect(() => {
    if (!taskId) return
    const task = getTask(taskId)
    if (!task) return
    if (task.status === "completed") {
      setTaskId(null)
      void settle(readPackageVersion(task.result) ?? pendingVersion ?? String(Date.now()))
      warn(task.result)
    } else if (task.status === "failed") {
      setTaskId(null)
      setError(task.error ?? t`Packaging failed`)
    }
  }, [taskId, getTask, settle, pendingVersion, t, warn])

  // Fallback completion signal: the task list can miss the transition when the
  // packaging finishes between polls, which would otherwise strand the spinner.
  useEffect(() => {
    if (!pendingVersion || version) return
    if (!packageStatus?.hasAdt || packageStatus.version !== pendingVersion) return
    setTaskId(null)
    void settle(pendingVersion)
  }, [packageStatus?.hasAdt, packageStatus?.version, pendingVersion, version, settle])

  return {
    status: error ? "error" : version ? "ready" : "packaging",
    version,
    error,
    sourceChanged,
    repackage,
  }
}
