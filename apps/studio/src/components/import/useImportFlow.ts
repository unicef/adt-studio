import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useNavigate } from "@tanstack/react-router"
import { useLingui } from "@lingui/react/macro"
import { toast } from "@/components/ui/sonner"
import { useFileDropZone } from "@/components/ui/file-drop-overlay"
import { bookRoute } from "@/components/app/use-open-book"
import { useImportAdtProject, useImportBook, type ImportEvents } from "@/hooks/use-books"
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
  // The sidebar stays usable while a book is imported: someone who left the page still hears how it ended.
  const here = useRef(true)
  useEffect(() => {
    here.current = true
    return () => { here.current = false }
  }, [])
  const events: ImportEvents = {
    onImported: (book) => {
      if (here.current) return
      toast.success(t`${book.title || book.label} was added to your library`, {
        duration: 10_000,
        action: { label: t`Open the book`, onClick: () => { void navigate(bookRoute(book.label)) } },
      })
    },
    onFailed: () => {
      if (here.current) return
      toast.error(t`The import didn’t finish`, {
        duration: 10_000,
        description: t`Open Import a book to try again.`,
      })
    },
  }
  const importMutation = useImportBook(events)
  const adtImportMutation = useImportAdtProject(events)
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
    if (importing) return
    // The system's file window can offer every file; a dropped one was already refused.
    if (!isZipFile(archive)) {
      toast.error(t`Only ZIP files can be imported`)
      return
    }
    setFile(archive)
    void readArchive(archive)
  }, [importing, readArchive, t])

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
