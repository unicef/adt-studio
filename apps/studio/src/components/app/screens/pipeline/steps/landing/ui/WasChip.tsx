import { plural } from "@lingui/core/macro"
import { useLingui } from "@lingui/react/macro"

/** Beside a setting with an unsaved change: what it was, or how a list changed. */
export function WasChip({ children }: { children: string | null | undefined }) {
  if (!children) return null
  return (
    <span className="ml-1.5 inline-flex max-w-[260px] shrink-0 items-center truncate rounded-md bg-[var(--accent-color-soft)] px-1.5 py-0.5 text-[12px] leading-4 font-medium text-[color:var(--accent-ink)]">
      {children}
    </span>
  )
}

/** The chip's words. */
export function useWasWords() {
  const { t } = useLingui()
  return {
    was: (name: string) => t`Was ${name}`,
    changed: t`Changed`,
    /** "1 added, 2 removed"; "Changed" when only the order or the content did. */
    list: (before: readonly string[], now: readonly string[]) => {
      const added = now.filter((item) => !before.includes(item)).length
      const removed = before.filter((item) => !now.includes(item)).length
      const parts = [
        added > 0 ? t`${plural(added, { one: "# added", other: "# added" })}` : null,
        removed > 0 ? t`${plural(removed, { one: "# removed", other: "# removed" })}` : null,
      ].filter((part) => part !== null)
      return parts.length > 0 ? parts.join(", ") : t`Changed`
    },
  }
}
