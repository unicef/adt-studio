import { useState } from "react"
import { Trans, useLingui } from "@lingui/react/macro"
import type { StoryboardComponentDefinition } from "@adt/types"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { getSectionTypeLabel } from "@/lib/section-constants"
import { BookPreviewFrame } from "./components/BookPreviewFrame"

function CodeBlock({ label, code }: { label: string; code: string }) {
  return (
    <div>
      <p className="text-xs font-medium text-muted-foreground">{label}</p>
      <pre tabIndex={0} aria-label={label} className="mt-1 max-h-48 overflow-auto whitespace-pre-wrap break-words rounded bg-muted/50 p-2 text-[11px]">{code}</pre>
    </div>
  )
}

export function StoryboardDesignComponentCard({
  bookLabel,
  component,
  preview,
}: {
  bookLabel: string
  component: StoryboardComponentDefinition
  preview?: string
}) {
  const { t } = useLingui()
  const [open, setOpen] = useState(false)
  const usedFor = [...component.sectionTypes.map((type) => getSectionTypeLabel(type) || type), ...component.roles]
  const detailsId = `storyboard-component-${component.key}`

  return (
    <li className="rounded-lg border p-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h5 className="break-words text-sm font-medium">{component.key}</h5>
          <p className="mt-0.5 text-xs text-muted-foreground">{component.description}</p>
          {usedFor.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1" aria-label={t`Used for`}>
              {usedFor.map((name) => <Badge key={name} variant="outline" className="font-normal">{name}</Badge>)}
            </div>
          )}
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          aria-expanded={open}
          aria-controls={detailsId}
          aria-label={open ? t`Hide details of ${component.key}` : t`Show details of ${component.key}`}
          onClick={() => setOpen((value) => !value)}
        >
          {open ? <Trans>Hide</Trans> : <Trans>Details</Trans>}
        </Button>
      </div>
      <div id={detailsId} hidden={!open} className="mt-3 space-y-3 border-t pt-3">
        {open && (
          <>
            {preview && (
              <BookPreviewFrame html={preview} bookLabel={bookLabel} maxVisibleHeight={320} autoRefreshCss applyBodyBackground={false} />
            )}
            <div>
              <p className="text-xs font-medium text-muted-foreground"><Trans>Content areas</Trans></p>
              <ul className="mt-1 space-y-0.5 text-xs">
                {component.slots.map((slot) => (
                  <li key={slot.name}>
                    <code>{slot.name}</code>
                    {slot.required ? ` (${t`required`})` : ` (${t`optional`})`}
                    {`: ${slot.description}`}
                  </li>
                ))}
              </ul>
            </div>
            {component.variants.length > 0 && (
              <div>
                <p className="text-xs font-medium text-muted-foreground"><Trans>Variants</Trans></p>
                <ul className="mt-1 space-y-0.5 text-xs">
                  {component.variants.map((variant) => (
                    <li key={variant.name}><code>{variant.name}</code>{`: ${variant.description}`}</li>
                  ))}
                </ul>
              </div>
            )}
            <CodeBlock label={t`Element`} code={component.tag} />
            <CodeBlock label={t`Element classes`} code={component.hostClasses} />
            <CodeBlock label={t`Component HTML`} code={component.template} />
            <CodeBlock label={t`Example`} code={component.example} />
          </>
        )}
      </div>
    </li>
  )
}