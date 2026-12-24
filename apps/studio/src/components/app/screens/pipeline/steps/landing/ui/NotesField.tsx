import { useId, useState, type ReactNode } from "react"
import { Sparkles } from "lucide-react"
import { Trans, useLingui } from "@lingui/react/macro"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import { SettingsField } from "./SettingsCard"

/** "Notes for the AI" with its text box in place, for the Settings window (the start page's column opens it in a window). */
export function NotesField({
  value,
  onChange,
  compose,
  canAutoFill,
  placeholder,
  hint,
  was,
}: {
  value: string
  onChange: (value: string) => void
  compose: () => string
  canAutoFill: boolean
  placeholder: string
  hint?: ReactNode
  was?: string | null
}) {
  const { t } = useLingui()
  const id = useId()
  /** What Auto-fill wrote over, until the text is changed by hand. */
  const [before, setBefore] = useState<string | null>(null)

  const autoFill = () => {
    const composed = compose()
    if (!composed || composed === value) return
    setBefore(value.trim() ? value : null)
    onChange(composed)
  }

  return (
    <SettingsField
      label={<Trans>Notes for the AI (optional)</Trans>}
      htmlFor={id}
      was={was}
      hint={hint}
      labelAction={
        <span className="ml-auto flex items-center gap-1">
          {before !== null && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-7 px-2 text-[13px]"
              onClick={() => {
                onChange(before)
                setBefore(null)
              }}
            >
              <Trans>Undo</Trans>
            </Button>
          )}
          <Button type="button" variant="ghost" size="sm" disabled={!canAutoFill} onClick={autoFill} title={t`Auto-fill from book context`} className="h-7 gap-1.5 px-2 text-[13px] font-medium text-muted-foreground hover:text-foreground">
            <Sparkles aria-hidden className="size-3.5" />
            <Trans>Auto-fill</Trans>
          </Button>
        </span>
      }
    >
      <Textarea
        id={id}
        value={value}
        onChange={(event) => {
          setBefore(null)
          onChange(event.target.value)
        }}
        rows={3}
        placeholder={placeholder}
        className="min-h-21 rounded-xl bg-background px-3.5 py-3 text-[14px] leading-5 md:text-[14px]"
      />
    </SettingsField>
  )
}
