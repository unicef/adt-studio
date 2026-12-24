import type { ReactNode, Ref } from "react"
import { useNavigate } from "@tanstack/react-router"
import { Trans, useLingui } from "@lingui/react/macro"
import { Ellipsis, ExternalLink, Link2Off, Send, Settings, SlidersHorizontal } from "lucide-react"
import { ActionMenu, type ActionMenuEntry } from "@/components/ui/action-menu"
import { Button } from "@/components/ui/button"
import { onTabListKeyDown, tabId, tabPanelId } from "@/components/app/screens/pipeline/shared/SegmentedTabs"
import type { DashLink } from "@/components/pipeline/stages/publish/dashboard/dashboard-data"
import { cn } from "@/lib/utils"
import { FOCUS, QUIET } from "./link/parts"
import { SHARING_TABS, type SharingTab } from "./sharingStage"

export const SHARING_TABS_ID = "sharing"

/** The screen's one row: its name and, once there is a link, its state, the tabs and the link's settings. */
export function SharingHeader({ children }: { children?: ReactNode }) {
  return (
    <header className="flex h-[66px] shrink-0 items-center gap-4 border-b px-6">
      <h2 data-screen-title="" tabIndex={-1} className={cn("rounded text-[21px] font-semibold tracking-tight text-foreground", FOCUS)}>
        <Trans>Sharing</Trans>
      </h2>
      {children}
    </header>
  )
}

export function StatePill({ access }: { access: DashLink["access"] }) {
  const state = access === "open" ? "live" : access
  return (
    <span
      data-testid="sharing-state"
      className={cn(
        "-ml-1 flex h-7 shrink-0 items-center gap-2 rounded-full px-3 text-[13px] font-semibold",
        state === "live"
          ? "bg-emerald-50 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300"
          : state === "ended"
            ? "bg-amber-50 text-amber-900 dark:bg-amber-500/15 dark:text-amber-200"
            : "bg-muted text-foreground/75",
      )}
    >
      <span aria-hidden className={cn("size-2 rounded-full", state === "live" ? "bg-emerald-600 dark:bg-emerald-400" : state === "ended" ? "bg-amber-500" : "bg-muted-foreground")} />
      {state === "live" ? <Trans>Live</Trans> : state === "ended" ? <Trans>Ended</Trans> : <Trans>Stopped</Trans>}
    </span>
  )
}

export function SharingTabs({ tab, onTab, counts }: { tab: SharingTab; onTab: (tab: SharingTab) => void; counts: Partial<Record<SharingTab, number>> }) {
  const { t } = useLingui()
  const words: Record<SharingTab, ReactNode> = { link: <Trans>Link</Trans>, comments: <Trans>Comments</Trans>, readers: <Trans>Readers</Trans> }
  const count = (of: SharingTab) => counts[of] ?? 0
  const names: Record<SharingTab, string | undefined> = {
    link: undefined,
    comments: count("comments") > 0 ? t`Comments, ${count("comments")} waiting on you` : undefined,
    readers: undefined,
  }
  return (
    <div role="tablist" aria-label={t`Sharing`} onKeyDown={(event) => onTabListKeyDown(event, SHARING_TABS, tab, onTab)} className="flex h-9 min-w-0 items-center gap-0.5 rounded-xl bg-muted p-[3px]">
      {SHARING_TABS.map((id) => {
        const on = id === tab
        return (
          <button
            key={id}
            type="button"
            role="tab"
            id={tabId(SHARING_TABS_ID, id)}
            aria-controls={tabPanelId(SHARING_TABS_ID, id)}
            aria-selected={on}
            aria-label={names[id]}
            tabIndex={on ? 0 : -1}
            onClick={() => onTab(id)}
            className={cn(
              "flex h-full min-w-0 items-center gap-1.5 rounded-[9px] px-3.5 text-[13.5px] whitespace-nowrap transition-colors duration-150 motion-reduce:transition-none",
              FOCUS,
              on ? "bg-background font-semibold text-foreground shadow-sm ring-1 ring-foreground/10 dark:bg-white/15" : "text-foreground/70 hover:text-foreground",
            )}
          >
            {words[id]}
            {id !== "link" && counts[id] !== undefined && <span className="font-normal text-muted-foreground tabular-nums">{counts[id]}</span>}
          </button>
        )
      })}
    </div>
  )
}

/** What the link can do from any tab. Only what works in the state it is in. */
export function LinkActions({ ref, link, onSettings, onStop }: { ref?: Ref<HTMLDivElement>; link: DashLink; onSettings: () => void; onStop: () => void }) {
  const { t } = useLingui()
  const navigate = useNavigate()
  const open = link.access === "open"
  const busy = link.isUpdating || !link.workerReachable
  const items: ActionMenuEntry[] = [
    { icon: Send, label: t`Send a fresh copy`, onClick: link.update, hidden: !open, disabled: busy },
    { icon: ExternalLink, label: t`Open the link`, onClick: () => window.open(link.url, "_blank", "noreferrer"), hidden: !open || link.url === "" },
    { separator: true },
    { icon: Settings, label: t`Sharing settings for all books`, onClick: () => void navigate({ to: "/settings/publishing" }) },
    { separator: true },
    { icon: Link2Off, label: t`Stop sharing…`, onClick: onStop, hidden: !open, disabled: busy, danger: true },
  ]
  return (
    <div ref={ref} className="ml-auto flex shrink-0 items-center gap-1">
      {open && (
        <Button variant="ghost" size="sm" className={cn(QUIET, "h-9 text-[13.5px]")} onClick={onSettings}>
          <SlidersHorizontal aria-hidden />
          <Trans>Link settings</Trans>
        </Button>
      )}
      <ActionMenu
        trigger={<Ellipsis aria-hidden className="size-[18px]" />}
        triggerAriaLabel={t`More about this link`}
        triggerClassName={cn("grid size-9 place-items-center rounded-lg text-foreground hover:bg-muted data-[state=open]:bg-muted", FOCUS)}
        menuClassName="min-w-56 rounded-xl p-1 text-[13.5px] [&_[role=menuitem]]:rounded-lg [&_[role=menuitem]]:py-2"
        items={items}
      />
    </div>
  )
}
