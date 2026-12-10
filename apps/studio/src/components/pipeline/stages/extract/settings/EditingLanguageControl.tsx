import { useLingui } from "@lingui/react/macro"
import { LanguagePicker } from "@/components/LanguagePicker"
import { cn } from "@/lib/utils"

/**
 * The language picker as a settings-row control (240 wide, the kit's 36px field).
 * The row names it, so the picker's own label is kept only for screen readers. When no
 * language is set and the field is not in use, it reads "Same as the book".
 */
export function EditingLanguageControl({
  value,
  onChange,
  label,
}: {
  value: string
  onChange: (code: string) => void
  /** Accessible name of the field (the row's label). */
  label: string
}) {
  const { t } = useLingui()
  const empty = !value.trim()
  return (
    <div
      className={cn(
        "group/lang relative w-60 text-left",
        // The picker's label only names the field; keep it out of the layout.
        "[&_label]:sr-only [&>div>div:first-child]:mb-0",
        // Kit field look: 36px tall, 8px corners, 14px text.
        "[&_input]:h-9 [&_input]:rounded-lg [&_input]:text-[14px] md:[&_input]:text-[14px]",
        empty && "[&_input:not(:focus)::placeholder]:text-transparent",
      )}
    >
      <LanguagePicker selected={value} onSelect={onChange} label={label} />
      {empty && (
        <span
          aria-hidden
          className="pointer-events-none absolute top-0 left-8 flex h-9 items-center text-[14px] text-foreground group-has-[input:focus]/lang:hidden"
        >
          {t`Same as the book`}
        </span>
      )}
    </div>
  )
}
