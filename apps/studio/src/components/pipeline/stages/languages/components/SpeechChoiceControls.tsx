import { useLingui } from "@lingui/react/macro"
import { RotateCcw } from "lucide-react"
import { Button } from "@/components/ui/button"

/** Reset of one global Speech entry: the user's choice is removed and the
 * shipped entry applies again, also after updates. It changes the global
 * setting, as Save here does, not only this book. */
export function SpeechChoiceReset({ description, disabled, onReset }: { description: string; disabled?: boolean; onReset: () => void }) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      className="h-6 w-6 shrink-0 text-muted-foreground"
      aria-label={description}
      title={description}
      disabled={disabled}
      onClick={onReset}
    >
      <RotateCcw className="h-3.5 w-3.5" />
    </Button>
  )
}

/** Shipped entries the user removed. Restoring one resets that choice. */
export function RemovedShippedEntries({ items, disabled }: { items: Array<{ key: string; name: string; restore: () => void }>; disabled?: boolean }) {
  const { t } = useLingui()
  if (items.length === 0) return null
  return (
    <div className="space-y-1 rounded-md border border-dashed p-3">
      <p className="text-xs font-medium text-muted-foreground">{t`Removed shipped entries`}</p>
      <ul className="flex flex-wrap gap-2">
        {items.map((item) => (
          <li key={item.key}>
            <Button type="button" variant="outline" size="sm" className="h-7 text-xs" disabled={disabled} onClick={item.restore}>
              <RotateCcw className="mr-1 h-3 w-3" />
              {t`Restore ${item.name}`}
            </Button>
          </li>
        ))}
      </ul>
    </div>
  )
}

/** The last failed save or reset. The draft is kept. */
export function SpeechChoiceError({ message }: { message: string | null }) {
  if (!message) return null
  return <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-xs text-destructive">{message}</p>
}
