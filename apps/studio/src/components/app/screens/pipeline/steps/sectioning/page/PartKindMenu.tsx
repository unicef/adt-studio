import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react"
import { useLingui } from "@lingui/react/macro"
import { Check, EyeOff, Search } from "lucide-react"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { cn } from "@/lib/utils"
import { PART_KIND_GROUPS, getPartKindLabel, getPartKindLine } from "@/lib/section-constants"

/** A 28 × 20 sketch of a kind's layout, so the menu can be read without the words. */
export function KindSketch({ kind, className }: { kind: string; className?: string }) {
  const line = "h-[2px] rounded-full bg-current opacity-60"
  const pic = "rounded-[2px] bg-current opacity-35"
  const body = (() => {
    if (kind.startsWith("activity_"))
      return (
        <span className="flex w-full flex-col gap-[3px]">
          {[0, 1, 2].map((row) => (
            <span key={row} className="flex items-center gap-[3px]">
              <span className="size-[4px] rounded-[1px] border border-current opacity-70" />
              <span className={cn(line, "flex-1")} />
            </span>
          ))}
        </span>
      )
    switch (kind) {
      case "text_and_single_image":
        return (
          <span className="flex w-full gap-[3px]">
            <span className={cn(pic, "w-[9px]")} />
            <span className="flex flex-1 flex-col justify-center gap-[3px]">
              <span className={line} />
              <span className={line} />
              <span className={cn(line, "w-2/3")} />
            </span>
          </span>
        )
      case "text_and_images":
        return (
          <span className="flex w-full flex-col gap-[2px]">
            <span className="flex h-[6px] gap-[2px]">
              <span className={cn(pic, "flex-1")} />
              <span className={cn(pic, "flex-1")} />
            </span>
            <span className={line} />
            <span className={cn(line, "w-2/3")} />
          </span>
        )
      case "images_only":
      case "front_cover":
      case "back_cover":
        return <span className={cn(pic, "size-full", kind !== "images_only" && "opacity-50")} />
      case "boxed_text":
        return (
          <span className="flex size-full flex-col justify-center gap-[3px] rounded-[2px] border border-current px-[3px] opacity-80">
            <span className={line} />
            <span className={cn(line, "w-2/3")} />
          </span>
        )
      case "separator":
        return (
          <span className="flex w-full flex-col items-center gap-[3px]">
            <span className="h-[3px] w-3/4 rounded-full bg-current opacity-80" />
            <span className={cn(line, "w-1/2")} />
          </span>
        )
      case "table_of_contents":
        return (
          <span className="flex w-full flex-col gap-[3px]">
            {[0, 1, 2].map((row) => (
              <span key={row} className="flex items-center gap-[2px]">
                <span className={cn(line, "w-1/2")} />
                <span className="flex-1 border-b border-dotted border-current opacity-50" />
                <span className="size-[2px] bg-current opacity-60" />
              </span>
            ))}
          </span>
        )
      case "other":
        return <span className="m-auto text-[10px] leading-none font-bold opacity-70">?</span>
      default:
        return (
          <span className="flex w-full flex-col gap-[3px]">
            <span className={line} />
            <span className={line} />
            <span className={cn(line, "w-3/4")} />
          </span>
        )
    }
  })()
  return (
    <span aria-hidden className={cn("flex h-5 w-7 shrink-0 items-center rounded-[4px] border bg-card p-[3px] text-muted-foreground", className)}>
      {body}
    </span>
  )
}

/**
 * The kind menu (design §1.2): a popover list instead of the flat select — three groups, a sketch, the friendly
 * name and one line per kind; kinds the book leaves out carry a dashed "Left out" chip; disabled kinds are not listed.
 * Type to filter, ↑ ↓ to move, Enter to pick. The technical name is in each row's tooltip.
 */
export function PartKindMenu({
  value,
  onPick,
  prunedKinds,
  disabledKinds,
  open,
  onOpenChange,
  children,
  align = "start",
  side,
}: {
  value: string
  onPick: (kind: string) => void
  prunedKinds: ReadonlySet<string>
  disabledKinds: ReadonlySet<string>
  open?: boolean
  onOpenChange?: (open: boolean) => void
  /** The trigger (rendered as the popover's anchor). */
  children: ReactNode
  align?: "start" | "end" | "center"
  side?: "top" | "bottom" | "left" | "right"
}) {
  const { t, i18n } = useLingui()
  const [query, setQuery] = useState("")
  const [inner, setInner] = useState(false)
  const shown = open ?? inner
  const listRef = useRef<HTMLDivElement>(null)
  const setOpen = (next: boolean) => {
    if (!next) setQuery("")
    setInner(next)
    onOpenChange?.(next)
  }
  const groups = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase()
    return PART_KIND_GROUPS.map((group) => ({
      id: group.id,
      label: i18n._(group.label),
      kinds: group.kinds.filter((kind) => {
        if (disabledKinds.has(kind) && kind !== value) return false
        if (!needle) return true
        return `${getPartKindLabel(kind)} ${getPartKindLine(kind) ?? ""} ${kind}`.toLocaleLowerCase().includes(needle)
      }),
    })).filter((group) => group.kinds.length > 0)
    // i18n.locale: the labels are read through i18n._ and change with it.
  }, [query, disabledKinds, value, i18n.locale])

  // The current kind is in view when the menu opens (SF19), marked with its tick and "Now".
  useEffect(() => {
    if (!shown) return
    const frame = requestAnimationFrame(() => listRef.current?.querySelector<HTMLElement>("[aria-selected='true']")?.scrollIntoView({ block: "nearest" }))
    return () => cancelAnimationFrame(frame)
  }, [shown])

  const move = (event: KeyboardEvent<HTMLElement>) => {
    const options = [...(listRef.current?.querySelectorAll<HTMLButtonElement>("[data-kind-option]") ?? [])]
    if (options.length === 0) return
    const at = options.indexOf(document.activeElement as HTMLButtonElement)
    if (event.key === "ArrowDown") {
      event.preventDefault()
      options[Math.min(options.length - 1, at + 1)]?.focus()
    } else if (event.key === "ArrowUp") {
      event.preventDefault()
      if (at <= 0) listRef.current?.closest("[data-kind-menu]")?.querySelector<HTMLInputElement>("input")?.focus()
      else options[at - 1]?.focus()
    } else if (event.key === "Enter" && at < 0) {
      event.preventDefault()
      options[0]?.click()
    }
  }

  return (
    <Popover open={shown} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      {/* Beside or below its button, never over the page header; no enter animation under reduced motion (SF19). */}
      <PopoverContent
        align={align}
        side={side}
        sideOffset={6}
        collisionPadding={{ top: 96, bottom: 12, left: 12, right: 12 }}
        className="flex max-h-[min(420px,var(--radix-popover-content-available-height),70vh)] w-[320px] flex-col overflow-hidden p-0"
        data-kind-menu=""
        onKeyDown={move}
      >
        <label className="flex h-10 shrink-0 items-center gap-2 border-b px-3">
          <Search className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
          <input
            autoFocus
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t`Find a kind`}
            aria-label={t`Find a kind`}
            className="h-full min-w-0 flex-1 bg-transparent text-[12.5px] outline-none placeholder:text-muted-foreground"
          />
        </label>
        <div ref={listRef} role="listbox" aria-label={t`Kinds of part`} className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-1 [scrollbar-width:thin]">
          {groups.length === 0 && <p className="px-3 py-4 text-[12px] text-muted-foreground">{t`No kind matches.`}</p>}
          {groups.map((group) => {
            const anyOut = group.kinds.some((kind) => prunedKinds.has(kind))
            return (
              <div key={group.id} role="group" aria-label={group.label} className="pb-1">
                <p className="px-2 pt-2 pb-1 text-[10.5px] font-semibold tracking-[0.08em] text-muted-foreground uppercase">{group.label}</p>
                {group.kinds.map((kind) => {
                  const on = kind === value
                  const lineText = getPartKindLine(kind)
                  return (
                    <button
                      key={kind}
                      type="button"
                      role="option"
                      aria-selected={on}
                      data-kind-option={kind}
                      title={t`Technical name: ${kind}`}
                      onClick={() => {
                        setOpen(false)
                        if (!on) onPick(kind)
                      }}
                      className={cn(
                        "flex w-full items-start gap-2.5 rounded-md px-2 py-1.5 text-left outline-none transition-colors duration-150 hover:bg-muted focus-visible:bg-muted",
                        on && "bg-[color-mix(in_srgb,var(--chrome-hex)_10%,transparent)]",
                      )}
                    >
                      <KindSketch kind={kind} className="mt-0.5" />
                      <span className="min-w-0 flex-1 leading-4">
                        <span className="flex items-center gap-1.5">
                          <b className="text-[12.5px] font-semibold">{getPartKindLabel(kind)}</b>
                          {on && <span className="shrink-0 rounded-full bg-[color-mix(in_srgb,var(--chrome-hex)_16%,transparent)] px-1.5 text-[10px] font-semibold text-[var(--chrome-hex)]">{t`Now`}</span>}
                          {prunedKinds.has(kind) && (
                            <span className="inline-flex h-4 shrink-0 items-center gap-0.5 rounded-full border border-dashed border-zinc-400 px-1 text-[10px] font-semibold text-muted-foreground dark:border-zinc-500">
                              <EyeOff className="size-2.5" aria-hidden />
                              {t`Left out`}
                            </span>
                          )}
                        </span>
                        {lineText && <small className="block text-[11.5px] text-muted-foreground">{lineText}</small>}
                      </span>
                      {on && <Check className="mt-0.5 size-3.5 shrink-0 text-[var(--chrome-hex)]" aria-hidden />}
                    </button>
                  )
                })}
                {anyOut && <p className="px-2 pt-1 text-[11px] leading-4 text-muted-foreground">{t`Left-out kinds can be changed in Book settings › Sectioning.`}</p>}
              </div>
            )
          })}
        </div>
      </PopoverContent>
    </Popover>
  )
}
