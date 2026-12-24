import { useState } from "react"
import { Plus, X } from "lucide-react"
import { Trans, useLingui } from "@lingui/react/macro"

/**
 * "Other forms" (Glossary B): the word's other forms as chips with ×, then "+ Add form" (Enter adds, Esc
 * cancels). Every form counts in "Where it appears" and the list's count.
 */
export function OtherForms({ word, forms, disabled, onChange }: { word: string; forms: readonly string[]; disabled: boolean; onChange: (next: string[]) => void }) {
  const { t } = useLingui()
  // A form that is the word itself adds nothing: not shown (and dropped on the next change).
  const shown = forms.filter((form) => form.trim() && form.toLocaleLowerCase() !== word.toLocaleLowerCase())
  const [adding, setAdding] = useState(false)
  const [draft, setDraft] = useState("")
  const add = () => {
    const form = draft.trim()
    setDraft("")
    setAdding(false)
    if (!form || form.toLocaleLowerCase() === word.toLocaleLowerCase() || shown.some((existing) => existing.toLocaleLowerCase() === form.toLocaleLowerCase())) return
    onChange([...shown, form])
  }
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-1.5">
      <span className="mr-1 text-[14px] text-muted-foreground">
        <Trans>Other forms</Trans>
      </span>
      {shown.map((form) => (
        <span key={form} className="inline-flex h-7 items-center gap-1 rounded-md bg-muted pr-1 pl-2 text-[14px] text-foreground">
          {form}
          <button
            type="button"
            disabled={disabled}
            onClick={() => onChange(shown.filter((existing) => existing !== form))}
            aria-label={t`Remove the form ${form}`}
            className="grid size-5 place-items-center rounded text-muted-foreground hover:bg-background hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:pointer-events-none disabled:opacity-50"
          >
            <X aria-hidden className="size-3" />
          </button>
        </span>
      ))}
      {adding ? (
        <input
          autoFocus
          value={draft}
          aria-label={t`New form of ${word}`}
          placeholder={t`Another form`}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={add}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault()
              add()
            } else if (event.key === "Escape") {
              event.preventDefault()
              event.stopPropagation()
              setDraft("")
              setAdding(false)
            }
          }}
          className="h-7 w-36 rounded-md border bg-card px-2 text-[14px] focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        />
      ) : (
        <button
          type="button"
          disabled={disabled}
          onClick={() => setAdding(true)}
          className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-[13.5px] font-medium text-foreground hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:pointer-events-none disabled:opacity-50"
        >
          <Plus aria-hidden className="size-3.5" />
          <Trans>Add form</Trans>
        </button>
      )}
    </div>
  )
}
