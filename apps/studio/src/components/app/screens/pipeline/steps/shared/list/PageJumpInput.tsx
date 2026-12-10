import { useEffect, useId, useState } from "react"
import { CornerDownLeft } from "lucide-react"
import { useLingui } from "@lingui/react/macro"
import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"
import { findPageByNumber } from "./pageJump"

export function PageJumpInput<P extends { pageId: string; pageNumber: number }>({
  pages,
  onJump,
  current = null,
  className,
  notFound,
}: {
  pages: readonly P[]
  onJump: (page: P) => void
  current?: number | null
  className?: string
  /** The note when no page has that number (defaults to the picture lists' wording). */
  notFound?: (value: string) => string
}) {
  const { t } = useLingui()
  const [value, setValue] = useState("")
  const [missing, setMissing] = useState<string | null>(null)
  const noteId = useId()

  useEffect(() => {
    if (!missing) return
    const timer = window.setTimeout(() => setMissing(null), 4000)
    return () => window.clearTimeout(timer)
  }, [missing])

  const jump = () => {
    if (!value.trim()) return
    const page = findPageByNumber(pages, value)
    if (!page) {
      setMissing(value.trim())
      return
    }
    setMissing(null)
    setValue("")
    onJump(page)
  }

  return (
    <div className={cn("relative flex items-center", className)}>
      <Input
        type="text"
        inputMode="numeric"
        value={value}
        onChange={(event) => setValue(event.target.value.replace(/[^\d]/g, ""))}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault()
            jump()
          }
        }}
        placeholder={current != null ? t`Page ${current}` : t`Go to page`}
        title={current != null ? t`You're on page ${current}. Type a number to jump.` : undefined}
        aria-label={t`Go to page number`}
        aria-describedby={missing ? noteId : undefined}
        aria-invalid={missing ? true : undefined}
        wrapperClassName="w-[120px]"
        appendIcon={<CornerDownLeft aria-hidden className="pointer-events-none size-3 text-muted-foreground" />}
        className="h-9 rounded-[10px] pr-7 pl-2.5 text-[12px] transition-[border-color,box-shadow] duration-150 focus-visible:border-ring focus-visible:ring-ring/30 focus-visible:ring-offset-0 md:text-[12px]"
      />
      {missing && (
        <p
          id={noteId}
          role="status"
          className="absolute right-0 top-full z-10 mt-1 whitespace-nowrap rounded-md border bg-popover px-2 py-1 text-[11.5px] text-foreground shadow-sm animate-in fade-in slide-in-from-top-1 duration-200 motion-reduce:animate-none"
        >
          {notFound ? notFound(missing) : t`Page ${missing} has no images here.`}
        </p>
      )}
    </div>
  )
}
