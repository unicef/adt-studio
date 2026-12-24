import { Trans } from "@lingui/react/macro"
import { FileText } from "lucide-react"
import { Switch } from "@/components/ui/switch"
import { EpubGlossaryOptions } from "@/components/pipeline/stages/export/EpubGlossaryOptions"
import { cn } from "@/lib/utils"
import { tint } from "@/components/app/screens/pipeline/shared/tint"
import { ACCENT_SWITCH, stageLook, useOptionText } from "./optionMeta"
import type { ExportOptions, FeatureOption } from "./useExportOptions"
import type { ExportFlow } from "../useExportFlow"

function FeatureTile({
  feature,
  options,
  label,
  stacked,
  wide,
  disabled,
}: {
  feature: FeatureOption
  options: ExportOptions
  label: string
  stacked: boolean
  wide: boolean
  disabled: boolean
}) {
  const text = useOptionText()
  const look = stageLook(feature.slug)
  const Icon = look.icon
  const id = `${label}-${feature.key}`
  const toggle = (
    <Switch id={id} checked={feature.on} disabled={disabled} onCheckedChange={(on) => options.setFeature(feature.key, on)} />
  )
  return (
    <div className={cn("flex rounded-xl border bg-card px-[13px] py-3", stacked ? "flex-col gap-2.5" : "items-center gap-3", wide && "col-span-2")}>
      <span className={cn("flex gap-3", stacked ? "items-center justify-between" : "contents")}>
        <span
          className={cn("grid size-[34px] shrink-0 place-items-center rounded-lg transition-[filter] duration-200")}
          style={{ backgroundColor: tint(look.hex, 0.14), color: look.hex, filter: feature.on ? undefined : "grayscale(1)" }}
        >
          <Icon className="size-[18px]" aria-hidden />
        </span>
        {stacked && toggle}
      </span>
      <label htmlFor={id} className="flex min-w-0 flex-1 cursor-pointer flex-col">
        <span className="flex items-center gap-1.5 text-[13px] font-semibold">
          {text.name(feature.slug)}
          {feature.large && (
            <span className="rounded-full bg-amber-100 px-2 text-[11px] leading-[18px] font-semibold text-amber-900 dark:bg-amber-500/15 dark:text-amber-200">
              <Trans>Bigger file</Trans>
            </span>
          )}
        </span>
        <span className={"text-[12.5px] leading-4 text-muted-foreground"}>{text.hint[feature.slug]}</span>
      </label>
      {!stacked && toggle}
    </div>
  )
}

export function FeatureTiles({ flow, options, label }: { flow: ExportFlow; options: ExportOptions; label: string }) {
  const busy = flow.watcher.isPreparing
  const count = options.features.length
  const three = count === 3
  const glossaryOn = options.features.find((feature) => feature.key === "glossary")?.on ?? false
  const epub = flow.format === "epub" && options.features.some((feature) => feature.key === "glossary")

  // Nothing known is not the same as nothing made.
  if (count === 0 && flow.loadFailed) return null
  if (count === 0) {
    return (
      <div className="flex items-center gap-3 rounded-xl border border-dashed border-muted-foreground/40 px-3.5 py-3">
        <FileText aria-hidden className="size-4 shrink-0" />
        <span className="text-[12.5px] text-muted-foreground">
          <Trans>Text and images only. Glossary, read aloud, quizzes and sign language join once their steps run.</Trans>
        </span>
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-3">
      <div className={cn("grid gap-2.5", three ? "grid-cols-3" : "grid-cols-2", ACCENT_SWITCH)}>
        {options.features.map((feature) => (
          <FeatureTile
            key={feature.key}
            feature={feature}
            options={options}
            label={label}
            stacked={three}
            wide={count === 1}
            disabled={busy}
          />
        ))}
      </div>
      {epub && (
        <div
          className={cn(
            "grid transition-[grid-template-rows,opacity] duration-300 ease-out motion-reduce:transition-none",
            glossaryOn ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0",
          )}
        >
          <div className="overflow-hidden" inert={!glossaryOn}>
            <EpubGlossaryOptions bookLabel={label} disabled={busy} tone="accent" />
          </div>
        </div>
      )}
    </div>
  )
}
