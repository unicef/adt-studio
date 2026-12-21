import { useLingui } from "@lingui/react/macro"
import { useDirtyTabsForStage } from "@/hooks/use-settings-dirty-tabs"
import { cn } from "@/lib/utils"
import { BOOK_SETTINGS_SECTIONS } from "./nav"

export interface BookSettingsNavListProps {
  section: string
  onSelect: (section: string) => void
}

export function BookSettingsNavList({ section, onSelect }: BookSettingsNavListProps) {
  const { t, i18n } = useLingui()
  const dirtyBook = useDirtyTabsForStage("book")

  return (
    <nav aria-label={t`Book settings`} className="flex flex-col gap-0.5">
      {BOOK_SETTINGS_SECTIONS.map((entry) => {
        const Icon = entry.icon
        const active = entry.key === section
        const label = i18n._(entry.label)
        const dirty = dirtyBook.has(entry.key)
        return (
          <button
            key={entry.key}
            type="button"
            onClick={() => onSelect(entry.key)}
            aria-current={active ? "true" : undefined}
            aria-label={dirty ? t`${label} (unsaved changes)` : undefined}
            className={cn(
              "flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[13px] font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
              active ? "bg-card text-brand-700 shadow-sm ring-1 ring-border" : "text-foreground hover:bg-black/5 dark:hover:bg-white/5",
            )}
          >
            <Icon aria-hidden className="size-4 shrink-0" />
            <span className="min-w-0 flex-1 truncate">{label}</span>
            {dirty && <span aria-hidden className={cn("size-1.5 shrink-0 rounded-full", active ? "bg-brand-600" : "bg-amber-500")} />}
          </button>
        )
      })}
    </nav>
  )
}
