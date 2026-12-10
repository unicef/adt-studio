import { cn } from "@/lib/utils"

/** The workspace viewport for Old grid+: the screen scrolls itself (so a panel can sit beside or over it). */
// eslint-disable-next-line lingui/no-unlocalized-strings -- Tailwind classes, not UI text
export const OLDGRID_VIEWPORT = "px-0 [&>div]:h-full [&>div]:w-full"

/** The grid column: header, status line, toolbar, grid. Shared with the skeleton so loaded content lands on it. */
export const OLDGRID_BODY = cn("flex w-full flex-col gap-3 px-6 pt-7 pb-28")
