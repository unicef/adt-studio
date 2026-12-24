import type { ReactNode } from "react"
import type { LucideIcon } from "lucide-react"

/** Nothing here, and what will bring something. */
export function EmptyState({ icon: Icon, title, body, children }: { icon: LucideIcon; title: ReactNode; body?: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex min-h-40 flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed px-8 py-10 text-center">
      <Icon aria-hidden className="mb-1.5 size-5 text-muted-foreground" />
      <p className="text-[14.5px] font-semibold text-balance text-foreground">{title}</p>
      {body && <p className="max-w-[44ch] text-[13px] leading-5 text-balance text-muted-foreground">{body}</p>}
      {children}
    </div>
  )
}
