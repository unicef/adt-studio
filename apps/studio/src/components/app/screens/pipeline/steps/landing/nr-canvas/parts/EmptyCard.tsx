import type { ReactNode } from "react"

/** The stage's empty message as one centred card (icon tile, title, one line). */
export function EmptyCard({ icon, title, body }: { icon: ReactNode; title: ReactNode; body?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-3 text-center animate-in fade-in duration-300 motion-reduce:animate-none">
      <span className="grid size-12 place-items-center rounded-2xl bg-card text-muted-foreground shadow-sm ring-1 ring-black/5 dark:ring-white/10">{icon}</span>
      <p className="text-[14px] font-semibold text-foreground">{title}</p>
      {body && <p className="text-[12.5px] leading-relaxed text-muted-foreground">{body}</p>}
    </div>
  )
}
