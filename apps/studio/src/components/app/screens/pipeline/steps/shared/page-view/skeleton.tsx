import { useLingui } from "@lingui/react/macro"
import { cn } from "@/lib/utils"
import { SkeletonBar } from "@/components/app/screens/pipeline/steps/shared/page-inspector/loading/SkeletonBar"

/** A grey block the size of a real block. */
export function Block({ className }: { className?: string }) {
  return <SkeletonBar className={cn("rounded-lg", className)} />
}

/** The check bar while the page loads: real height, grey words. */
export function SkeletonCheckBar({ className }: { className?: string }) {
  return (
    <div aria-hidden className={cn("flex h-14 shrink-0 items-center gap-2.5 border-t px-4 max-[1179px]:px-3.5", className)}>
      <span className="flex min-w-0 flex-1 flex-col gap-1.5">
        <SkeletonBar className="h-3 w-44" />
        <SkeletonBar className="h-2.5 w-28" />
      </span>
      <SkeletonBar className="h-8 w-32 rounded-lg" />
    </div>
  )
}

/** "Loading page…" for screen readers. */
export function LoadingNote() {
  const { t } = useLingui()
  return (
    <span role="status" className="sr-only">
      {t`Loading page…`}
    </span>
  )
}
