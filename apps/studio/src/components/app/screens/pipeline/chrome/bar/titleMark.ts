/**
 * The pill beside a book's title that says what kind of book it is (a part of a split book, an imported ADT).
 * Its line is a ring: the top bar draws no `border` on its buttons and greys them on hover.
 */
export const TITLE_MARK =
  "flex h-7 shrink-0 items-center gap-1.5 rounded-full bg-brand-50 ring-1 ring-brand-200 ring-inset px-2.5 text-[12px] font-semibold whitespace-nowrap text-brand-800 tabular-nums outline-none transition-colors animate-in fade-in-0 duration-200 hover:bg-brand-100 focus-visible:ring-2 focus-visible:ring-ring motion-reduce:animate-none"

/** Its popover. */
export const TITLE_MARK_POPOVER = "flex flex-col gap-1.5 rounded-xl p-[18px]"
