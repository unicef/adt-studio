import { useCallback, useEffect, useRef, useState, type ChangeEvent } from "react"
import { useStore } from "@tanstack/react-form"
import { useFileDropZone } from "@/components/ui/file-drop-overlay"
import { fitPageRange, useWizardForm } from "@/components/wizard/core/wizardForm"
import { suggestLabel, suggestUniqueLabel } from "@/components/wizard/core/fields/PdfField"
import { getCachedPdfPageCount, getPdfPageCount } from "@/components/wizard/core/pdf/pdfMetadata"
import { usePageThumb } from "@/components/wizard/core/pdf/usePageThumb"
import { useBooks } from "@/hooks/use-books"

/** Why a PDF can't be used: it's locked with a password, or pdf.js can't read it. */
export type UploadError = "password" | "damaged"

/** The cover's width in CSS px (drawn at twice that: 960 px, as before). */
const COVER_WIDTH = 480

/** The book's language picks (its variety, or a translation) belong to the PDF they were made for. */
function clearLanguage(form: ReturnType<typeof useWizardForm>) {
  form.setFieldValue("editingLanguage", "")
  form.setFieldValue("outputLanguages", [])
}

function isPdfFile(f: File) {
  return f.type === "application/pdf" || f.name.toLowerCase().endsWith(".pdf")
}

/**
 * The PDF the guided flow works on: drop / pick, page count, cover, and why a file can't be used
 * (password-protected, damaged, not a PDF). `active` is false while the manual wizard is open over
 * the guided flow, so its window-wide drop zone stays off and only the manual wizard takes a drop.
 */
export function useUploadFlow({ active = true, guard }: { active?: boolean; /** Asks before a new PDF replaces the current one (the picker, or a dropped file); calls `go` to go ahead. */ guard?: (go: () => void) => void } = {}) {
  const form = useWizardForm()
  const { data: books } = useBooks()
  const file = useStore(form.store, (s) => s.values.file)
  const inputRef = useRef<HTMLInputElement>(null)
  // The count is kept with the file it was read from, so for the render where a new PDF replaces the
  // old one the new file never shows the old count (the engine would start once with it).
  const [counted, setCounted] = useState<{ file: File | null; count: number }>({ file: null, count: 0 })
  const pageCount = !file ? 0 : counted.file === file ? counted.count : (getCachedPdfPageCount(file) ?? 0)
  const [error, setError] = useState<UploadError | null>(null)
  const [rejected, setRejected] = useState(0)

  const accept = useCallback(
    (f: File) => {
      const existing = books?.map((b: { label: string }) => b.label) ?? []
      form.setFieldValue("file", f)
      form.setFieldValue("label", suggestUniqueLabel(f, existing))
    },
    [form, books],
  )

  const pick = useCallback(
    (f: File) => {
      if (isPdfFile(f)) {
        setRejected(0)
        return accept(f)
      }
      setRejected(Date.now())
    },
    [accept],
  )

  const clear = useCallback(() => {
    form.setFieldValue("file", null)
    form.setFieldValue("label", "")
    form.setFieldValue("scope", "whole")
    form.setFieldValue("startPage", "")
    form.setFieldValue("endPage", "")
    clearLanguage(form)
    setCounted({ file: null, count: 0 })
    setError(null)
    setRejected(0)
  }, [form])

  const seen = useRef(file)
  useEffect(() => {
    if (!file) {
      seen.current = null
      setCounted({ file: null, count: 0 })
      setError(null)
      return
    }
    // A new PDF starts clean: no error left from the last one, and every page chosen, not split (a
    // PDF that was already here when this mounted keeps the pages picked for it while they fit, as
    // in the wizard's PDF field). The pages and split picked for another PDF never carry over.
    const fresh = seen.current !== file
    // The language picked for the PDF this one replaces (its variety, or a translation) is not this book's.
    const replaced = fresh && seen.current !== null
    seen.current = file
    setError(null)
    if (fresh) {
      form.setFieldValue("scope", "whole")
      form.setFieldValue("startPage", "")
      form.setFieldValue("endPage", "")
    }
    if (replaced) clearLanguage(form)
    const counted = (count: number) => {
      setCounted({ file, count })
      fitPageRange(form, count)
    }
    const cached = getCachedPdfPageCount(file)
    if (cached !== undefined) return counted(cached)
    let cancelled = false
    setCounted({ file, count: 0 })
    getPdfPageCount(file)
      .then((count) => {
        if (!cancelled) counted(count)
      })
      .catch((e: unknown) => {
        if (cancelled) return
        setError(e instanceof Error && e.name === "PasswordException" ? "password" : "damaged")
      })
    return () => {
      cancelled = true
    }
  }, [file])

  useEffect(() => {
    if (!rejected) return
    const id = window.setTimeout(() => setRejected(0), 5000)
    return () => window.clearTimeout(id)
  }, [rejected])

  const { overlay } = useFileDropZone({ accept: isPdfFile, onAccept: (f: File) => (file && guard ? guard(() => accept(f)) : accept(f)), enabled: active })

  // The cover, drawn by the same renderer (and the same open document) as every other page.
  const cover = usePageThumb(file, 1, COVER_WIDTH)
  return {
    file,
    fileKey: file ? `${file.name}:${file.size}:${file.lastModified}` : "",
    title: file ? suggestLabel(file) || file.name : "",
    pageCount,
    cover,
    error,
    rejectedAt: rejected,
    overlay,
    inputRef,
    openPicker: () => {
      const open = () => inputRef.current?.click()
      if (file && guard) guard(open)
      else open()
    },
    onInputChange: (e: ChangeEvent<HTMLInputElement>) => {
      const picked = e.target.files?.[0]
      if (picked) pick(picked)
      e.target.value = ""
    },
    clear,
  }
}

export type UploadFlow = ReturnType<typeof useUploadFlow>
