import { useId, type ReactNode } from "react"
import { BrandedSwitch } from "@/components/ui/branded-switch"
import { Switch } from "@/components/ui/switch"
import { cn } from "@/lib/utils"
import { SettingsRow } from "@/components/app/screens/pipeline/settings/StepSettingsDialog/SettingsRow"
import { useSettingsDialog } from "@/components/app/screens/pipeline/settings/StepSettingsDialog/dialogContext"
import { guideTextId, type Guide } from "../guides/guide"
import { useSettingGuide } from "../guides/SettingGuide"
import { useWasWords, WasChip } from "./WasChip"

interface ToggleCardProps {
  title: ReactNode
  description: ReactNode
  checked: boolean
  onCheckedChange: (next: boolean) => void
  disabled?: boolean
  className?: string
  /** The guide beside the setting; it has one thing to say, whether the switch is on or off. */
  guide: Guide<"on">
  /** In Settings: it has an unsaved change. */
  changed?: boolean
}

/** An on/off setting: a card on the start page, a row of its own box in the step's Settings window. */
export function ToggleCard(props: ToggleCardProps) {
  if (!useSettingsDialog()) return <StartPageToggle {...props} />
  return (
    <div className="rounded-xl border">
      <ToggleRow {...props} />
    </div>
  )
}

export function ToggleRow({ title, description, checked, onCheckedChange, disabled, changed }: Omit<ToggleCardProps, "guide" | "className">) {
  const words = useWasWords()
  return (
    <SettingsRow
      label={
        <>
          {title}
          <WasChip>{changed ? words.changed : null}</WasChip>
        </>
      }
      help={description}
      control={(ids) => <Switch id={ids.controlId} checked={checked} onCheckedChange={onCheckedChange} disabled={disabled} aria-describedby={ids.helpId} />}
    />
  )
}

function StartPageToggle({
  title,
  description,
  checked,
  onCheckedChange,
  disabled = false,
  className,
  guide,
}: ToggleCardProps) {
  const id = useId()
  const titleId = `${id}-title`
  const subtitleId = `${id}-subtitle`
  const { props, marks } = useSettingGuide({ guide, value: "on", padded: true })

  const toggle = () => {
    if (disabled) return
    onCheckedChange(!checked)
  }

  return (
    <div
      {...props}
      data-settings-card=""
      role="switch"
      id={id}
      aria-checked={checked}
      aria-disabled={disabled}
      aria-labelledby={titleId}
      aria-describedby={`${subtitleId} ${guideTextId(guide, "on")}`}
      tabIndex={disabled ? -1 : 0}
      onClick={toggle}
      onKeyDown={(e) => {
        if (disabled) return
        if (e.key === " " || e.key === "Enter") {
          e.preventDefault()
          toggle()
        }
      }}
      className={cn(
        "group relative flex w-full select-none items-center justify-center gap-2.5 rounded-lg border px-4 py-3 shadow-sm",
        "transition-[color,background-color,border-color,scale] duration-100 ease-out",
        "bg-card border-border",
        "outline-none",
        disabled
          ? "cursor-not-allowed opacity-60"
          : "cursor-pointer hover:bg-muted/60 hover:border-input active:scale-[0.98] motion-reduce:active:scale-100",
        className,
      )}
    >
      {marks}
      {/* On the highlight's edge: the card's own ring would be under the highlight. */}
      <span aria-hidden className="pointer-events-none absolute -inset-x-2.5 inset-y-2.5 rounded-[10px] ring-[color:var(--ring)] ring-inset group-focus-visible:ring-2" />
      <div className="relative flex min-w-0 flex-1 flex-col items-start justify-center gap-0.5">
        <p
          id={titleId}
          data-guide-label=""
          className="select-none text-sm font-semibold leading-5 text-foreground"
        >
          {title}
        </p>
        <p
          id={subtitleId}
          className="w-full select-none text-xs font-normal leading-4 text-muted-foreground"
        >
          {description}
        </p>
      </div>
      <span className="relative flex shrink-0">
        <BrandedSwitch checked={checked} decorative disabled={disabled} />
      </span>
    </div>
  )
}
