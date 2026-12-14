import { useCallback, useEffect, useRef } from "react"
import { useBooks } from "@/hooks/use-books"
import { useWizardForm } from "@/components/wizard/core/wizardForm"
import { suggestUniqueLabel } from "./bookName"

const labelsOf = (books: { label: string }[]) => books.map((b) => b.label)

/**
 * Fills the book name from a picked PDF. A PDF picked before the library has loaded is checked
 * again once it loads, so its name can't repeat a book's, unless the person has changed it by then.
 */
export function useSuggestedLabel() {
  const form = useWizardForm()
  const { data: books } = useBooks()
  const pending = useRef<{ file: File; label: string } | null>(null)
  // Read at call time: a pick confirmed later (e.g. from the replace-PDF dialog) sees the loaded library.
  const latest = useRef(books)
  latest.current = books

  useEffect(() => {
    const picked = pending.current
    if (!books || !picked) return
    pending.current = null
    const { file, label } = form.state.values
    if (file !== picked.file || label !== picked.label) return
    const next = suggestUniqueLabel(picked.file, labelsOf(books))
    if (next !== label) form.setFieldValue("label", next)
  }, [books, form])

  return useCallback(
    (file: File) => {
      const loaded = latest.current
      const label = suggestUniqueLabel(file, loaded ? labelsOf(loaded) : [])
      pending.current = loaded ? null : { file, label }
      form.setFieldValue("label", label)
    },
    [form],
  )
}
