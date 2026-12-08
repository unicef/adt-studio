import { useEffect, useRef, useState } from "react"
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

/**
 * Set up book's press. One made before the library has loaded waits for it (the name can't be checked
 * against it until then; if loading fails, the server still refuses a taken name), and only while
 * `armed`: leaving the name screen drops it.
 */
export function useCreate(onCreate: () => void, armed: boolean) {
  const form = useWizardForm()
  const { data: books, isError } = useBooks()
  const label = useStore(form.store, (s) => s.values.label)
  const ok = createProjectLabelSchema(books?.map((b: { label: string }) => b.label) ?? []).safeParse(label).success
  const loaded = !!books || isError
  const [held, setHeld] = useState(false)
  const waiting = held && armed
  const press = () => {
    if (!loaded) return setHeld(true)
    if (ok) return onCreate()
    // The field's check runs on typing only, so a filled-in name nobody edited shows no error until this.
    // Rendered before focusing, so a screen reader reads the error with the field.
    flushSync(() => void form.validateField("label", "change"))
    document.getElementById(PROJECT_NAME_INPUT_ID)?.focus()
  }
  const latest = useRef(press)
  latest.current = press
  useEffect(() => {
    if (!held) return
    if (!armed) return setHeld(false)
    if (!loaded) return
    setHeld(false)
    // After the effect, so a name error can still be rendered synchronously before the field takes focus.
    queueMicrotask(() => latest.current())
  }, [held, armed, loaded])
  return { press, waiting }
}
