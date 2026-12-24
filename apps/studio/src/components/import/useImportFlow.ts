import { useCallback, useMemo, useRef, useState } from "react"
import { useNavigate } from "@tanstack/react-router"
import { useLingui } from "@lingui/react/macro"
import { useFileDropZone } from "@/components/ui/file-drop-overlay"
import { bookRoute } from "@/components/app/use-open-book"
import { useImportAdtProject, useImportBook } from "@/hooks/use-books"
import { useFriendlyArchiveError } from "@/hooks/use-archive-error"
import { api, apiErrorStatus, isAdtBundleImportPreview, isPartImportPreview, unreadableAdtDetails } from "@/api/client"
import type { AdtImportUnreadableDetails, AnyImportPreview } from "@/api/client"
import { isZipFile } from "@/lib/utils"
import { EMPTY_ACTIVITY_REVIEW } from "./ImportProject/helpers"
import { canRepairByEditing } from "./ImportProject/repair-prompt"

export type ImportState = "idle" | "importing" | "failed"

/** What the page's main button does now. "none": there is no archive to import. */
export type ImportAction = "none" | "blocked" | "repair" | "activities" | "import" | "retry" | "importing"

/**
 * The import page without its look: the chosen archive, what reading it said, the activity answers, and the import
 * itself. Every import adds a new project; nothing here replaces one.
 */
export function useImportFlow() {
  const { t } = useLingui()
  const navigate = useNavigate()
  const importMutation = useImportBook()
  const adtImportMutation = useImportAdtProject()
  const previewRequestRef = useRef(0)
  const [file, setFile] = useState<File | null>(null)
  const [preview, setPreview] = useState<AnyImportPreview | null>(null)
  const [reading, setReading] = useState(false)
  const [rawError, setRawError] = useState<string | null>(null)
  const [errorStatus, setErrorStatus] = useState<number | null>(null)
  const [errorDetails, setErrorDetails] = useState<AdtImportUnreadableDetails | null>(null)
  const [decisions, setDecisions] = useState<Record<string, string | null>>({})
  const [activitiesOpen, setActivitiesOpen] = useState(false)

  const error = useFriendlyArchiveError(rawError, errorStatus)
  const rawImportError = adtImportMutation.error?.message
    ?? (importMutation.error
      ? importMutation.error instanceof Error
        ? importMutation.error.message
        : String(importMutation.error)
      : null)
  const importError = useFriendlyArchiveError(
    rawImportError,
    apiErrorStatus(adtImportMutation.error ?? importMutation.error),
  )
  const adt = preview && isAdtBundleImportPreview(preview) ? preview : null
  const rawValidationError = preview && !isPartImportPreview(preview) && !isAdtBundleImportPreview(preview)
    ? preview.validationError
    : null
  const validationError = useFriendlyArchiveError(rawValidationError)
  const importing = importMutation.isPending || adtImportMutation.isPending

  const readArchive = useCallback(async (archive: File) => {
    if (importing) return
    const requestId = ++previewRequestRef.current
    setReading(true)
    setRawError(null)
    setErrorStatus(null)
    setErrorDetails(null)
    setPreview(null)
    setDecisions({})
    setActivitiesOpen(false)
    importMutation.reset()
    adtImportMutation.reset()
    try {
      const result = await api.previewImport(archive)
      if (requestId !== previewRequestRef.current) return
      setPreview(result)
    } catch (err) {
      if (requestId !== previewRequestRef.current) return
      setRawError(err instanceof Error ? err.message : t`Failed to read archive`)
      setErrorStatus(apiErrorStatus(err))
      setErrorDetails(unreadableAdtDetails(err))
    } finally {
      if (requestId === previewRequestRef.current) setReading(false)
    }
  }, [t, importMutation.reset, adtImportMutation.reset, importing])

  const choose = useCallback((archive: File) => {
    if (importing || !isZipFile(archive)) return
    setFile(archive)
    void readArchive(archive)
  }, [importing, readArchive])

  const { overlay } = useFileDropZone({ accept: isZipFile, onAccept: choose, enabled: !importing })

  const retryReading = useCallback(() => { if (file) void readArchive(file) }, [file, readArchive])

  const review = adt ? adt.activityReview ?? EMPTY_ACTIVITY_REVIEW : null
  const decidedSectionIds = useMemo(() => new Set(Object.keys(decisions)), [decisions])
  const undecided = useMemo(
    () => (review?.items ?? []).filter((item) => item.status === "needs-review" && !decidedSectionIds.has(item.sectionId)),
    [review, decidedSectionIds],
  )
  const decide = useCallback((sectionId: string, type: string | null) => {
    setDecisions((current) => ({ ...current, [sectionId]: type }))
  }, [])

  const submit = useCallback(() => {
    if (importing || !file || !preview) return
    const openBook = (book: { label: string }) => navigate(bookRoute(book.label))
    if (!adt) {
      // Backups and book parts open the new book too, as the review promises.
      importMutation.mutate(file, { onSuccess: openBook })
      return
    }
    if (!adt.compatibility.supported) return
    if (undecided.length > 0) {
      setActivitiesOpen(true)
      return
    }
    adtImportMutation.mutate({
      zip: file,
      activityDecisions: (review?.items ?? [])
        .filter((item) => item.status === "needs-review")
        .map((item) => ({ sectionId: item.sectionId, type: decisions[item.sectionId] ?? null })),
    }, { onSuccess: openBook })
  }, [importing, file, preview, adt, review, undecided, decisions, importMutation, adtImportMutation, navigate])

  // An ADT export that couldn't be read, but whose book could still be identified: shown like the repair review.
  const unreadable = !reading && file && rawError && errorDetails && canRepairByEditing(rawError)
    ? { file, details: errorDetails, rawError }
    : null
  const reviewing = file && preview && !rawError ? { file, preview } : null
  const importState: ImportState = importing ? "importing" : importError ? "failed" : "idle"

  const action: ImportAction = importing
    ? "importing"
    : unreadable || (adt && !adt.compatibility.supported)
      ? "repair"
      : !preview
        ? "none"
        : rawValidationError
          ? "blocked"
          : undecided.length > 0
            ? "activities"
            : importError ? "retry" : "import"

  return {
    file,
    overlay,
    reading,
    error,
    rawError,
    reviewing,
    unreadable,
    validationError,
    rawValidationError,
    importState,
    importError,
    rawImportError,
    activities: {
      review,
      decisions,
      decide,
      undecided,
      decidedSectionIds,
      open: activitiesOpen,
      setOpen: setActivitiesOpen,
    },
    action,
    choose,
    retryReading,
    submit,
  }
}

export type ImportFlow = ReturnType<typeof useImportFlow>
