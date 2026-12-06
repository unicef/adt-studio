import { Plural, Trans } from "@lingui/react/macro"
import { Switch } from "@/components/ui/switch"

/**
 * The opt-in for page layouts edited outside Studio (SPEC-0032 D1): a page's
 * width, padding and background. Studio's own layouts are kept without asking,
 * so this only appears when at least one page's layout was changed.
 */
export function EditedLayoutChoice({
  pages,
  checked,
  disabled,
  onCheckedChange,
}: {
  pages: ReadonlyArray<{ sectionId: string; href: string }>
  checked: boolean
  disabled?: boolean
  onCheckedChange: (checked: boolean) => void
}) {
  if (pages.length === 0) return null
  const count = pages.length
  return (
    <div className="flex shrink-0 flex-col gap-2 rounded-lg border border-border px-3 py-2.5">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-0.5 text-[13px]">
          <label htmlFor="keep-edited-layouts" className="font-semibold text-foreground">
            <Plural
              value={count}
              one="Keep the page layout edited outside Studio (# page)"
              other="Keep page layouts edited outside Studio (# pages)"
            />
          </label>
          <span id="keep-edited-layouts-hint" className="text-xs text-muted-foreground">
            <Trans>Width, padding and background. When off, these edits aren’t kept.</Trans>
          </span>
        </div>
        <Switch
          id="keep-edited-layouts"
          aria-describedby="keep-edited-layouts-hint"
          checked={checked}
          disabled={disabled}
          onCheckedChange={onCheckedChange}
        />
      </div>
      <details className="text-xs text-muted-foreground">
        <summary className="cursor-pointer select-none"><Trans>Which pages</Trans></summary>
        <ul className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 font-mono">
          {pages.map((page) => <li key={page.href}>{page.sectionId}</li>)}
        </ul>
      </details>
    </div>
  )
}
