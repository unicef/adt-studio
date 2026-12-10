import { useLingui } from "@lingui/react/macro"
import { Merge } from "lucide-react"

/** Between two part cards (design §4): "Join these two parts", quiet until pointed at. */
export function JoinSeam({ onJoin, lock }: { onJoin: () => void; lock: string | null }) {
  const { t } = useLingui()
  return (
    <button
      type="button"
      onClick={onJoin}
      disabled={!!lock}
      title={lock ?? t`Join these two parts (J)`}
      data-join-seam=""
      className="group/join flex h-[22px] w-full shrink-0 items-center gap-2 rounded-md px-2 text-[11.5px] font-semibold text-muted-foreground outline-none transition-colors duration-150 hover:text-[var(--chrome-hex)] focus-visible:text-[var(--chrome-hex)] focus-visible:ring-2 focus-visible:ring-[color-mix(in_srgb,var(--chrome-hex)_40%,transparent)] disabled:opacity-50"
    >
      <span aria-hidden className="h-0 flex-1 border-t border-dashed border-current opacity-40 group-hover/join:opacity-100" />
      <Merge className="size-3.5 rotate-90" aria-hidden />
      <span className="opacity-70 group-hover/join:opacity-100">{t`Join these two parts`}</span>
      <span aria-hidden className="h-0 flex-1 border-t border-dashed border-current opacity-40 group-hover/join:opacity-100" />
    </button>
  )
}
