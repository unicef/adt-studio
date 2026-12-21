import { Trans } from "@lingui/react/macro"
import { cn } from "@/lib/utils"
import { PageStatusMark } from "../shared/pagebypage/PageStatus"
import type { PictureCheck } from "./usePictureCheck"

/** Extract's card while a run checks the pictures: the corner "Needs a look" has, which takes over once it is due. */
export function PictureCheckTag({ check }: { check: PictureCheck }) {
  const checking = check === "checking"
  return (
    <span
      data-picture-check={check}
      className={cn(
        "pointer-events-none absolute top-2 left-2 z-10 flex h-6 items-center gap-1 rounded-full bg-card px-2 text-[11px] font-medium shadow-sm ring-1 ring-black/10 dark:ring-white/15",
        "motion-safe:animate-in motion-safe:fade-in-0 motion-safe:duration-200",
        checking
          ? "text-[color-mix(in_oklab,var(--chrome-hex)_80%,black)] dark:text-[color-mix(in_oklab,var(--chrome-hex)_55%,white)]"
          : "text-emerald-700 dark:text-emerald-400",
      )}
    >
      {checking ? <PageStatusMark status="now" className="-ml-0.5" /> : <span aria-hidden className="size-2.5 rounded-full bg-emerald-600 dark:bg-emerald-500" />}
      {checking ? <Trans>Checking</Trans> : <Trans>Pictures checked</Trans>}
    </span>
  )
}
