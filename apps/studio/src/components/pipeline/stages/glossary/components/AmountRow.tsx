import {
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentType,
  type KeyboardEvent,
  type SVGProps,
} from "react"
import { BookOpen, Check, Layers, Library } from "lucide-react"
import { msg } from "@lingui/core/macro"
import { i18n as linguiI18n } from "@lingui/core"
import type { MessageDescriptor } from "@lingui/core"
import { ACCENT_VAR, ACCENT_VAR_SOFT } from "@/components/pipeline/lib/accent-var"
import {
  FieldLabelIdContext,
  FOCUS_RING_CLASSES,
  radioGroupKeyTarget,
} from "@/components/ui/segmented-control"
import { cn } from "@/lib/utils"
import type { AmountKey } from "./GlossaryPreview"

export type AmountOption = {
  value: AmountKey
  label: MessageDescriptor
  description: MessageDescriptor
  Icon: ComponentType<SVGProps<SVGSVGElement> & { className?: string }>
}

export const AMOUNT_OPTIONS: AmountOption[] = [
  {
    value: "concise",
    label: msg`Concise`,
    description: msg`Only the most important words.`,
    Icon: BookOpen,
  },
  {
    value: "standard",
    label: msg`Standard`,
    description: msg`A balanced glossary for most books.`,
    Icon: Layers,
  },
  {
    value: "comprehensive",
    label: msg`Comprehensive`,
    description: msg`Every important idea and name.`,
    Icon: Library,
  },
]

export function AmountRow({
  option,
  checked,
  onSelect,
  describedBy,
}: {
  option: AmountOption
  checked: boolean
  onSelect: () => void
  /** Id of the text that says what the amount does. */
  describedBy?: string
}) {
  const Icon = option.Icon
  const ref = useRef<HTMLButtonElement>(null)
  const fieldLabelId = useContext(FieldLabelIdContext)
  // Roving tabindex fallback: when no card in the group is checked, the
  // first card is the group's single tab stop.
  const [isFallbackStop, setIsFallbackStop] = useState(false)

  useLayoutEffect(() => {
    const el = ref.current
    const group = el?.closest<HTMLElement>('[role="radiogroup"]')
    if (!el || !group) return
    // Name the caller's radiogroup after the surrounding field label.
    if (
      fieldLabelId &&
      !group.hasAttribute("aria-labelledby") &&
      !group.hasAttribute("aria-label")
    ) {
      group.setAttribute("aria-labelledby", fieldLabelId)
    }
    const radios = groupRadios(group)
    const fallback =
      !checked &&
      radios[0] === el &&
      !radios.some((r) => r.getAttribute("aria-checked") === "true")
    setIsFallbackStop((prev) => (prev === fallback ? prev : fallback))
  })

  const handleKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    const group = e.currentTarget.closest<HTMLElement>('[role="radiogroup"]')
    if (!group) return
    const radios = groupRadios(group)
    const current = radios.indexOf(e.currentTarget)
    if (current < 0) return
    const target = radioGroupKeyTarget(
      e.key,
      current,
      radios.map((r) => r.disabled),
    )
    if (target === null) return
    e.preventDefault()
    const next = radios[target]
    if (!next || next === e.currentTarget) return
    // Arrows move focus AND select (APG radio group).
    next.focus()
    next.click()
  }

  return (
    <button
      ref={ref}
      type="button"
      role="radio"
      aria-checked={checked}
      aria-describedby={describedBy}
      data-option={option.value}
      tabIndex={checked || isFallbackStop ? 0 : -1}
      onClick={() => {
        // Don't re-save a value that is already selected.
        if (checked) return
        onSelect()
      }}
      onKeyDown={handleKeyDown}
      style={
        checked
          ? { borderColor: ACCENT_VAR, background: ACCENT_VAR_SOFT }
          : undefined
      }
      className={cn(
        "flex w-full cursor-pointer items-start gap-3 rounded-lg border px-3.5 py-3 text-left",
        "transition-[color,background-color,border-color,scale] duration-100 ease-out active:scale-[0.98] motion-reduce:active:scale-100",
        FOCUS_RING_CLASSES,
        checked
          ? ""
          : "border-[#e5e5e5] bg-white hover:border-[#d4d4d4] hover:bg-muted/60 dark:border-border dark:bg-card dark:hover:border-border dark:hover:bg-muted/60",
      )}
    >
      <span
        className={cn(
          "flex h-8 w-8 shrink-0 items-center justify-center rounded-md transition-colors",
          checked ? "text-white" : "bg-[#f5f5f5] text-[#737373] dark:bg-muted dark:text-muted-foreground",
        )}
        style={checked ? { background: ACCENT_VAR } : undefined}
        aria-hidden
      >
        <Icon className="h-4 w-4" strokeWidth={2} />
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span
          className={cn(
            "text-[13.5px] font-semibold leading-tight",
            checked ? "" : "text-[#0a0a0a] dark:text-foreground",
          )}
          style={checked ? { color: `var(--accent-ink, ${ACCENT_VAR})` } : undefined}
        >
          {linguiI18n._(option.label)}
        </span>
        <p className={cn("text-[12px] leading-snug dark:text-muted-foreground", checked ? "text-[#525252]" : "text-[#737373]")}>
          {linguiI18n._(option.description)}
        </p>
      </div>
      <span
        className={cn(
          "ml-2 mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border transition-colors",
          checked ? "text-white" : "border-[#d4d4d4] bg-white dark:border-border dark:bg-background",
        )}
        style={
          checked
            ? { background: ACCENT_VAR, borderColor: ACCENT_VAR }
            : undefined
        }
        aria-hidden
      >
        {checked && <Check className="h-3 w-3" strokeWidth={2.5} />}
      </span>
    </button>
  )
}

function groupRadios(group: HTMLElement): HTMLButtonElement[] {
  return Array.from(
    group.querySelectorAll<HTMLButtonElement>('button[role="radio"]'),
  )
}
