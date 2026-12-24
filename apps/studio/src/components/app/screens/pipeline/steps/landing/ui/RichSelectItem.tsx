import type { ComponentType, ReactNode, SVGProps } from "react"
import * as SelectPrimitive from "@radix-ui/react-select"
import { Check } from "lucide-react"

export type RichSelectIcon = ComponentType<SVGProps<SVGSVGElement> & { className?: string }>

export function RichSelectItem({
  value,
  Icon,
  label,
  description,
  disabled,
  describedBy,
}: {
  value: string
  Icon: RichSelectIcon
  label: ReactNode
  description: ReactNode
  disabled?: boolean
  /** Id of the text that says what the option does. */
  describedBy?: string
}) {
  return (
    <SelectPrimitive.Item
      value={value}
      disabled={disabled}
      data-option={value}
      aria-describedby={describedBy}
      className="relative flex w-full cursor-default select-none items-start rounded-sm py-2 pr-3 pl-8 outline-none transition-colors duration-150 focus:bg-accent data-[disabled]:pointer-events-none data-[disabled]:opacity-50"
    >
      <span className="absolute top-2.5 left-2 flex size-3.5 items-center justify-center">
        <SelectPrimitive.ItemIndicator>
          <Check className="size-4 text-[var(--accent-color)]" />
        </SelectPrimitive.ItemIndicator>
      </span>
      <Icon className="mt-0.5 mr-2.5 size-4 shrink-0 text-muted-foreground" strokeWidth={1.75} aria-hidden />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <SelectPrimitive.ItemText asChild>
          <span className="text-sm leading-tight font-medium text-foreground">{label}</span>
        </SelectPrimitive.ItemText>
        <span className="text-[12px] leading-snug text-muted-foreground">{description}</span>
      </span>
    </SelectPrimitive.Item>
  )
}
