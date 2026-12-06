import { Loader2 } from "lucide-react"
import { cn } from "@/lib/utils"

/** The line above the book's name: where it stands, coloured by how it stands. */
export function StatusLine({ text, tone }: { text: string; tone: "busy" | "ok" | "warn" | "idle" }) {
  return (
    <span className={cn("inline-flex items-center gap-1.5 text-[12px] font-semibold uppercase tracking-[0.08em]", tone === "busy" || tone === "idle" ? "text-foreground/70" : tone === "warn" ? "text-amber-800 dark:text-amber-300" : "text-emerald-800 dark:text-emerald-300")}>
      {tone === "busy" ? <Loader2 aria-hidden className="size-3.5 motion-safe:animate-spin" /> : <span aria-hidden className="size-2 rounded-full bg-current" />}
      {text}
    </span>
  )
}
