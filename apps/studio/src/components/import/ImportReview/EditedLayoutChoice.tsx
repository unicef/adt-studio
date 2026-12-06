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
        <label htmlFor="keep-edited-layouts" className="flex min-w-0 flex-col gap-0.5 text-[13px]">
          <span className="font-semibold text-foreground">
            <Plural
              value={count}
              one="Keep the page layout edited outside Studio (# page)"
              other="Keep page layouts edited outside Studio (# pages)"
            />
          </span>
          <span className="text-xs text-muted-foreground">
            <Trans>Width, padding and background. When off, these pages use the layout Studio exported.</Trans>
          </span>
        </label>
        <Switch
          id="keep-edited-layouts"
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
