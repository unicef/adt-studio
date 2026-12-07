import { flushSync } from "react-dom"
import { useStore } from "@tanstack/react-form"
import { Trans } from "@lingui/react/macro"
import { ProjectNameField } from "@/components/wizard/core/fields/ProjectNameField"
import { createProjectLabelSchema, PROJECT_NAME_INPUT_ID } from "@/components/wizard/core/fields/projectLabelSchema"
import { useWizardForm } from "@/components/wizard/core/wizardForm"
import { useBooks } from "@/hooks/use-books"

/** The real wizard's Project Name field, with the same validation (unique, slug-safe), as the book's name. Enter sets the book up. */
export function NameField({ onEnter, readOnly = false }: { onEnter?: () => void; readOnly?: boolean }) {
  const form = useWizardForm()
  const { data: books } = useBooks()
  const existing = books?.map((b: { label: string }) => b.label) ?? []
  return (
    <form.Field name="label" validators={{ onChange: createProjectLabelSchema(existing) }}>
      {(field) => <ProjectNameField value={field.state.value} onChange={field.handleChange} onBlur={field.handleBlur} errors={field.state.meta.errors} label={<Trans>Book name</Trans>} onEnter={onEnter} readOnly={readOnly} hint={<Trans>The name of this book in your library. Use letters, numbers, dots, dashes and underscores, with no spaces.</Trans>} />}
    </form.Field>
  )
}

export function useCreate(onCreate: () => void) {
  const form = useWizardForm()
  const { data: books, isError } = useBooks()
  const label = useStore(form.store, (s) => s.values.label)
  const ok = createProjectLabelSchema(books?.map((b: { label: string }) => b.label) ?? []).safeParse(label).success
  return () => {
    // Not before the library has loaded: the name couldn't be checked against it (unless it failed; the server still refuses a taken name).
    if (!books && !isError) return
    if (ok) return onCreate()
    // The field's check runs on typing only, so a filled-in name nobody edited shows no error until this.
    // Rendered before focusing, so a screen reader reads the error with the field.
    flushSync(() => void form.validateField("label", "change"))
    document.getElementById(PROJECT_NAME_INPUT_ID)?.focus()
  }
}
