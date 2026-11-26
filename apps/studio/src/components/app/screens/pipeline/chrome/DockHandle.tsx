import { useLingui } from "@lingui/react/macro"
import { cn } from "@/lib/utils"

export interface DockHandleProps {
  onShow: () => void
  visible?: boolean
}

export function DockHandle({ onShow, visible = true }: DockHandleProps) {
  const { t } = useLingui()

  return (
    <button
      type="button"
      onClick={onShow}
      inert={!visible}
      aria-hidden={!visible}
      title={t`Show the dock`}
      aria-label={t`Show the dock`}
      style={{ viewTransitionName: "step-dock-handle" }}
      className={cn(
        "group fixed bottom-0 left-[var(--dock-center,50%)] z-30 flex -translate-x-1/2 [html[data-dock-pending]_&]:invisible justify-center rounded-t-2xl border border-b-0 bg-card/92 px-10 pb-2.5 pt-2 shadow-[0_-10px_30px_-20px_rgba(0,0,0,0.45)] backdrop-blur-md transition-[translate,opacity,background-color] duration-300 ease-out hover:bg-card motion-reduce:transition-none",
        visible ? "translate-y-0 opacity-100" : "pointer-events-none translate-y-full opacity-0",
      )}
    >
      <span className="h-1 w-9 rounded-full bg-muted-foreground/30 transition-colors group-hover:bg-muted-foreground/60" />
    </button>
  )
}
