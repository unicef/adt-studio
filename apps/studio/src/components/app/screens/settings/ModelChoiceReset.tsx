import { useLingui } from "@lingui/react/macro"
import { RotateCcw } from "lucide-react"
import type { SettingsChoicePath } from "@adt/types"
import { Button } from "@/components/ui/button"
import { isChosen, useModelChoices } from "./modelChoices"

/** Shown only while one of `fields` holds the user's choice. Reset removes the
 * choice and the shipped default applies again, including after updates.
 * `description`, when given, names exactly what is reset (one task field).
 * `removesOnly` marks a choice with no shipped default to return to. */
export function ModelChoiceReset({ fields, label, description, removesOnly, disabled }: { fields: SettingsChoicePath[]; label: string; description?: string; removesOnly?: boolean; disabled?: boolean }) {
  const { t } = useLingui()
  const { choices, isResetting, reset } = useModelChoices({ removesOnly })
  if (!fields.some((field) => isChosen(choices, field))) return null
  const text = description ?? t`Use the shipped default for ${label}`
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      className="size-9 shrink-0 text-muted-foreground"
      aria-label={text}
      title={text}
      disabled={disabled || isResetting}
      onClick={() => reset(fields)}
    >
      <RotateCcw className="size-4" />
    </Button>
  )
}
