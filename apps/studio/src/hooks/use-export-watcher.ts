import { useState, useEffect, createContext, useCallback, useContext } from "react"
import type { I18n } from "@lingui/core"
import { msg } from "@lingui/core/macro"
import { useLingui } from "@lingui/react"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { api, type PageSummaryItem } from "@/api/client"
import { toastPackagingWarnings } from "@/lib/packaging-warnings"
import { isElectron } from "@/lib/utils"
import { useBookTasks } from "./use-book-tasks"
import type { ExportFeatureToggles } from "./use-export-features"
import type { CapturedSettings } from "./use-preview-settings-listener"
import type { ExportFormat } from "@/components/pipeline/stages/export/export-formats"

interface PendingExport {
  taskId: string
  format: ExportFormat
  features?: ExportFeatureToggles
}

interface ExportError {
  format: ExportFormat
  message: string
}

export interface ExportWatcherValue {
  startExport: (
    format: ExportFormat,
    features?: ExportFeatureToggles,
    defaultSettings?: CapturedSettings,
  ) => void
  isPreparing: boolean
  preparingFormat: ExportFormat | null
  error: ExportError | null
  /** The last export whose file was saved: a new object for each. Not set when the person cancels the save dialog. */
  saved: { format: ExportFormat } | null
  retry: () => void
}

const ExportWatcherCtx = createContext<ExportWatcherValue | null>(null)
export const ExportWatcherProvider = ExportWatcherCtx.Provider

export function useExportWatcher(): ExportWatcherValue {
  const ctx = useContext(ExportWatcherCtx)
  if (!ctx) throw new Error("useExportWatcher must be used within ExportWatcherProvider")
  return ctx
}

export function useExportWatcherSetup(label: string): ExportWatcherValue {
  const { i18n } = useLingui()
  const [pendingExport, setPendingExport] = useState<PendingExport | null>(null)
  const [downloadingFormat, setDownloadingFormat] = useState<ExportFormat | null>(null)
  const [error, setError] = useState<ExportError | null>(null)
  const [saved, setSaved] = useState<{ format: ExportFormat } | null>(null)
  const [lastRequest, setLastRequest] = useState<{
    format: ExportFormat
    features?: ExportFeatureToggles
    defaultSettings?: CapturedSettings
  } | null>(null)
  const { getTask } = useBookTasks(label)
  const queryClient = useQueryClient()
  const pageName = useCallback(
    (pageId: string) => {
      const pages = queryClient.getQueryData<PageSummaryItem[]>(["books", label, "pages"])
      return String(pages?.find((page) => page.pageId === pageId)?.pageNumber ?? pageId)
    },
    [queryClient, label],
  )

  useEffect(() => {
    setPendingExport(null)
    setDownloadingFormat(null)
    setError(null)
    setSaved(null)
    setLastRequest(null)
  }, [label])

  const runDownload = (format: ExportFormat) => {
    setDownloadingFormat(format)
    triggerExportDownload(label, format, i18n, () => setDownloadingFormat(null))
      .then((done) => {
        if (done) setSaved({ format })
      })
      .catch((err) => {
        setError({ format, message: err instanceof Error ? err.message : String(err) })
      })
      .finally(() => setDownloadingFormat((current) => (current === format ? null : current)))
  }

  // Watch for task completion via the tasks cache (updated by SSE)
  useEffect(() => {
    if (!pendingExport) return
    const task = getTask(pendingExport.taskId)
    if (!task) return
    if (task.status === "completed") {
      const format = pendingExport.format
      setPendingExport(null)
      // The rebuild skips rendered sections whose sectionId cannot be
      // resolved. The export still succeeds, so warn before the download
      // starts rather than handing over a quietly short bundle.
      toastPackagingWarnings(task.result, i18n, pageName)
      runDownload(format)
    } else if (task.status === "failed") {
      setError({
        format: pendingExport.format,
        message: task.error ?? i18n._(msg`Export preparation failed`),
      })
      setPendingExport(null)
    }
  }, [pendingExport, getTask, i18n, label, pageName])

  const prepareMutation = useMutation({
    mutationFn: ({
      format,
      features,
      defaultSettings,
    }: {
      format: ExportFormat
      features?: ExportFeatureToggles
      defaultSettings?: CapturedSettings
    }) => api.prepareExport(label, format, features, defaultSettings),
    onMutate: () => setError(null),
    onSuccess: (result, { format, features }) => {
      if (result.taskId) {
        setPendingExport({ taskId: result.taskId, format, features })
      } else {
        // Prepared inline, so the warnings are on the response rather than a
        // task result — same omissions, and the download is about to start.
        toastPackagingWarnings(result, i18n, pageName)
        runDownload(format)
      }
    },
    onError: (err, { format }) => {
      setError({ format, message: err instanceof Error ? err.message : String(err) })
    },
  })

  const preparingFormat: ExportFormat | null =
    pendingExport?.format
    ?? downloadingFormat
    ?? (prepareMutation.isPending ? prepareMutation.variables?.format ?? null : null)

  return {
    startExport: (
      format: ExportFormat,
      features?: ExportFeatureToggles,
      defaultSettings?: CapturedSettings,
    ) => {
      setLastRequest({ format, features, defaultSettings })
      prepareMutation.mutate({ format, features, defaultSettings })
    },
    retry: () => {
      if (lastRequest) prepareMutation.mutate(lastRequest)
    },
    isPreparing:
      prepareMutation.isPending || pendingExport !== null || downloadingFormat !== null,
    preparingFormat,
    error,
    saved,
  }
}

/* eslint-disable lingui/no-unlocalized-strings */
const EXPORT_FILES: Record<ExportFormat, { ext: string; suffix: string }> = {
  project: { ext: "zip", suffix: "-project" },
  webpub: { ext: "webpub", suffix: "" },
  scorm: { ext: "zip", suffix: "-scorm" },
  adt: { ext: "zip", suffix: "-adt" },
  epub: { ext: "epub", suffix: "" },
  pnld: { ext: "zip", suffix: "-pnld" },
}
/* eslint-enable lingui/no-unlocalized-strings */

export const exportFileExtension = (format: ExportFormat) => `.${EXPORT_FILES[format].ext}`

/** The name the save dialog proposes. */
export const exportFileName = (label: string, format: ExportFormat) =>
  `${label}${EXPORT_FILES[format].suffix}${exportFileExtension(format)}`

/** False when the person cancelled the save dialog. */
async function triggerExportDownload(
  label: string,
  format: ExportFormat,
  i18n: I18n,
  onBeforeSaveDialog?: () => void,
): Promise<boolean> {
  let blob: Blob | null

  if (format === "project") {
    blob = await api.exportProject(label)
  } else if (format === "webpub") {
    blob = await api.exportWebpub(label)
  } else if (format === "epub") {
    blob = await api.exportEpub(label)
  } else if (format === "scorm") {
    blob = await api.exportScorm(label)
  } else if (format === "pnld") {
    blob = await api.exportPnld(label)
  } else {
    blob = await api.exportAdt(label)
  }

  if (!blob) {
    // Browser mode — direct download already triggered
    onBeforeSaveDialog?.()
    return true
  }

  const filterNames: Record<ExportFormat, string> = {
    project: i18n._(msg`Project Archive`),
    webpub: i18n._(msg`WebPub`),
    scorm: i18n._(msg`SCORM Package`),
    adt: i18n._(msg`ADT Package`),
    epub: i18n._(msg`EPUB`),
    pnld: i18n._(msg`PNLD Package`),
  }
  const defaultPath = exportFileName(label, format)
  const filters = [{ name: filterNames[format], extensions: [EXPORT_FILES[format].ext] }]

  if (isElectron() && window.api?.saveFile) {
    const buf = await blob.arrayBuffer()
    onBeforeSaveDialog?.()
    return (await window.api.saveFile({ defaultPath, filters }, new Uint8Array(buf))) !== null
  }
  return true
}
