import type { ReactNode } from "react"

/**
 * The Link tab's layout (direction A): the reader's view beside the controls. It only places the two, so another
 * layout can take the same pieces.
 */
export function SharingLinkLayout({ reader, controls }: { reader: ReactNode; controls: ReactNode }) {
  return (
    <div className="grid h-full min-h-0 grid-cols-[minmax(0,1fr)_minmax(390px,39%)]">
      <div className="min-h-0 min-w-0 px-6 pt-5 pb-[var(--dock-room)]">{reader}</div>
      <div data-sharing-controls="" className="min-h-0 min-w-0 overflow-y-auto overscroll-contain border-l px-7 pt-5 pb-[calc(var(--dock-room)+16px)] [scrollbar-width:thin]">
        {controls}
      </div>
    </div>
  )
}
