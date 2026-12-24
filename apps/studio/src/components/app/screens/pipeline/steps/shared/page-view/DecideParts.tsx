import { useState, type ReactNode } from "react"
import { MoreHorizontal } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { cn } from "@/lib/utils"

/** A key hint on a button (K, L, N…), for the page views of Extract and Sectioning. */
export function Kbd({ children, onPrimary = false, className }: { children: ReactNode; onPrimary?: boolean; className?: string }) {
  return (
    <kbd
      aria-hidden
      className={cn(
        "grid h-4 min-w-4 place-items-center rounded-[4px] border px-0.5 font-sans text-[10px] leading-none font-semibold",
        onPrimary ? "border-white/60 text-white/90" : "border-border text-muted-foreground",
        className,
      )}
    >
      {children}
    </kbd>
  )
}

export interface MoreMenuItem {
  label: string
  onClick: () => void
  disabled?: boolean
  /** Shown as the tooltip, e.g. why the item is disabled. */
  title?: string
  icon?: ReactNode
  /** A destructive item (Delete for good): red words. */
  danger?: boolean
}

/** The `…` menu of an item (a picture, a part): a short list of quiet actions. */
export function MoreMenu({
  items,
  size = "md",
  label,
  width = "w-52",
  open,
  onOpenChange,
  trigger,
}: {
  items: MoreMenuItem[]
  size?: "sm" | "md"
  label: string
  /** The menu's width class (Sectioning's longer items need more than 208 px). */
  width?: string
  open?: boolean
  onOpenChange?: (open: boolean) => void
  /** A trigger of its own (one element, gets the ref) in place of the `…` button. */
  trigger?: ReactNode
}) {
  const [ownOpen, setOwnOpen] = useState(false)
  const change = (next: boolean) => {
    setOwnOpen(next)
    onOpenChange?.(next)
  }
  if (items.length === 0) return null
  return (
    <Popover open={open ?? ownOpen} onOpenChange={change}>
      <PopoverTrigger asChild>
        {trigger ?? (
          <Button variant="quiet" size={size === "sm" ? "icon-xs" : "icon-compact"} aria-label={label} title={label}>
            <MoreHorizontal className="size-4!" aria-hidden />
          </Button>
        )}
      </PopoverTrigger>
      <PopoverContent align="end" sideOffset={6} className={cn(width, "p-1")}>
        {items.map((item) => (
          <Button
            key={item.label}
            variant="ghost"
            size="compact"
            disabled={item.disabled}
            title={item.title}
            onClick={() => {
              change(false)
              item.onClick()
            }}
            className={cn("w-full justify-start rounded-md px-2 font-medium active:not-disabled:scale-100", item.danger && "text-destructive hover:text-destructive")}
          >
            {item.icon}
            <span className="truncate">{item.label}</span>
          </Button>
        ))}
      </PopoverContent>
    </Popover>
  )
}
