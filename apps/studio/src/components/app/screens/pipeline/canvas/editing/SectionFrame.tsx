import type { ReactNode } from "react"
import { Trans } from "@lingui/react/macro"
import { EyeOff, ListChecks, RotateCcw } from "lucide-react"
import { cn } from "@/lib/utils"
import { useCanvasEditing } from "./CanvasEditing"

function PrunedOverlay({ sectionNumber, sectionIndex }: { sectionNumber: number; sectionIndex: number }) {
  const { togglePruned, lockReason, saving } = useCanvasEditing()
  const blocked = lockReason !== null || saving
  return (
    <div className="absolute inset-0 z-10 bg-background/40 bg-[repeating-linear-gradient(135deg,transparent_0_11px,color-mix(in_oklab,var(--foreground)_5%,transparent)_11px_12px)] animate-in fade-in duration-300 motion-reduce:animate-none">
      <div className="sticky top-6 mx-auto my-6 flex w-fit items-center gap-3 rounded-full border bg-card/95 py-1 pl-1 pr-1 shadow-[0_14px_36px_-16px_rgba(0,0,0,0.45)] backdrop-blur-md animate-in fade-in zoom-in-95 duration-200 motion-reduce:animate-none">
        <span className="grid size-8 place-items-center rounded-full bg-amber-100 text-amber-600 dark:bg-amber-500/15 dark:text-amber-400">
          <EyeOff className="size-4" />
        </span>
        <span className="flex flex-col pr-1 leading-tight">
          <span className="text-[12.5px] font-medium">
            <Trans>Section pruned from flow</Trans>
          </span>
          <span className="text-[11px] text-muted-foreground">
            <Trans>Section {sectionNumber} stays out of the book</Trans>
          </span>
        </span>
        <button
          type="button"
          onClick={() => togglePruned(sectionIndex)}
          disabled={blocked}
          title={lockReason ?? undefined}
          className="flex items-center gap-1.5 rounded-full bg-foreground px-3.5 py-1.5 text-[12px] font-semibold text-background transition-transform duration-150 hover:scale-[1.02] active:scale-95 disabled:opacity-50 disabled:hover:scale-100 motion-reduce:transition-none"
        >
          <RotateCcw className="size-3.5" />
          <Trans>Restore</Trans>
        </button>
      </div>
    </div>
  )
}

export function SectionFrame({
  sectionIndex,
  pruned,
  highlighted,
  current = false,
  activity = false,
  pins,
  children,
}: {
  sectionIndex: number
  pruned: boolean
  highlighted: boolean
  /** The section whose settings are in the panel on the right. */
  current?: boolean
  activity?: boolean
  /** Drawn over the section: the readers' comments. */
  pins?: ReactNode
  children: ReactNode
}) {
  return (
    <div data-canvas-section={sectionIndex} className="relative scroll-mt-6 border-b last:border-b-0">
      <div
        inert={pruned}
        aria-hidden={pruned || undefined}
        className={cn(
          "transition-[opacity,filter] duration-300 ease-out motion-reduce:transition-none",
          pruned && "opacity-40 grayscale",
        )}
      >
        {children}
      </div>
      {pruned && <PrunedOverlay sectionNumber={sectionIndex + 1} sectionIndex={sectionIndex} />}
      <span
        aria-hidden
        className={cn(
          "pointer-events-none absolute inset-0 z-[5] shadow-[inset_0_0_0_2px_var(--brand-400)] transition-opacity duration-500 motion-reduce:transition-none",
          highlighted ? "opacity-100" : "opacity-0",
        )}
      />
      {current && (
        <span aria-hidden className="pointer-events-none absolute inset-0 z-[11] shadow-[inset_0_0_0_2px_var(--chrome-hex)]">
          <span className="absolute top-2.5 right-2.5 flex items-center gap-1.5 rounded-md bg-[var(--chrome-hex)] px-2 py-1 text-[11.5px] font-semibold text-white">
            {activity && <ListChecks className="size-3.5" />}
            <Trans>Section {sectionIndex + 1}</Trans>
          </span>
        </span>
      )}
      {pins}
    </div>
  )
}
