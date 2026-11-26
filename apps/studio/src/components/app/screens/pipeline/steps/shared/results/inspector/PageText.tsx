import type { PageDetail } from "@/api/client"
import { cn } from "@/lib/utils"
import { noTextLine } from "../../../extract/page-detail/emptyCopy"
import { READING_TEXT } from "../../../extract/page-detail/sections/TextSection"

/** The inspector's "Page text" section: the page's text in full (nothing is clamped in the inspector). */
export function PageText({ page }: { page: PageDetail }) {
  return page.text ? (
    <p dir="auto" className={cn(READING_TEXT, "text-[1em] leading-[1.65]")}>
      {page.text.trim()}
    </p>
  ) : (
    <p className="text-[0.9em] text-muted-foreground">{noTextLine(page)}</p>
  )
}
