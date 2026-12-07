import { useId, type ReactNode } from "react"
import { useLingui } from "@lingui/react"
import { msg } from "@lingui/core/macro"
import { Trans } from "@lingui/react/macro"
import { cn } from "@/lib/utils"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { PROJECT_NAME_INPUT_ID } from "./projectLabelSchema"

function firstFieldErrorMessage(errors: readonly unknown[]): string {
  if (errors.length === 0) return ""
  const raw = errors[0]
  const withMessage = raw as { message?: string } | undefined
  return String(
    withMessage?.message ?? raw,
  )
}

export interface ProjectNameFieldProps {
  value: string
  onChange: (value: string) => void
  onBlur: () => void
  errors: readonly unknown[]
  /** Replaces the default hint under the field (the guided flow words it for a first-time user). */
  hint?: ReactNode
  /** Replaces the "Project Name" label (the guided flow calls it the book's name). */
  label?: ReactNode
  /** Enter in the field (the guided flow sets the book up). */
  onEnter?: () => void
  /** The book exists: the name stays on view as plain text, no longer editable (out of the tab order, without the hint). */
  readOnly?: boolean
}

export function ProjectNameField({
  value,
  onChange,
  onBlur,
  errors,
  hint,
  label,
  onEnter,
  readOnly = false,
}: ProjectNameFieldProps) {
  const { i18n } = useLingui()
  const inputId = PROJECT_NAME_INPUT_ID
  const hintId = useId()
  const errorId = useId()
  const hasError = errors.length > 0
  const errorMessage = firstFieldErrorMessage(errors)

  return (
    <div className={cn("flex flex-col", readOnly ? "gap-0.5" : "gap-2")}>
      <Label
        htmlFor={inputId}
        className={cn("text-sm font-medium text-foreground", !readOnly && "cursor-pointer")}
      >
        {label ?? <Trans>Project Name</Trans>} {!readOnly && <span className="text-destructive">*</span>}
      </Label>
      <Input
        id={inputId}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onBlur={onBlur}
        onKeyDown={(e) => {
          if (e.key !== "Enter" || !onEnter || e.nativeEvent.isComposing) return
          e.preventDefault()
          onEnter()
        }}
        placeholder={i18n._(msg`my-book-slug`)}
        readOnly={readOnly}
        tabIndex={readOnly ? -1 : undefined}
        className={cn(
          "transition-[background-color,border-color,padding,box-shadow] duration-300 ease-out motion-reduce:transition-none",
          hasError && "border-destructive",
          readOnly && "h-auto cursor-default border-transparent bg-transparent px-0 py-0 text-[17px] font-semibold shadow-none focus-visible:ring-0",
        )}
        aria-invalid={hasError}
        aria-describedby={readOnly ? undefined : hasError ? errorId : hintId}
      />
      <div className={cn("grid grid-cols-1", readOnly && "hidden")}>
        <p
          id={hintId}
          aria-hidden={hasError}
          className={cn(
            "col-start-1 row-start-1 text-xs leading-relaxed text-muted-foreground transition-opacity duration-300 ease-out",
            hasError ? "pointer-events-none opacity-0" : "opacity-100",
          )}
        >
          {hint ?? <Trans>A unique identifier used as the book folder name.</Trans>}
        </p>
        <p
          id={errorId}
          role={hasError ? "alert" : undefined}
          aria-hidden={!hasError}
          className={cn(
            "col-start-1 row-start-1 text-xs leading-relaxed text-destructive transition-opacity duration-300 ease-out",
            hasError ? "opacity-100" : "pointer-events-none opacity-0",
          )}
        >
          {errorMessage || "\u00a0"}
        </p>
      </div>
    </div>
  )
}
