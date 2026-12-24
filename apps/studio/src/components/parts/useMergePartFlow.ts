import { useState } from "react"
import { useLingui } from "@lingui/react/macro"
import { apiErrorCode, apiErrorStatus, type MergePreview, type MergeResult, type SplitStatus } from "../../api/client"
import { useFriendlyArchiveError, type FriendlyError } from "../../hooks/use-archive-error"
import { useMergePart, usePreviewMerge } from "../../hooks/use-parts"
import { isZipFile } from "../../lib/utils"

export interface MergePartFlow {
  /** What the merge area shows: every page is back, a finished merge, a chosen file, or the empty picker. */
  stage: "complete" | "result" | "file" | "pick"
  file: File | null
  preview: MergePreview | null
  result: MergeResult | null
  isAnalyzing: boolean
  isMerging: boolean
  needsAcknowledge: boolean
  acknowledge: boolean
  setAcknowledge: (value: boolean) => void
  canMerge: boolean
  /** The chosen file is not a .zip. */
  selectError: string | null
  previewError: FriendlyError | null
  mergeError: FriendlyError | null
  select: (file: File | null) => void
  merge: () => void
  reset: () => void
  /** Reopens the picker on a book that is already complete. */
  startAnother: () => void
}

/** What the archive errors are matched on. The busy answer arrives already translated, so it is told by its code. */
function archiveErrorText(error: Error | null): string | null {
  return apiErrorCode(error) === "BOOK_BUSY" ? "database is locked" : (error?.message ?? null)
}

/** Merging a completed part back: choose a file, check what it holds, agree when settings differ, merge. */
export function useMergePartFlow(bookLabel: string, status: SplitStatus | undefined): MergePartFlow {
  const { t } = useLingui()
  const [file, setFile] = useState<File | null>(null)
  const [preview, setPreview] = useState<MergePreview | null>(null)
  const [acknowledge, setAcknowledge] = useState(false)
  const [result, setResult] = useState<MergeResult | null>(null)
  const [selectError, setSelectError] = useState<string | null>(null)
  const [mergeAnother, setMergeAnother] = useState(false)

  const previewMutation = usePreviewMerge(bookLabel)
  const mergeMutation = useMergePart(bookLabel)

  const clear = () => {
    setPreview(null)
    setResult(null)
    setAcknowledge(false)
    setSelectError(null)
    previewMutation.reset()
    mergeMutation.reset()
  }

  const reset = () => {
    clear()
    setFile(null)
    setMergeAnother(false)
  }

  const select = (selected: File | null) => {
    clear()
    if (selected && !isZipFile(selected)) {
      setFile(null)
      setSelectError(t`Select a .zip project archive exported from ADT Studio.`)
      return
    }
    setFile(selected)
    if (!selected) return
    previewMutation.mutate(selected, {
      onSuccess: setPreview,
      // A bad part clears the picker (the dropzone returns to its empty state)
      // while the error stays visible, so the user can drop another file.
      onError: () => setFile(null),
    })
  }

  const merge = () => {
    if (file) mergeMutation.mutate({ zip: file, acknowledge }, { onSuccess: setResult })
  }

  const needsAcknowledge = !!preview && !preview.blocked && !preview.semanticsMatch
  const previewError = useFriendlyArchiveError(archiveErrorText(previewMutation.error), apiErrorStatus(previewMutation.error))
  const mergeError = useFriendlyArchiveError(archiveErrorText(mergeMutation.error), apiErrorStatus(mergeMutation.error))

  // A split book with every page merged back is done — show that plainly
  // instead of an empty picker, but let the user reopen it to re-merge.
  const complete = !!status && status.exported.length > 0 && status.fullyMerged && !file && !mergeAnother

  return {
    // A finished merge still shows its result first: on the last part it says which stages to re-run.
    stage: result ? "result" : complete ? "complete" : file ? "file" : "pick",
    file,
    preview,
    result,
    isAnalyzing: previewMutation.isPending,
    isMerging: mergeMutation.isPending,
    needsAcknowledge,
    acknowledge,
    setAcknowledge,
    canMerge: !!preview && !preview.blocked && (!needsAcknowledge || acknowledge),
    selectError,
    previewError,
    mergeError,
    select,
    merge,
    reset,
    startAnother: () => setMergeAnother(true),
  }
}
