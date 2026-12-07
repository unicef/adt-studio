import { Check, FileText } from "lucide-react"
import { cn } from "@/lib/utils"

/** The PDF's first page as the book's cover, with a tick once it's set up with nothing left to do here. */
export function Cover({ src, done, width, className }: { src: string | null | undefined; done: boolean; width: number; className?: string }) {
  return (
    <span className={cn("relative block shrink-0", className)} style={{ width }}>
      <span className="block overflow-hidden rounded-[6px] bg-muted shadow-[0_18px_40px_-18px_rgba(15,23,42,0.55)] ring-1 ring-black/10">
        {src ? (
          <img src={src} alt="" draggable={false} className="block w-full" />
        ) : (
          <span className="grid aspect-[3/4] w-full place-items-center">
            <FileText className="size-6 text-muted-foreground" />
          </span>
        )}
      </span>
      {done && (
        <span aria-hidden className="absolute -right-2.5 -top-2.5 grid size-8 place-items-center rounded-full bg-emerald-600 text-white shadow-md ring-[3px] ring-[var(--lc-bubble)] animate-gd-end-pop motion-reduce:animate-none">
          <Check className="size-4 stroke-[3]" />
        </span>
      )}
    </span>
  )
}
