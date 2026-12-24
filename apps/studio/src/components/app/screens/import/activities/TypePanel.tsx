import { useId, useState, type ReactNode } from "react"
import { Trans, useLingui } from "@lingui/react/macro"
import { Search } from "lucide-react"
import { useControlsLabel, type ActivityReviewItem } from "@/components/import/ActivityClassificationDialog/activity-labels"
import { useActivityTypeChoices, type ActivityTypeChoice } from "@/components/import/ActivityClassificationDialog/useActivityTypeChoices"
import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"

/** What one page is. The types that fit its controls come first; none is chosen for the person (#1155). */
export function TypePanel({ item, options, keepType, value, onChange }: {
  item: ActivityReviewItem
  options: string[]
  /** The type a page already has, when only its checks failed. */
  keepType?: string
  /** Undefined until the page is answered; null is "Not an activity". */
  value: string | null | undefined
  onChange: (value: string | null) => void
}) {
  const { t } = useLingui()
  const controlsLabel = useControlsLabel()
  const [query, setQuery] = useState("")
  const name = useId()
  const { keep, notActivity, suggested, others, hasSuggestions, empty } = useActivityTypeChoices({ item, options, keepType, query })
  const option = (choice: ActivityTypeChoice) => (
    <TypeOption key={choice.type ?? "none"} name={name} choice={choice} checked={value === choice.type} onSelect={() => onChange(choice.type)} />
  )
  return (
    <aside className="flex w-[318px] shrink-0 flex-col border-l">
      <div className="flex shrink-0 flex-col gap-2.5 px-4 pt-3.5 pb-2">
        <h3 className="text-[13.5px] leading-[18px] font-semibold"><Trans>Activity type</Trans></h3>
        <div className="relative">
          <Search aria-hidden className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input value={query} onChange={(event) => setQuery(event.target.value)} aria-label={t`Filter types`} placeholder={t`Filter types`} className="h-8 rounded-lg pl-8 text-[13px]" />
        </div>
      </div>
      <div role="radiogroup" aria-label={t`Activity type for ${item.href}`} className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto px-2 pb-4">
        <TypeGroup title={<Trans>Current type</Trans>}>{keep.map(option)}</TypeGroup>
        {notActivity.length > 0 && <div>{notActivity.map(option)}</div>}
        <TypeGroup title={<Trans>Suggested for {controlsLabel(item.controls)}</Trans>}>{suggested.map(option)}</TypeGroup>
        <TypeGroup title={hasSuggestions ? <Trans>All types</Trans> : <Trans>Activity types</Trans>}>{others.map(option)}</TypeGroup>
        {empty && <p className="px-2 py-3 text-[13px] text-muted-foreground"><Trans>No type matches “{query}”.</Trans></p>}
      </div>
    </aside>
  )
}

function TypeGroup({ title, children }: { title: ReactNode; children: ReactNode[] }) {
  const titleId = useId()
  if (children.length === 0) return null
  return (
    <div role="group" aria-labelledby={titleId}>
      <p id={titleId} className="px-2 pb-1 text-[12px] leading-4 font-semibold text-muted-foreground">{title}</p>
      {children}
    </div>
  )
}

function TypeOption({ name, choice, checked, onSelect }: { name: string; choice: ActivityTypeChoice; checked: boolean; onSelect: () => void }) {
  return (
    <label className={cn("flex cursor-pointer items-start gap-2.5 rounded-lg px-2 py-[7px] transition-colors duration-150 hover:bg-muted motion-reduce:transition-none", checked && "bg-brand-50 hover:bg-brand-50")}>
      <input type="radio" name={name} checked={checked} onChange={onSelect} className="mt-px size-4 shrink-0 accent-brand-700" />
      <span className="min-w-0 text-[13px] leading-[18px]">
        <span className="block font-semibold">{choice.label}</span>
        <span className="block text-[12.5px] leading-[17px] text-muted-foreground">{choice.description}</span>
      </span>
    </label>
  )
}
