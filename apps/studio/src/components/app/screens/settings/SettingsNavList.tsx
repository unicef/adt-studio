import { Link } from "@tanstack/react-router"
import { useLingui } from "@lingui/react/macro"
import { AttentionDot } from "@/components/updates"
import { usePreviewBuild } from "@/hooks/use-preview-build"
import { cn } from "@/lib/utils"
import { useSharingUpdate } from "@/hooks/use-sharing-update"
import { useNeedsTextProvider, useRejectedTextProvider } from "@/hooks/use-api-key"
import { SETTINGS_PATHS, visibleSettingsGroups, type SettingsSection } from "./nav"

interface SettingsNavListProps {
  activeKey: SettingsSection
  className?: string
}

export function SettingsNavList({ activeKey, className }: SettingsNavListProps) {
  const { i18n, t } = useLingui()
  const { needsAttention: previewNews } = usePreviewBuild()
  /** The tab that has something waiting says so, the same way the app sidebar's Settings does —
   *  otherwise the dot that brought the author here stops pointing anywhere once they arrive. */
  const pending: Partial<Record<SettingsSection, boolean>> = { publishing: useSharingUpdate() !== null }
  /** Same idea for the AI provider that runs the text steps: refused key, or none connected. */
  const rejected = useRejectedTextProvider() !== null
  const needsProvider = useNeedsTextProvider()
  const attention: Partial<Record<SettingsSection, "rejected" | "missing">> = {
    providers: rejected ? "rejected" : needsProvider ? "missing" : undefined,
  }

  return (
    <div className={cn("flex flex-col gap-5", className)}>
      {visibleSettingsGroups().map((group) => (
        <div key={group.key} className="flex flex-col gap-0.5">
          <div className="px-2.5 pb-1 text-[10.5px] font-semibold uppercase tracking-[0.09em] text-muted-foreground">
            {i18n._(group.label)}
          </div>
          {group.tabs.map((tab) => {
            const Icon = tab.icon
            const active = activeKey === tab.key
            return (
              <Link
                key={tab.key}
                to={SETTINGS_PATHS[tab.key]}
                className={cn(
                  "flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13.5px] font-medium transition-colors",
                  active
                    ? "bg-card font-semibold text-brand-700 ring-1 ring-border shadow-sm"
                    : "text-foreground hover:bg-black/5 dark:hover:bg-white/5",
                )}
              >
                <Icon className="size-[17px] shrink-0" />
                {/* The label keeps its full width; a status badge that no longer fits beside it
                    drops under the label instead of cutting it short (long labels in some locales). */}
                <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2.5 gap-y-1">
                  <span className="grow text-left">{i18n._(tab.label)}</span>
                  {tab.key === "versions" && previewNews && <AttentionDot />}
                  {attention[tab.key] === "missing" ? (
                    <span className="flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[10.5px] font-semibold text-amber-800 motion-safe:animate-in motion-safe:fade-in-0 motion-safe:zoom-in-95 motion-safe:duration-300 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-300">
                      <span aria-hidden className="size-1.5 rounded-full bg-amber-500" />
                      {t`Not connected`}
                    </span>
                  ) : attention[tab.key] === "rejected" ? (
                    <span className="flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-red-200 bg-red-50 px-1.5 py-0.5 text-[10.5px] font-semibold text-red-700 motion-safe:animate-in motion-safe:fade-in-0 motion-safe:zoom-in-95 motion-safe:duration-300 dark:border-red-900 dark:bg-red-950 dark:text-red-300">
                      <span aria-hidden className="size-1.5 rounded-full bg-red-500" />
                      {t`Key rejected`}
                    </span>
                  ) : pending[tab.key] ? (
                    <span className="flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-brand-200 bg-brand-50 px-1.5 py-0.5 text-[10.5px] font-semibold text-brand-700 motion-safe:animate-in motion-safe:fade-in-0 motion-safe:zoom-in-95 motion-safe:duration-300">
                      <span aria-hidden className="size-1.5 rounded-full bg-brand-600" />
                      {t`Update`}
                    </span>
                  ) : null}
                </span>
              </Link>
            )
          })}
        </div>
      ))}
    </div>
  )
}
