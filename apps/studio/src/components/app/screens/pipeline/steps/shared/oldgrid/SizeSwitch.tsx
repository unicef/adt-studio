import { useLingui } from "@lingui/react/macro"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { cardSizeStore, type CardSize } from "./cardSize"

/** The S / M / L page-card size of Old grid+ (remembered across books). */
export function SizeSwitch() {
  const { t } = useLingui()
  const [size, setSize] = cardSizeStore.use()
  const options: { value: CardSize; label: string; name: string }[] = [
    { value: "s", label: "S", name: t`Small pages` },
    { value: "m", label: "M", name: t`Medium pages` },
    { value: "l", label: "L", name: t`Large pages` },
  ]
  return (
    <ToggleGroup
      type="single"
      variant="chip"
      size="xs"
      value={size}
      onValueChange={(next) => next && setSize(next as CardSize)}
      aria-label={t`Card size`}
      className="h-9 shrink-0 gap-0.5 rounded-[10px] border bg-card p-[3px]"
    >
      {options.map((option) => (
        <ToggleGroupItem
          key={option.value}
          value={option.value}
          aria-label={option.name}
          title={option.name}
          className="w-8 px-0 font-mono text-[11.5px] font-semibold data-[state=on]:bg-foreground data-[state=on]:text-background data-[state=on]:not-focus-visible:ring-0"
        >
          {option.label}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  )
}
