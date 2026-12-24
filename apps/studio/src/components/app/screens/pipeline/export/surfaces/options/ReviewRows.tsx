import { Trans, useLingui } from "@lingui/react/macro"
import { getDisplayName } from "@/lib/languages"
import { EXPORT_LINK, useFormatMeta } from "../ExportParts"
import { useOptionText } from "./optionMeta"
import type { ExportOptions } from "./useExportOptions"
import type { StepKey } from "./useExportSteps"
import type { ExportFlow } from "../useExportFlow"

export function ReviewRows({ flow, options, goTo }: { flow: ExportFlow; options: ExportOptions; goTo: (step: StepKey) => void }) {
  const { t } = useLingui()
  const text = useOptionText()
  const meta = useFormatMeta(flow, flow.format)
  const on = options.features.filter((feature) => feature.on).map((feature) => text.name(feature.slug))
  const { included, opensIn, all } = options.languages
  const rows: { label: string; value: string; step: StepKey }[] = [{ label: t`Format`, value: `${meta.label} ${meta.ext}`, step: "format" }]
  if (!options.isProject) {
    rows.push({ label: t`What goes in`, value: on.length > 0 ? on.join(", ") : t`Text and images`, step: "content" })
    if (all.length > 1 && opensIn) {
      rows.push({
        label: t`Languages`,
        value:
          included.length > 1
            ? t`Opens in ${getDisplayName(opensIn)} · also ${included.filter((lang) => lang !== opensIn).map(getDisplayName).join(", ")}`
            : t`Only ${getDisplayName(opensIn)}`,
        step: "content",
      })
    }
  }
  return (
    <dl className="divide-y rounded-xl border">
      {rows.map((row) => (
        <div key={row.label} className="flex h-[42px] items-center gap-3 pr-3.5 pl-4 text-[13px]">
          <dt className="w-[92px] shrink-0 truncate text-muted-foreground" title={row.label}>{row.label}</dt>
          <dd className="flex min-w-0 flex-1 items-center gap-3 font-medium">
            <span className="min-w-0 flex-1 truncate" title={row.value}>{row.value}</span>
            {!flow.watcher.isPreparing && (
              <button type="button" onClick={() => goTo(row.step)} aria-label={t`Change: ${row.label}`} className={EXPORT_LINK}>
                <Trans>Change</Trans>
              </button>
            )}
          </dd>
        </div>
      ))}
    </dl>
  )
}
